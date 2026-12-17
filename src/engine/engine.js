/**
 * AudioEngine — time-addressable voice engine.
 *
 * All public methods take absolute AudioContext timestamps via `when`
 * (0 = now), so a future transport/scheduler drives the identical API
 * that live keyboard/MIDI input uses today.
 *
 * Chord expansion lives HERE: noteOn snapshots the chord (and key-scope
 * state) at call time and returns a NoteHandle capturing every voice, so
 * note-off never recomputes anything — editing the chord while holding a
 * note can no longer strand voices.
 *
 * Node topology:
 *   voices -> busIn -> [compressor?] -> [filter?] -> [effect?] -> [limiter?]
 *          -> [tremolo?] -> chainOut -> masterGain -> destination
 * busIn and masterGain are permanent (voices connect to busIn; the
 * visualizer taps masterGain). When the chain's structure changes (a
 * processor added, removed, retyped or rewired), a new chain is built
 * beside the old one and they crossfade; the old one is then torn down.
 */
import { CHORD_DEFINITIONS } from '../dsl/chords.js';
import { Voice, playGroupOf } from './voice.js';
import { createProcessor, createModulator, createLimiter, processorSignature, roleOf } from './component-factory.js';
import { resolveAttr, resolveNumeric } from './resolve.js';
import { smoothSet } from './param.js';
import { cancelAndHold } from './envelopes.js';
import { ComponentRole, TRIGGER_SCHEMAS } from '../dsl/schemas.js';
import { resolveChord, voiceChord, orderNotes, noteNameToMidi } from './voicing.js';

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

const CHAIN_FADE = 0.03;     // crossfade between old and new master chains
const CHAIN_PREROLL = 0.012; // new chain runs silently this long before fading in
const MIN_STEP = 0.03;       // arp / bass rhythm floor, seconds per step
const TAIL_PRESSURE = 0.75;  // share of the voice cap where arp tails shorten

export function midiToNoteName(midiNote) {
  const octave = Math.floor(midiNote / 12) - 1;
  return `${NOTE_NAMES[midiNote % 12]}${octave}`;
}

export function midiToFrequency(midiNote) {
  return 440 * Math.pow(2, (midiNote - 69) / 12);
}

export class AudioEngine {
  constructor(audioContext, store, { maxVoices = 64 } = {}) {
    this.audioContext = audioContext;
    this.store = store;
    this.maxVoices = maxVoices;

    // Permanent output stage — the visualizer connects to masterGain once
    this.masterGain = audioContext.createGain();
    this.masterGain.gain.value = 0.8;
    this.masterGain.connect(audioContext.destination);

    // Recording tap (realtime contexts only; offline contexts lack it)
    this.recordDestination = null;
    if (typeof audioContext.createMediaStreamDestination === 'function') {
      this.recordDestination = audioContext.createMediaStreamDestination();
      this.masterGain.connect(this.recordDestination);
    }

    // Permanent bus input; the chain behind it is rebuilt on structure change
    this.busIn = audioContext.createGain();
    this._chain = null; // { out, processors: [{ name, processor }], modulators, signature }

    this.voices = new Map();   // voiceId -> Voice
    this.handles = new Map();  // handleId -> NoteHandle
    this._voiceSeq = 0;
    this._handleSeq = 0;
    this.transport = null;

    // Chord name -> semitones (0 = root)
    this.chordTable = {};
    for (const chord of CHORD_DEFINITIONS) {
      this.chordTable[chord.name] = chord.semitones;
    }
    this._lastChord = null; // voiced MIDI notes of the last chord, for voice leading

    // Pitch bend: one constant source (in cents) feeds every oscillator's
    // detune, so a bend moves held voices and new ones alike
    this.bendSource = null;
    if (typeof audioContext.createConstantSource === 'function') {
      this.bendSource = audioContext.createConstantSource();
      this.bendSource.offset.value = 0;
      this.bendSource.start();
    }

    this._rebuildBus();
  }

  /**
   * Pitch bend from a controller: amount -1..1, scaled by master `bend`
   * (semitones). A short ramp keeps a fast strip from zippering.
   */
  setBend(amount) {
    if (!this.bendSource) return;
    const semitones = this._num('master', 'bend', 2);
    const cents = Math.max(-1, Math.min(1, amount)) * semitones * 100;
    const t = this.audioContext.currentTime;
    this.bendSource.offset.cancelScheduledValues(t);
    this.bendSource.offset.setTargetAtTime(cents, t, 0.005);
  }

  setTransport(transport) {
    this.transport = transport;
  }

  _time(when) {
    return when && when > 0 ? when : this.audioContext.currentTime;
  }

  // --------------------------------------------------------------------
  // Snapshot application (master chain + live param refresh)
  // --------------------------------------------------------------------

  _masterRefs() {
    // A reference written before its component is declared stays a plain
    // name in the store; it means the same thing
    const ref = (attr) => {
      const value = this.store.getTriggerAttribute('master', attr);
      if (value && value.type === 'component_ref') return value.value;
      return typeof value === 'string' && this.store.getComponent(value) ? value : null;
    };
    return {
      filter: ref('filter'),
      compressor: ref('compressor'),
      effect: ref('effect'),
    };
  }

  _masterSetting(attr) {
    const value = this.store.getTriggerAttribute('master', attr);
    return value ?? TRIGGER_SCHEMAS.master.attributes[attr]?.default;
  }

  /** Modulation written under master `volume` (a tremolo on the whole output) */
  _masterVolumeModulation() {
    const ref = this.store.getTriggerAttributeWithModulation('master', 'volume').modulation;
    return ref && ref.type === 'component_ref' ? ref : null;
  }

  /** What the master chain is made of; a change means building it again */
  _chainSignature() {
    const refs = this._masterRefs();
    const parts = [];
    for (const name of [refs.compressor, refs.filter, refs.effect]) {
      const component = name && this.store.getComponent(name);
      if (component && roleOf(component.type) === ComponentRole.PROCESSOR) parts.push(processorSignature(component));
    }
    if (this._masterSetting('limiter') === 'on') parts.push('limiter');
    const mod = this._masterVolumeModulation();
    if (mod && this.store.getComponent(mod.value)) parts.push(`volume<${mod.value}*${mod.amount ?? 1}`);
    return parts.join(' > ');
  }

  _rebuildBus() {
    const ctx = this.audioContext;
    const t = ctx.currentTime;
    const refs = this._masterRefs();
    const chain = { processors: [], modulators: [], signature: this._chainSignature() };

    // busIn -> [compressor] -> [filter] -> [effect] -> [limiter] -> [tremolo] -> out
    let tail = this.busIn;
    const append = (name, processor) => {
      tail.connect(processor.input);
      tail = processor.output;
      chain.processors.push({ name, processor });
    };
    for (const name of [refs.compressor, refs.filter, refs.effect]) {
      if (!name) continue;
      const component = this.store.getComponent(name);
      if (!component || roleOf(component.type) !== ComponentRole.PROCESSOR) continue;
      const processor = createProcessor(ctx, this.store, component, null, { when: t });
      if (processor) append(name, processor);
    }
    if (this._masterSetting('limiter') === 'on') append(null, createLimiter(ctx));

    const mod = this._masterVolumeModulation();
    const modComponent = mod && this.store.getComponent(mod.value);
    if (modComponent) {
      const tremolo = ctx.createGain();
      tremolo.gain.value = 1;
      const modulator = createModulator(ctx, this.store, modComponent, null);
      if (modulator) {
        modulator.connect(tremolo.gain, 'percentage', 1, t, Number.isFinite(mod.amount) ? mod.amount : 1);
        chain.modulators.push(modulator);
      }
      tail.connect(tremolo);
      tail = tremolo;
      chain.tremolo = tremolo;
    }

    // Crossfade: the new chain fades in as the old one fades out
    chain.out = ctx.createGain();
    tail.connect(chain.out);
    chain.out.connect(this.masterGain);
    const old = this._chain;
    if (old) {
      // A short pre-roll lets a processor with lookahead (the limiter) fill
      // before it is heard, so its first output isn't a step
      const from = t + CHAIN_PREROLL;
      chain.out.gain.setValueAtTime(0, t);
      chain.out.gain.setValueAtTime(0, from);
      chain.out.gain.linearRampToValueAtTime(1, from + CHAIN_FADE);
      // (hold wherever the old chain's own fade-in has got to, if it's mid-way)
      cancelAndHold(old.out.gain, from);
      old.out.gain.linearRampToValueAtTime(0, from + CHAIN_FADE);
      const teardown = () => this._disposeChain(old);
      if (typeof setTimeout === 'function') setTimeout(teardown, (CHAIN_PREROLL + CHAIN_FADE) * 1000 + 50);
      else teardown();
    }
    this._chain = chain;
  }

  _disposeChain(chain) {
    const first = chain.processors[0]?.processor.input || chain.tremolo || chain.out;
    try { this.busIn.disconnect(first); } catch (e) { /* fine */ }
    for (const { processor } of chain.processors) processor.dispose();
    for (const modulator of chain.modulators) {
      if (modulator.dispose) modulator.dispose();
      else modulator.stop(this.audioContext.currentTime);
    }
    for (const node of [chain.tremolo, chain.out]) {
      if (!node) continue;
      try { node.disconnect(); } catch (e) { /* fine */ }
    }
  }

  /** The master chain's processors, in order (for inspection and tests) */
  get busProcessors() {
    return this._chain ? this._chain.processors : [];
  }

  /**
   * Apply the (already-parsed) instance store to the running graph.
   * `at` is reserved for quantized application via a transport.
   * Returns whether the bus structure was rebuilt.
   */
  applySnapshot({ at = 0 } = {}) {
    const structureChanged = this._chainSignature() !== this._chain?.signature;

    if (structureChanged) {
      this._rebuildBus();
    } else {
      // Values-only: every bound processor follows the document live
      for (const { processor } of this._chain.processors) processor.refresh();
      for (const modulator of this._chain.modulators) if (modulator.refresh) modulator.refresh();
    }

    // Held notes follow the document too: a knob, a strip or a typed
    // number moves vibrato depth, oscillator levels, note filters...
    for (const voice of this.voices.values()) voice.refresh();

    const volume = resolveNumeric(this.store, this.store.getTriggerAttribute('master', 'volume'), null,
      TRIGGER_SCHEMAS.master.attributes.volume.default);
    smoothSet(this.audioContext, this.masterGain.gain, Math.max(0, Math.min(1, volume / 100)));

    return structureChanged;
  }

  // --------------------------------------------------------------------
  // Notes and voices
  // --------------------------------------------------------------------

  // Held chord key > note-specific chord ('c4', then 'c') > master chord
  _chordSpec(noteName, keyScope) {
    const get = (scope) => this.store.getTriggerAttribute(scope, 'chord');
    const keyChord = keyScope && get(keyScope);
    return (keyChord && keyChord !== 'none' && keyChord)
      || get(`note_${noteName}`)
      || get(`note_${noteName.replace(/-?\d+$/, '')}`)
      || get('master')
      || 'none';
  }

  _num(scope, attr, fallback, scopeKey = null) {
    return resolveNumeric(this.store, this.store.getTriggerAttribute(scope, attr), scopeKey, fallback);
  }

  _barSeconds() {
    const tempo = Math.max(20, this._num('master', 'tempo', 100));
    return 240 / tempo;
  }

  /**
   * Settings for one play group. A named play (`play sparkle`) takes what
   * it sets and falls back to the main `play` section for the rest. A held
   * key or pad's `mode` overrides the main play only: oscillators given
   * their own play keep it.
   */
  _playSettings(keyScope, group = '') {
    const scope = group ? `play_${group}` : 'play';
    const raw = (attr) => {
      const own = this.store.getTriggerAttribute(scope, attr);
      return own !== undefined && own !== null ? own : this.store.getTriggerAttribute('play', attr);
    };
    const num = (attr, fallback) => resolveNumeric(this.store, raw(attr), keyScope, fallback);
    const keyMode = !group && keyScope && this.store.getTriggerAttribute(keyScope, 'mode');
    return {
      mode: keyMode || raw('mode') || 'chord',
      strum: Math.max(0, num('strum', 30)) / 1000,
      direction: raw('direction') || 'up',
      rate: Math.max(1 / 64, num('rate', 0.125)),
      octaves: Math.max(1, Math.min(4, Math.round(num('octaves', 1)))),
      gate: Math.max(0.05, Math.min(1, num('gate', 80) / 100)),
    };
  }

  /** The play groups the chord oscillators fall into ('' = main play) */
  _playGroups(noteName, keyScope) {
    const { components } = this._componentsForNote(`note_${noteName}`, keyScope);
    const groups = new Set();
    for (const osc of Object.values(components.oscillators || {})) {
      const plays = resolveAttr(this.store, osc.attributes.plays, keyScope || `note_${noteName}`).value || 'both';
      if (plays === 'bass') continue;
      groups.add(playGroupOf(this.store, osc, keyScope || `note_${noteName}`));
    }
    if (groups.size === 0) groups.add('');
    return [...groups];
  }

  _bassSettings() {
    return {
      mode: this.store.getTriggerAttribute('bass', 'mode') || 'off',
      octave: Math.round(this._num('bass', 'octave', -1)),
      rhythm: Math.max(0, this._num('bass', 'rhythm', 0)),
    };
  }

  /**
   * The notes a key press will sound, after chord lookup and voicing.
   * Pure with respect to audio; updates the voice-leading memory.
   */
  chordNotes(midiNote, keyScope = null) {
    const noteName = midiToNoteName(midiNote);
    const spec = this._chordSpec(noteName, keyScope);
    const chord = resolveChord(spec, this.chordTable) || { intervals: [0], custom: false };
    const master = (attr) => this.store.getTriggerAttribute('master', attr);
    const notes = voiceChord(midiNote, chord.intervals, {
      voicing: master('voicing') || 'close',
      register: noteNameToMidi(master('register')),
      leading: master('leading') === 'on',
      previous: this._lastChord,
      custom: chord.custom,
    });
    if (notes.length > 1) this._lastChord = notes;

    const pitchClass = noteName.replace(/-?\d+$/, '');
    const label = (spec === 'none' || !spec) ? noteName
      : chord.custom ? `${noteName} (${spec})`
      : `${pitchClass} ${spec}`;
    return { notes, label };
  }

  _componentsForNote(noteScope, keyScope) {
    let components = this.store.getAllComponentsInScope('global');
    const merge = (extra) => {
      const result = { ...components };
      for (const [type, instances] of Object.entries(extra)) {
        result[type] = { ...result[type], ...instances };
      }
      return result;
    };

    // Trigger-scoped components only (no global merge — global processors
    // are patched via master references, not per voice)
    const noteComponents = this.store.getTriggerScopedComponents(noteScope);
    components = merge(noteComponents);
    let keyComponents = {};
    if (keyScope) {
      keyComponents = this.store.getTriggerScopedComponents(keyScope);
      components = merge(keyComponents);
    }

    const scopedProcessors = [];
    for (const scoped of [noteComponents, keyComponents]) {
      for (const instances of Object.values(scoped)) {
        for (const component of Object.values(instances)) {
          if (roleOf(component.type) === ComponentRole.PROCESSOR) {
            scopedProcessors.push(component);
          }
        }
      }
    }

    return { components, scopedProcessors };
  }

  _resumeIfNeeded() {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
  }

  /**
   * Start a note: chord lookup, voicing, play mode (chord / strum / arp)
   * and the bass part. Returns a NoteHandle that owns every voice and
   * every scheduled event, so off() always silences everything.
   * @param {number} midiNote - MIDI note number of the root
   */
  noteOn(midiNote, { velocity = 127, keyScope = null, when = 0 } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);
    const noteName = midiToNoteName(midiNote);
    const { notes, label } = this.chordNotes(midiNote, keyScope);
    const rootPc = ((midiNote % 12) + 12) % 12;

    const handle = {
      id: `h${this._handleSeq++}`,
      root: noteName,
      label,
      notes,
      voices: [],
      events: [],
      stopped: false,
      off: (opts = {}) => this.noteOff(handle, opts),
    };

    // All chord voices use the played note's scope (note_c4 overrides apply).
    // `chordSize` is how many tones sound together, for master `balance`.
    const sound = (m, at, part = 'chord', playGroup = '', chordSize = 1) => {
      const frequency = midiToFrequency(m);
      const voiceId = this.voiceOn(noteName, frequency, {
        velocity, keyScope, when: at, part, playGroup, chordSize,
        isSynthetic: ((m % 12) + 12) % 12 !== rootPc,
      });
      handle.voices.push({ voiceId, frequency, isRoot: m === midiNote, repeating: handle.repeating });
      return voiceId;
    };

    // Each play group plays the same chord its own way: one oscillator can
    // hold it while another arpeggiates it
    for (const group of this._playGroups(noteName, keyScope)) {
      this._playChord(handle, notes, t, this._playSettings(keyScope, group),
        (m, at, size) => sound(m, at, 'chord', group, size));
    }

    this._startBass(handle, midiNote, t, (m, at, part, size) => sound(m, at, part, '', size));

    this.handles.set(handle.id, handle);
    return handle;
  }

  _playChord(handle, notes, t, play, sound) {
    if (play.mode === 'arp' && this.transport && notes.length > 0) {
      const sequence = orderNotes(notes, play.direction, play.octaves);
      const step = Math.max(MIN_STEP, play.rate * this._barSeconds());
      this._repeat(handle, t, step, (i, at) => {
        const m = play.direction === 'random'
          ? sequence[Math.floor(Math.random() * sequence.length)]
          : sequence[i % sequence.length];
        const id = sound(m, at, 1);
        this.voiceOff(id, { when: at + step * play.gate, maxRelease: this._tailLimit(step) });
      });
    } else if (play.mode === 'strum' && notes.length > 1) {
      const ordered = play.direction === 'random'
        ? [...notes].sort(() => Math.random() - 0.5)
        : orderNotes(notes, play.direction === 'down' ? 'down' : 'up', 1);
      ordered.forEach((m, i) => sound(m, t + i * play.strum, notes.length));
    } else {
      notes.forEach(m => sound(m, t, notes.length));
    }
  }

  _startBass(handle, midiNote, t, sound) {
    const bass = this._bassSettings();
    if (bass.mode === 'off') return;
    const root = midiNote + 12 * bass.octave;
    const pattern = bass.mode === 'fifth' ? [root, root + 7] : [root];

    if (bass.rhythm <= 0 || !this.transport) {
      pattern.forEach(m => sound(m, t, 'bass', pattern.length));
      return;
    }
    const step = Math.max(MIN_STEP, bass.rhythm * this._barSeconds());
    this._repeat(handle, t, step, (i, at) => {
      const id = sound(pattern[i % pattern.length], at, 'bass', 1);
      this.voiceOff(id, { when: at + step * 0.9, maxRelease: this._tailLimit(step) });
    });
  }

  /**
   * How long a repeating note may ring after its gate: unlimited, until the
   * voices run short; then about one step, so tails don't crowd out held notes
   */
  _tailLimit(step) {
    return this.voices.size >= this.maxVoices * TAIL_PRESSURE ? Math.max(MIN_STEP, step) : Infinity;
  }

  /**
   * Run fn(i, at) now and every `step` seconds until the handle stops.
   * Steps already in the past (a background tab slowed the timers) are
   * skipped rather than played in a burst; the pattern keeps its phase.
   */
  _repeat(handle, t, step, fn) {
    const tick = (i, at) => {
      if (handle.stopped) return;
      const now = this.audioContext.currentTime;
      if (at < now - 0.005) {
        const behind = Math.ceil((now - at) / step);
        i += behind;
        at += behind * step;
      }
      handle.repeating = true;
      try { fn(i, at); } finally { handle.repeating = false; }
      // Keep the handle's voice list short: only finished (released) notes
      // drop off, never a held one
      this._trimHandle(handle);
      const event = this.transport.schedule(at + step, (next) => {
        const k = handle.events.indexOf(event);
        if (k >= 0) handle.events.splice(k, 1);
        tick(i + 1, next);
      });
      handle.events.push(event);
    };
    tick(0, t);
  }

  _trimHandle(handle, keep = 16) {
    if (handle.voices.length <= keep) return;
    let excess = handle.voices.length - keep;
    handle.voices = handle.voices.filter(({ voiceId }) => {
      if (excess <= 0) return true;
      const voice = this.voices.get(voiceId);
      const finished = !voice || (voice.released && (voice.releaseAt ?? 0) <= this.audioContext.currentTime);
      if (finished) { excess--; return false; }
      return true;
    });
  }

  noteOff(handle, { when = 0 } = {}) {
    if (!handle || !this.handles.has(handle.id)) return;
    const t = this._time(when);
    this._silence(handle, t);
    this.handles.delete(handle.id);
  }

  _silence(handle, t) {
    handle.stopped = true;
    if (this.transport) {
      for (const event of handle.events) this.transport.cancel(event);
    }
    handle.events = [];
    for (const { voiceId, repeating } of handle.voices) {
      const voice = this.voices.get(voiceId);
      if (voice && voice.startTime > t && repeating) {
        // An arp or bass step scheduled ahead never sounds after key-up
        voice.cancel();
        continue;
      }
      // A strummed tone that hasn't started yet still releases after it starts
      const at = voice && voice.startTime > t ? voice.startTime + 0.005 : t;
      this.voiceOff(voiceId, { when: at });
    }
  }

  /**
   * Start a single voice (chord-agnostic). Returns its id.
   */
  voiceOn(noteName, frequency, { velocity = 127, keyScope = null, when = 0, isSynthetic = false, part = 'chord', playGroup = '', chordSize = 1 } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);

    // Polyphony cap. A voice counts until it is reaped; released notes are
    // stolen first (the one closest to its end), then the oldest held
    if (this.voices.size >= this.maxVoices) {
      const victim = this._stealCandidate();
      if (victim) {
        victim.stop(this.audioContext.currentTime);
        this.voices.delete(victim.id);
      }
    }

    const noteScope = `note_${noteName}`;
    const { components, scopedProcessors } = this._componentsForNote(noteScope, keyScope);

    const voice = new Voice(this.audioContext, this.store, {
      id: `v${this._voiceSeq++}`,
      noteName,
      frequency,
      velocity,
      noteScope,
      keyScope,
      components,
      scopedProcessors,
      isSynthetic,
      part,
      playGroup,
      chordSize,
      bendSource: this.bendSource,
      onEnded: (v) => this.voices.delete(v.id),
    });

    voice.start(this.busIn, t);
    this.voices.set(voice.id, voice);
    return voice.id;
  }

  _stealCandidate() {
    let released = null;
    let held = null;
    for (const voice of this.voices.values()) {
      if (voice.released) {
        if (!released || (voice.endTime ?? Infinity) < (released.endTime ?? Infinity)) released = voice;
      } else if (!held || voice.startTime < held.startTime) {
        held = voice;
      }
    }
    return released || held;
  }

  voiceOff(voiceId, { when = 0, maxRelease = Infinity } = {}) {
    const voice = this.voices.get(voiceId);
    if (!voice) return;
    voice.release(this._time(when), { maxRelease });
    // The voice deletes itself from the map when it actually ends
  }

  allOff({ when = 0 } = {}) {
    const t = this._time(when);
    for (const handle of this.handles.values()) this._silence(handle, t);
    for (const voice of this.voices.values()) {
      voice.release(t);
    }
    this.handles.clear();
  }

  /**
   * Info for the note display: currently sounding voices.
   */
  activeVoiceInfo() {
    const info = [];
    for (const voice of this.voices.values()) {
      const now = this.audioContext.currentTime;
      const sounding = voice.startTime <= now + 0.02 &&
        (!voice._released || (voice.releaseAt ?? 0) > now);
      if (sounding) {
        info.push({ frequency: voice.frequency, isSynthetic: voice.isSynthetic });
      }
    }
    return info.sort((a, b) => a.frequency - b.frequency);
  }

  /** Names of the chords currently held, e.g. ['d minor7'] */
  heldChordLabels() {
    return [...this.handles.values()].map(h => h.label);
  }
}

// Global instance (window.audioEngine is the visualizer bridge)
let audioEngine = null;

function initializeAudioEngine(audioContext, store) {
  audioEngine = new AudioEngine(audioContext, store);
  window.audioEngine = audioEngine;
  console.log('Audio engine initialized');
  return audioEngine;
}

export { audioEngine, initializeAudioEngine };
