import { midiToFrequency, midiToNoteName } from './engine.js';
import { resolveChord, voiceChord } from './voicing.js';

// The score supplies the harmony: a bare pitch is one note, a named chord
// is spaced by master's voicing (and voice leading, chord to chord along
// the track). The written octave stays: leading is pulled back toward it.
// Keyboard modifiers, arpeggios and automatic bass belong to live playing.
function pitches(event, table, shape = null, previous = null) {
  if (event.midi == null) return [];
  const intervals = resolveChord(event.chord, table).intervals;
  if (!shape || intervals.length < 2) return intervals.map(n => event.midi + n);
  const written = intervals.reduce((sum, n) => sum + event.midi + n, 0) / intervals.length;
  return voiceChord(event.midi, intervals, {
    voicing: shape.voicing,
    leading: shape.leading,
    previous,
    register: shape.leading ? written : null,
  });
}

// Master's chord spacing, read when a cycle is compiled
function shapeOf(engine) {
  const master = attr => engine.store.getTriggerAttribute('master', attr);
  return { voicing: master('voicing') || 'close', leading: master('leading') === 'on' };
}

// With voice leading, each chord follows the one before it; a loop's first
// chord follows its last, so every repeat sounds the same
function voiced(events, table, shape) {
  const run = (previous) => events.map(event => {
    const notes = pitches(event, table, shape, previous);
    if (notes.length > 1) previous = notes;
    return notes;
  });
  if (!shape.leading) return run(null);
  const first = run(null);
  return run(first.findLast(notes => notes.length > 1) ?? null);
}

function velocityOf(loop) {
  return Math.round((loop.volume ?? 100) * 127 / 100);
}

function compileCycle(loop, tempo, origin, table, patch, shape = { voicing: 'close', leading: false }) {
  const seconds = 240 / tempo * loop.step;
  const period = seconds * loop.length;
  if (!(period > 0) || !Number.isFinite(period)) throw new RangeError('Invalid loop duration');

  // Resolve ties before submitting any releases to Web Audio. Only adjacent
  // children of the same parent share tones. Repeated top-level notes attack.
  const attacks = [];
  let previous;
  let held = new Map();
  const chords = voiced(loop.events, table, shape);
  for (const [index, event] of loop.events.entries()) {
    const tied = event.groupLine != null && event.groupLine === previous?.groupLine;
    const current = new Map();
    const notes = [];
    for (const midi of chords[index]) {
      const old = tied && held.get(midi);
      const tone = old && old.end === event.start ? old : { midi };
      if (tone !== old) notes.push(tone);
      tone.end = event.start + event.duration;
      current.set(midi, tone);
    }
    attacks.push({ start: event.start, root: event.midi, notes });
    held = current;
    previous = event;
  }
  // Ignore changes to comments, source line numbers and other editor metadata.
  const velocity = velocityOf(loop);
  const key = JSON.stringify([tempo, loop.step, loop.length, velocity, shape, attacks]);
  return { loop, tempo, origin, seconds, period, attacks, velocity, patch, key };
}

// The phrase owns its notes. The enclosing track owns its sound, level and
// step size. Compile each distinct phrase once, regardless of song length.
function compile(track, tempo, origin, engine, arranged) {
  const patch = engine.instrumentFor(track.instrument);
  const shape = shapeOf(engine);
  if (!track.phrases) return compileCycle(track, tempo, origin, engine.chordTable, patch, shape);
  const phrases = new Map();
  for (const { name, length, events } of track.phrases) {
    if (!length) continue;
    const loop = { ...track, phraseName: name, length, events };
    const cycle = compileCycle(loop, tempo, origin, engine.chordTable, patch, shape);
    if (!arranged) return cycle;
    phrases.set(name, cycle);
  }
  const key = JSON.stringify([...phrases.keys()].sort().map(name => [name, phrases.get(name).key]));
  return { tempo, origin, phrases, key, patch };
}

// Keep instrument identity separate from the timing and harmony key. A
// preview shares the compiled attacks, even across an already queued edit.
function samePlan(a, b) {
  return a.key === b.key && a.patch?.name === b.patch?.name;
}

function withInstrument(plan, patch) {
  if (!plan) return null;
  // A release undo belongs to the voices that booked it, never the copy.
  const copy = { ...plan, patch, undoReleases: null };
  if (plan.phrases) {
    copy.phrases = new Map();
    for (const [name, cycle] of plan.phrases) copy.phrases.set(name, withInstrument(cycle, patch));
  } else {
    copy.loop = { ...plan.loop, instrument: patch?.name };
  }
  return copy;
}

// A named phrase starts on its entrance. A queued edit within that span
// picks up on the previous version's next wrap. Plain tracks have one clock
// from the beginning of the song and continue counting through gaps.
function cycleFor(plan, span, origin = span?.origin) {
  if (!plan.phrases) return origin > plan.origin ? { ...plan, origin } : plan;
  const cycle = span && plan.phrases.get(span.phrase);
  if (cycle) return { ...cycle, origin: Math.max(plan.origin, span.phase ?? span.start) };
}

// Adjacent bars can differ by a few ulps when calculated from different
// subdivisions (e.g. three pulse steps versus a bar of sixteenths).
const EPSILON = 1e-9;
const LATE_GRACE = 0.003; // seconds

function cycleAt(plan, now) {
  return Math.floor((now - plan.origin + EPSILON) / plan.period);
}

export class LoopPlayer {
  constructor(engine) {
    this.engine = engine;
    this.clock = engine.audioContext;
    this.transport = engine.transport;
    this._current = null;
    this._next = null;
    this._wake = null;
    this._voices = new Set();
    this._preview = new Set();
    this._muted = false;
    this._beat = null;
    this._output = null;
    this._audible = true;
    this._needsRestore = false;
    this._stolen = () => { if (!this._audible) this._needsRestore = true; };
  }

  get running() { return this._current !== null; }

  get pending() {
    const now = this.clock.currentTime;
    this._advance(now);
    return this._next !== null || this._current?.origin > now + EPSILON;
  }

  // The transport runs ahead of the sound. UI and edits follow the audible
  // cycle, even when several short cycles already fit inside lookahead.
  _advance(now) {
    this._advanceMute(now);
    if (this._timeline && (!this._window || this._window.jumps[0]?.origin <= now + EPSILON)) {
      this._window = this._timeline.window(this._sourceSpans, now, this.transport.lookahead, this._window);
      this._spans = this._window.spans;
      this._spanIndex = 0;
    }
    if (this._next && now + EPSILON >= this._next.origin) {
      // A stalled tab can miss the entire lookahead window. Retire old
      // sustains even if the first attacks of the new plan were skipped.
      if (this._until <= this._next.origin + EPSILON) this._trimSustains();
      this._current = this._next;
      this._current.undoReleases = null;
      this._next = null;
    }
  }

  // A coordinated downbeat can interrupt a long note. Keep the existing
  // oscillators alive if the tempo change is withdrawn during lookahead.
  _trimSustains(change = this._next) {
    const at = change.origin;
    for (const id of this._voices) {
      const voice = this.engine.voices.get(id);
      if (voice && voice.startTime < at - EPSILON && voice.releaseAt > at + EPSILON) {
        const undo = voice.bookEarlierRelease(at);
        if (undo) (change.undoReleases ??= []).push(undo);
      }
    }
  }

  _nextSpan(now) {
    while (this._spans[this._spanIndex]?.end <= now + EPSILON) this._spanIndex++;
    return this._spans[this._spanIndex];
  }

  position(now = this.clock.currentTime) {
    if (!this.running) return null;
    this._advance(now);
    const span = this._current.phrases && this._nextSpan(now);
    const cycle = cycleFor(this._current, span, this._window?.origin);
    if (!cycle) return null;
    const { loop, tempo, origin, seconds } = cycle;
    if (origin > now + EPSILON) return null;
    const elapsed = Math.max(0, now - origin) / seconds;
    const nearest = Math.round(elapsed);
    const step = (Math.abs(elapsed - nearest) < 1e-8 ? nearest : elapsed) % loop.length;
    const event = loop.events.findLast(e => e.start <= step);
    return { loop, step, event, tempo };
  }

  start(loop, tempo = 100, origin = this.clock.currentTime, spans = null) {
    this.stop();
    if (!loop?.length && !(spans && loop?.phrases)) return;
    this.engine._resumeIfNeeded(); // The first event may be a rest.
    this._spans = spans;
    this._spanIndex = 0;
    this._current = compile(loop, tempo, origin, this.engine, spans);
    this._fill(origin);
  }

  nextWrap(now = this.clock.currentTime) {
    this._advance(now);
    const span = this._current.phrases && this._nextSpan(now);
    if (span && span.start > now + EPSILON) return span.start;
    const cycle = cycleFor(this._current, span, this._window?.origin);
    if (!cycle) return span?.end ?? now;
    const wrap = cycle.origin + (cycleAt(cycle, now) + 1) * cycle.period;
    return Math.min(wrap, span?.end ?? Infinity, this._window?.jumps[0]?.origin ?? Infinity);
  }

  // Keep this pass's sound in place. A hold or release changes only
  // what follows the jump, including attacks already inside lookahead.
  followSong(timeline, edge) {
    this._sourceSpans ??= this._spans;
    this._timeline = timeline;
    for (const jump of this._window?.jumps ?? []) {
      for (const undo of jump.undoReleases ?? []) undo();
    }
    this._window = null;
    this._silence(this._voices, edge);
    this.transport.cancel(this._wake);
    this._fill(Math.max(this.clock.currentTime, Math.min(this._until ?? edge, edge)));
  }

  // Replace the pending cycle, or cancel it by queuing the current score again.
  // A shared tempo change can override the natural end of this track.
  queue(loop, tempo, { at, now = this.clock.currentTime } = {}) {
    if (!this.running) return;
    if (loop && !loop.length && !(this._spans && loop.phrases)) return this.stop();
    this._advance(now);
    const boundary = at ?? this.nextWrap(now);
    const plan = this._current;
    const previous = this._next;
    const edit = loop && compile(loop, tempo ?? plan.tempo, boundary, this.engine, this._spans);
    if (!edit || samePlan(edit, plan)) {
      if (edit) this._current = { ...edit, origin: plan.origin };
      if (!previous) return;
      this._next = null;
    } else {
      if (boundary === previous?.origin) {
        if (samePlan(edit, previous)) {
          this._next = { ...edit, undoReleases: previous.undoReleases };
          return;
        }
        edit.undoReleases = previous.undoReleases;
      }
      this._next = edit;
    }

    // Edits in the last few milliseconds can replace already booked attacks.
    // Rewind from the earlier boundary if a tempo change moves the switch.
    const from = Math.min(previous?.origin ?? Infinity, this._next?.origin ?? Infinity);
    this._silence(this._voices, from);
    this.transport.cancel(this._wake);
    if (previous?.origin !== this._next?.origin) {
      for (const undo of previous?.undoReleases ?? []) undo();
    }
    this._fill(Math.max(now - LATE_GRACE, Math.min(this._until, from)));
  }

  // One extra take for the selected track. Share its clock and immutable
  // spans but give the new sound its own voices, wake and release bookings.
  previewInstrument(patch, now = this.clock.currentTime, pattern = null) {
    this._advance(now);
    const take = new LoopPlayer(this.engine);
    // A plain replacement cycle shares the original downbeat. The written
    // take keeps running so momentary comparison never restarts the loop.
    const { tempo, origin } = this._current;
    take._current = pattern
      ? compileCycle(pattern, tempo, origin, this.engine.chordTable, patch, shapeOf(this.engine))
      : withInstrument(this._current, patch);
    take._next = withInstrument(this._next, patch);
    take._spans = this._spans;
    take._timeline = this._timeline;
    take._sourceSpans = this._sourceSpans;
    take._spanIndex = this._spanIndex;
    take._muted = this._muted;
    take._audible = false;
    if (this._beat) take.toggleMuteAt(this._beat.at);
    if (!take._muted) take._fill(now, true);
    return take;
  }

  // Muting suspends the scheduler. Comparing must keep it running so that
  // a held note is still in the same envelope when the player switches back.
  setAudible(on, now = this.clock.currentTime) {
    this._advanceMute(now);
    if (this._audible === on) return;
    // A live key can reclaim a silent slot at the polyphony cap. Only in
    // that case restore the remaining gate, as when unmuting a track.
    if (on && this._needsRestore && (!this._muted || this._beat)) {
      this._clearVoices();
      this._fill(now, true);
    }
    this._audible = on;
    for (const id of this._voices) this.engine.voices.get(id)?.setAudible(on, now);
  }

  get muted() {
    this._advanceMute(this.clock.currentTime);
    return this._muted;
  }

  get muteTime() {
    this._advanceMute(this.clock.currentTime);
    return this._beat?.at;
  }

  // The audio clock owns the transition. The later transport callback
  // only retires silent voices, even if the main thread missed the beat.
  toggleMuteAt(at) {
    this._advanceMute(this.clock.currentTime);
    const wake = this.transport.schedule(at + this.transport.lookahead, () => this._advanceMute(this.clock.currentTime));
    this._beat = { at, wake };
    if (this._muted) {
      this._fill(at, true); // prebook only the first window on the far side
    } else {
      const gain = this._bus().gain;
      gain.setValueAtTime(1, at);
      gain.linearRampToValueAtTime(0, at + 0.008);
      this._silence(this._voices, at);
      if (this._until > at) this._until = at;
    }
  }

  _advanceMute(now) {
    if (!this._beat || now + EPSILON < this._beat.at) return;
    this.transport.cancel(this._beat.wake);
    this._beat = null;
    this._muted = !this._muted;
    if (this._muted) {
      this._clearVoices();
      this._output = null;
    }
  }

  // One gain per playing part, upstream of the room and independent of
  // the per-voice fades used to compare instruments.
  _bus() {
    if (!this._output) {
      this._output = this.clock.createGain();
      this._output.connect(this.engine.busIn);
    }
    return this._output;
  }

  _clearVoices() {
    this.transport.cancel(this._wake);
    this._wake = null;
    this._needsRestore = false;
    this._silence(this._voices);
    if (this._next) this._next.undoReleases = null;
    for (const jump of this._window?.jumps ?? []) jump.undoReleases = null;
  }

  setMuted(muted) {
    const at = this.muteTime;
    if (this._beat) {
      this.transport.cancel(this._beat.wake);
      this._beat = null;
      if (this._muted) this._clearVoices();
      else {
        this._output.gain.cancelScheduledValues(at);
        if (!muted && this._until >= at - EPSILON) {
          this.transport.cancel(this._wake);
          this._fill(at); // rebook any attacks withdrawn inside lookahead
        }
      }
    }
    if (this._muted === muted) return;
    this._muted = muted;
    if (!this.running) return;
    if (muted) this._clearVoices();
    else this._fill(this.clock.currentTime, true);
  }

  stop({ letRing = false } = {}) {
    if (this._beat) this.transport.cancel(this._beat.wake);
    this._beat = this._output = null;
    if (this._wake) this.transport.cancel(this._wake);
    this._wake = this._current = this._next = null;
    this._spans = null;
    this._window = this._timeline = this._sourceSpans = null;
    this._needsRestore = false;
    if (letRing) this._voices.clear();
    else this._silence(this._voices);
    this.stopAudition();
  }

  audition(loop, event, tempo = 100, patch) {
    if (this.running) return;
    this.stopAudition();
    if (event?.midi == null) return;
    const when = this.clock.currentTime;
    const duration = Math.min(0.6, event.duration * loop.step * 240 / tempo);
    if (patch === undefined) patch = this.engine.instrumentFor(loop.instrument);
    for (const midi of pitches(event, this.engine.chordTable, shapeOf(this.engine))) {
      this._sound(this._preview, event.midi, midi, when, when + duration, velocityOf(loop), patch);
    }
  }

  stopAudition() { this._silence(this._preview); }

  _silence(ids, from = -Infinity) {
    const now = this.clock.currentTime;
    for (const id of ids) {
      const voice = this.engine.voices.get(id);
      if (voice && voice.startTime < from - EPSILON) continue;
      if (voice) {
        voice.stop(now);
        // Like voice stealing in AudioEngine, free the slot immediately.
        // Otherwise replacing pending notes can exhaust polyphony before
        // Web Audio delivers their onended callbacks and steal a live key.
        this.engine.voices.delete(id);
      }
      ids.delete(id);
    }
  }

  _sound(ids, root, midi, when, end, velocity, patch) {
    if (!velocity) return;
    const name = midiToNoteName(root);
    for (const playGroup of this.engine._playGroups(name, null, patch)) {
      const id = this.engine.voiceOn(name, midiToFrequency(midi), {
        when, velocity, patch, playGroup, audible: this._audible, onSteal: this._stolen,
        destination: this.running ? this._bus() : this.engine.busIn,
        isSynthetic: (midi - root) % 12 !== 0,
      });
      if (id == null) {
        this._needsRestore = true;
        continue;
      }
      this.engine.voiceOff(id, { when: end });
      ids.add(id);
    }
  }

  // Book each half-open window exactly once. One transport callback keeps
  // the window moving without allocating a queue for the whole composition.
  _fill(from, restore = false) {
    const now = this.clock.currentTime;
    this._advance(now);
    if (this._muted && !this._beat) return;
    for (const id of this._voices) {
      if (!this.engine.voices.has(id)) this._voices.delete(id);
    }
    const scheduled = this._until;
    const enter = this._muted ? this._beat.at : now;
    const exit = this._muted ? Infinity : this._beat?.at ?? Infinity;
    this._until = Math.min(enter + this.transport.lookahead, exit);
    // Advance with the audible clock, so late edits can still replace
    // attacks already scheduled in the lookahead window.
    const spans = this._spans;
    if (spans) {
      const span = this._nextSpan(now);
      if (!span) {
        this._wake = null;
        return;
      }
      // If a stalled tab missed the entrance, recover only the notes
      // still ringing there. An entrance already booked must never repeat.
      if (from == null && span.start >= scheduled - EPSILON && span.start < now) {
        from = now;
        restore = true;
      }
    }
    // If the scheduler slept past its window, a long gate inside this
    // cycle can still have bars left. Only consider previously unbooked
    // attacks on the same plan. Already sounding tones keep their phase.
    const boundary = this._next?.origin ?? Infinity;
    let gap = null;
    if (from == null && scheduled < now - LATE_GRACE && scheduled >= this._current.origin) {
      const limit = Math.min(boundary, exit, this._window?.jumps[0]?.origin ?? Infinity);
      const minimumEnd = now + 60 / this._current.tempo;
      if (limit >= minimumEnd - EPSILON) gap = { start: scheduled, end: now, minimumEnd };
    }
    from ??= Math.max(scheduled, now - LATE_GRACE);
    if (this._muted && from <= enter + EPSILON) {
      from = enter;
      restore = true;
    }
    if (from < boundary - EPSILON) this._render(this._current, from, Math.min(boundary, this._until), restore, gap);
    if (boundary < this._until - EPSILON) {
      if (from <= boundary + EPSILON) this._trimSustains();
      this._render(this._next, Math.max(from, boundary), this._until, restore && from > boundary);
    }
    for (const jump of this._window?.jumps ?? []) this._trimSustains(jump);
    if (this._until >= exit - EPSILON || (spans && this._until >= spans.at(-1).end - EPSILON)) {
      this._wake = null;
      return;
    }
    const next = spans ? Math.max(this._until, spans[this._spanIndex].start) : this._until;
    const wake = this.transport.schedule(next, () => {
      if (this._wake === wake) this._fill();
    });
    this._wake = wake;
  }

  _render(plan, from, until, restore = false, gap = null) {
    if (!this._spans) return this._renderNotes(plan, from, until, restore, Infinity, gap);
    // A part entering halfway through a note plays just its remainder.
    // Cap each release at the exit, even if that exit is many bars away.
    for (let i = this._spanIndex; i < this._spans.length; i++) {
      const span = this._spans[i];
      const { start, end } = span;
      if (start >= until - EPSILON) break;
      if (end <= from + EPSILON) continue;
      const cycle = cycleFor(plan, span);
      if (cycle) this._renderNotes(cycle, Math.max(from, start), Math.min(until, end), restore || start >= from - EPSILON, span.exit ?? end, gap);
    }
  }

  _renderNotes(plan, from, until, restore, exit = Infinity, gap = null) {
    const { attacks, origin, seconds, period, velocity, patch } = plan;
    // Jump over a stalled tab's missed cycles. Derive every timestamp from
    // the same origin so neither stalls nor rounding can shift the grid.
    for (let cycle = Math.max(0, cycleAt(plan, from)); ; cycle++) {
      const at = origin + cycle * period;
      if (at >= until - EPSILON) return;
      for (const attack of attacks) {
        const when = at + attack.start * seconds;
        const missed = !restore && when < from - EPSILON;
        if (missed && (!gap || when < gap.start - EPSILON)) continue;
        if (when >= until - EPSILON) return;
        for (const { midi, end } of attack.notes) {
          const release = Math.min(at + end * seconds, exit);
          if (release <= from + EPSILON) continue;
          // Skip late percussive hits. Restore a sustain only with at
          // least a beat left before its release, mute, edit or repeat.
          if (missed && release < gap.minimumEnd - EPSILON) continue;
          const start = missed ? gap.end : restore ? Math.max(when, from) : when;
          this._sound(this._voices, attack.root, midi, start, release, velocity, patch);
        }
      }
    }
  }
}
