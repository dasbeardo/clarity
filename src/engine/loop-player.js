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

// Where a written note actually sounds. "quantize" pulls the offset and any
// fractional length toward the grid: 0 plays the text as written, 100 on
// the grid. The text keeps every offset, so the dial can be turned back.
export function timing(event, quantize = 0, length = Infinity) {
  const pull = 1 - quantize / 100;
  const whole = Math.max(1, Math.round(event.duration));
  let start = event.start + (event.late ?? 0) * pull;
  // A note played just before the downbeat belongs to the end of the loop.
  if (start < 0) start += length;
  if (start >= length) start -= length;
  return { start, duration: event.duration + (whole - event.duration) * (1 - pull) };
}

export function noteVelocity(event, loop) {
  const level = velocityOf(loop);
  if (!level || event.velocity == null) return level;
  return Math.max(1, Math.round(event.velocity * level / 127));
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
    const { start, duration } = timing(event, loop.quantize, loop.length);
    for (const midi of chords[index]) {
      const old = tied && held.get(midi);
      const tone = old && old.end === start ? old : { midi };
      if (tone !== old) notes.push(tone);
      tone.end = start + duration;
      current.set(midi, tone);
    }
    // Ties keep their original level. New attacks balance against the
    // whole voicing, including the notes already held.
    attacks.push({ start, root: event.midi, notes, velocity: noteVelocity(event, loop), chordSize: chords[index].length });
    held = current;
    previous = event;
  }
  // Rendering walks attacks in time order; notes placed with "at" or
  // nudged by "late" can be written out of order.
  attacks.sort((a, b) => a.start - b.start);
  // Ignore changes to comments, source line numbers and other editor metadata.
  const velocity = velocityOf(loop);
  const key = JSON.stringify([tempo, loop.step, loop.length, velocity, loop.instrument, shape, attacks]);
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
  return { tempo, origin, phrases, patch, key };
}

// A named phrase starts on its entrance. A queued edit within that span
// picks up on the previous version's next wrap. Plain tracks have one clock
// from the beginning of the song and continue counting through gaps.
function cycleFor(plan, span) {
  if (!plan.phrases) return plan;
  const cycle = span && plan.phrases.get(span.phrase);
  if (cycle) return { ...cycle, origin: Math.max(plan.origin, span.start) };
}

// Adjacent bars can differ by a few ulps when calculated from different
// subdivisions (e.g. three pulse steps versus a bar of sixteenths).
const EPSILON = 1e-9;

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
  _trimSustains() {
    const at = this._next.origin;
    for (const id of this._voices) {
      const voice = this.engine.voices.get(id);
      if (voice && voice.startTime < at - EPSILON && voice.releaseAt > at + EPSILON) {
        const undo = voice.bookEarlierRelease(at);
        if (undo) (this._next.undoReleases ??= []).push(undo);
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
    const cycle = cycleFor(this._current, span);
    if (!cycle) return null;
    const { loop, tempo, origin, seconds } = cycle;
    if (origin > now + EPSILON) return null;
    const elapsed = Math.max(0, now - origin) / seconds;
    const nearest = Math.round(elapsed);
    const step = (Math.abs(elapsed - nearest) < 1e-8 ? nearest : elapsed) % loop.length;
    // The latest note to have started; with "at", text order isn't time order.
    let event;
    for (const e of loop.events) if (e.start <= step && !(event && event.start > e.start)) event = e;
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
    const cycle = cycleFor(this._current, span);
    if (!cycle) return span?.end ?? now;
    const wrap = cycle.origin + (cycleAt(cycle, now) + 1) * cycle.period;
    return Math.min(wrap, span?.end ?? Infinity);
  }

  // Replace the pending cycle, or cancel it by queuing the current score again.
  // A shared tempo change can override the natural end of this track.
  queue(loop, tempo, { at, now = this.clock.currentTime, songPending = false } = {}) {
    if (!this.running) return;
    if (loop && !loop.length && !(this._spans && loop.phrases)) return this.stop();
    this._advance(now);
    const boundary = at ?? this.nextWrap(now);
    const plan = this._current;
    const previous = this._next;
    const edit = loop && compile(loop, tempo ?? plan.tempo, boundary, this.engine, this._spans);
    const changing = edit && edit.key !== plan.key;
    // Notes wait for the wrap, or the next play for a changed song.
    // Both accept live edits to the current sound, even between notes.
    // A parse error or deleted instrument leaves its last snapshot intact.
    const patch = plan.patch;
    if ((changing || songPending) && patch && this.engine.store.components.triggers[patch.scopeKey]) {
      Object.assign(patch.store, this.engine.store);
    }
    if (!changing) {
      if (edit) this._current = { ...edit, origin: plan.origin };
      if (!previous) return;
      this._next = null;
    } else {
      if (boundary === previous?.origin) {
        if (edit.key === previous.key) {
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
    this._fill(Math.max(now - 0.003, Math.min(this._until, from)));
  }

  setMuted(muted) {
    if (this._muted === muted) return;
    this._muted = muted;
    if (!this.running) return;
    if (muted) {
      this.transport.cancel(this._wake);
      this._wake = null;
      this._silence(this._voices);
      if (this._next) this._next.undoReleases = null;
    } else {
      // Rejoin at the current step, including the remainder of held notes.
      this._fill(this.clock.currentTime, true);
    }
  }

  stop({ letRing = false } = {}) {
    if (this._wake) this.transport.cancel(this._wake);
    this._wake = this._current = this._next = null;
    this._spans = null;
    if (letRing) this._voices.clear();
    else this._silence(this._voices);
    this.stopAudition();
  }

  audition(loop, event, tempo = 100) {
    if (this.running) return;
    this.stopAudition();
    if (event?.midi == null) return;
    const when = this.clock.currentTime;
    const duration = Math.min(0.6, event.duration * loop.step * 240 / tempo);
    const patch = this.engine.instrumentFor(loop.instrument);
    const notes = pitches(event, this.engine.chordTable, shapeOf(this.engine));
    for (const midi of notes) {
      this._sound(this._preview, event.midi, midi, when, when + duration, noteVelocity(event, loop), patch, notes.length);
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

  _sound(ids, root, midi, when, end, velocity, patch, chordSize) {
    if (!velocity) return;
    const name = midiToNoteName(root);
    for (const playGroup of this.engine._playGroups(name, null, patch)) {
      const id = this.engine.voiceOn(name, midiToFrequency(midi), {
        when, velocity, patch, playGroup, chordSize, isSynthetic: (midi - root) % 12 !== 0,
      });
      this.engine.voiceOff(id, { when: end });
      ids.add(id);
    }
  }

  // Book each half-open window exactly once. One transport callback keeps
  // the window moving without allocating a queue for the whole composition.
  _fill(from, restore = false) {
    if (this._muted) return;
    const now = this.clock.currentTime;
    this._advance(now);
    for (const id of this._voices) {
      if (!this.engine.voices.has(id)) this._voices.delete(id);
    }
    const scheduled = this._until;
    this._until = now + this.transport.lookahead;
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
    from ??= Math.max(scheduled, now - 0.003);
    const boundary = this._next?.origin ?? Infinity;
    this._render(this._current, from, Math.min(boundary, this._until), restore);
    if (boundary < this._until - EPSILON) {
      if (from <= boundary + EPSILON) this._trimSustains();
      this._render(this._next, Math.max(from, boundary), this._until);
    }
    if (spans && this._until >= spans.at(-1).end - EPSILON) {
      this._wake = null;
      return;
    }
    const next = spans ? Math.max(this._until, spans[this._spanIndex].start) : this._until;
    const wake = this.transport.schedule(next, () => {
      if (this._wake === wake) this._fill();
    });
    this._wake = wake;
  }

  _render(plan, from, until, restore = false) {
    if (!this._spans) return this._renderNotes(plan, from, until, restore);
    // A part entering halfway through a note plays just its remainder.
    // Cap each release at the exit, even if that exit is many bars away.
    for (let i = this._spanIndex; i < this._spans.length; i++) {
      const span = this._spans[i];
      const { start, end } = span;
      if (start >= until - EPSILON) break;
      if (end <= from + EPSILON) continue;
      const cycle = cycleFor(plan, span);
      if (cycle) this._renderNotes(cycle, Math.max(from, start), Math.min(until, end), restore || start >= from - EPSILON, end);
    }
  }

  _renderNotes(plan, from, until, restore, exit = Infinity) {
    const { attacks, origin, seconds, period, patch } = plan;
    // Jump over a stalled tab's missed cycles. Derive every timestamp from
    // the same origin so neither stalls nor rounding can shift the grid.
    for (let cycle = Math.max(0, cycleAt(plan, from)); ; cycle++) {
      const at = origin + cycle * period;
      if (at >= until - EPSILON) return;
      for (const attack of attacks) {
        const when = at + attack.start * seconds;
        if (!restore && when < from - EPSILON) continue;
        if (when >= until - EPSILON) return;
        for (const { midi, end } of attack.notes) {
          const release = Math.min(at + end * seconds, exit);
          if (release > from + EPSILON) {
            const start = restore ? Math.max(when, from) : when;
            this._sound(this._voices, attack.root, midi, start, release, attack.velocity, patch, attack.chordSize);
          }
        }
      }
    }
  }
}
