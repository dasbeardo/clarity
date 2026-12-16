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
 *   voices -> busIn -> [compressor?] -> [filter?] -> masterGain -> destination
 * masterGain is permanent (the visualizer taps it once); structure changes
 * rebuild only the busIn..filter section.
 */
import { CHORD_DEFINITIONS } from '../dsl/chords.js';
import { InstanceStore } from '../dsl/instance-store.js';
import { Voice, playGroupOf } from './voice.js';
import { createProcessor, refreshProcessor, roleOf } from './component-factory.js';
import { resolveAttr, resolveNumeric } from './resolve.js';
import { smoothSet } from './param.js';
import { ComponentRole } from '../dsl/schemas.js';
import { resolveChord, voiceChord, orderNotes, noteNameToMidi } from './voicing.js';

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

export function midiToNoteName(midiNote) {
  const octave = Math.floor(midiNote / 12) - 1;
  return `${NOTE_NAMES[midiNote % 12]}${octave}`;
}

export function midiToFrequency(midiNote) {
  return 440 * Math.pow(2, (midiNote - 69) / 12);
}

export class AudioEngine {
  constructor(audioContext, store, { maxVoices = 32 } = {}) {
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

    // Rebuilt-on-structure-change bus section
    this.busIn = null;
    this._busProcessors = []; // [{ name, processor }]
    this._lastFilterRef = null;
    this._lastCompressorRef = null;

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
    const ref = (attr) => {
      const value = this.store.getTriggerAttribute('master', attr);
      return (value && value.type === 'component_ref') ? value.value : null;
    };
    return {
      filter: ref('filter'),
      compressor: ref('compressor'),
      effect: ref('effect'),
    };
  }

  _rebuildBus() {
    if (this.busIn) {
      this.busIn.disconnect();
      for (const { processor } of this._busProcessors) {
        try { processor.node.disconnect(); } catch (e) { /* fine */ }
      }
    }
    this._busProcessors = [];

    const refs = this._masterRefs();
    // Keep sounding voices attached when a master processor changes.
    this.busIn ??= this.audioContext.createGain();

    // busIn -> [compressor] -> [filter] -> [effect] -> masterGain
    let tail = this.busIn;
    for (const name of [refs.compressor, refs.filter, refs.effect]) {
      if (!name) continue;
      const component = this.store.getComponent(name);
      if (!component || roleOf(component.type) !== ComponentRole.PROCESSOR) continue;
      const processor = createProcessor(this.audioContext, this.store, component, null);
      if (!processor) continue;
      tail.connect(processor.input);
      tail = processor.output;
      this._busProcessors.push({ name, processor });
    }
    tail.connect(this.masterGain);

    this._lastFilterRef = refs.filter;
    this._lastCompressorRef = refs.compressor;
    this._lastEffectRef = refs.effect;
  }

  /**
   * Apply the (already-parsed) instance store to the running graph.
   * `at` is reserved for quantized application via a transport.
   * Returns whether the bus structure was rebuilt.
   */
  applySnapshot({ at = 0 } = {}) {
    const refs = this._masterRefs();
    const structureChanged =
      refs.filter !== this._lastFilterRef ||
      refs.compressor !== this._lastCompressorRef ||
      refs.effect !== this._lastEffectRef;

    if (structureChanged) {
      this._rebuildBus();
    } else {
      // Values-only: refresh every bound processor param live
      for (const { name, processor } of this._busProcessors) {
        const component = this.store.getComponent(name);
        if (component) refreshProcessor(this.audioContext, this.store, component, processor, null);
      }
    }

    // Held notes follow the document too: a knob or strip bound to a
    // variable moves vibrato depth, oscillator levels, note filters...
    for (const voice of this.voices.values()) voice.refresh(this.store);

    const volume = resolveNumeric(this.store, this.store.getTriggerAttribute('master', 'volume'), null, 80);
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

  // The parser replaces its registries on each edit. Retain their references
  // so a phrase can finish on its original instrument even if a single edit
  // both reassigns the track and removes that instrument's definition.
  instrumentFor(name) {
    if (!name) return null;
    const store = Object.assign(new InstanceStore(), this.store);
    return { name, scopeKey: `instrument_${name}`, store };
  }

  /** The play groups the chord oscillators fall into ('' = main play) */
  _playGroups(noteName, keyScope, patch = null) {
    const noteScope = `note_${noteName}`;
    const { components } = this._componentsForNote(noteScope, keyScope, patch);
    const store = patch?.store ?? this.store;
    const scope = patch?.scopeKey ?? keyScope ?? noteScope;
    const groups = new Set();
    for (const osc of Object.values(components.oscillators || {})) {
      const plays = resolveAttr(store, osc.attributes.plays, scope).value || 'both';
      if (plays === 'bass') continue;
      groups.add(playGroupOf(store, osc, scope));
    }
    if (!patch && groups.size === 0) groups.add('');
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

  _componentsForNote(noteScope, keyScope, patch = null) {
    // A named instrument owns its entire voice. Only the default patch
    // layers global, note and key oscillators. Both feed the master bus.
    const store = patch?.store ?? this.store;
    const components = patch ? {} : { ...store.getAllComponentsInScope('global') };
    const scopes = patch ? [patch.scopeKey] : [noteScope, keyScope];
    const scopedProcessors = [];
    for (const scope of scopes) {
      if (!scope) continue;
      for (const [type, instances] of Object.entries(store.getTriggerScopedComponents(scope))) {
        components[type] = { ...components[type], ...instances };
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
  noteOn(midiNote, { velocity = 127, keyScope = null, instrument = null, when = 0 } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);
    const noteName = midiToNoteName(midiNote);
    const patch = this.instrumentFor(instrument);
    const { notes, label } = this.chordNotes(midiNote, keyScope);
    const rootPc = ((midiNote % 12) + 12) % 12;

    const handle = {
      id: `h${this._handleSeq++}`,
      root: noteName,
      label,
      notes,
      startTime: t,
      releaseAt: Infinity,
      voices: [],
      events: [],
      stopped: false,
      off: (opts = {}) => this.noteOff(handle, opts),
    };

    // All chord voices use the played note's scope (note_c4 overrides apply)
    const sound = (m, at, part = 'chord', playGroup = '') => {
      const frequency = midiToFrequency(m);
      const voiceId = this.voiceOn(noteName, frequency, {
        velocity, keyScope, patch, when: at, part, playGroup, owner: handle,
        isSynthetic: ((m % 12) + 12) % 12 !== rootPc,
      });
      handle.voices.push({ voiceId, frequency, isRoot: m === midiNote });
      return voiceId;
    };

    // Each play group plays the same chord its own way: one oscillator can
    // hold it while another arpeggiates it
    for (const group of this._playGroups(noteName, keyScope, patch)) {
      this._playChord(handle, notes, t, this._playSettings(keyScope, group),
        (m, at) => sound(m, at, 'chord', group));
    }

    this._startBass(handle, midiNote, t, sound);

    this.handles.set(handle.id, handle);
    return handle;
  }

  _playChord(handle, notes, t, play, sound) {
    if (play.mode === 'arp' && this.transport && notes.length > 0) {
      const sequence = orderNotes(notes, play.direction, play.octaves);
      const step = play.rate * this._barSeconds();
      this._repeat(handle, t, step, (i, at) => {
        const m = play.direction === 'random'
          ? sequence[Math.floor(Math.random() * sequence.length)]
          : sequence[i % sequence.length];
        const id = sound(m, at);
        this.voiceOff(id, { when: Math.min(at + step * play.gate, handle.releaseAt) });
      });
    } else if (play.mode === 'strum' && notes.length > 1) {
      const ordered = play.direction === 'random'
        ? [...notes].sort(() => Math.random() - 0.5)
        : orderNotes(notes, play.direction === 'down' ? 'down' : 'up', 1);
      ordered.forEach((m, i) => sound(m, t + i * play.strum));
    } else {
      notes.forEach(m => sound(m, t));
    }
  }

  _startBass(handle, midiNote, t, sound) {
    const bass = this._bassSettings();
    if (bass.mode === 'off') return;
    const root = midiNote + 12 * bass.octave;
    const pattern = bass.mode === 'fifth' ? [root, root + 7] : [root];

    if (bass.rhythm <= 0 || !this.transport) {
      pattern.forEach(m => sound(m, t, 'bass'));
      return;
    }
    const step = bass.rhythm * this._barSeconds();
    this._repeat(handle, t, step, (i, at) => {
      const id = sound(pattern[i % pattern.length], at, 'bass');
      this.voiceOff(id, { when: Math.min(at + step * 0.9, handle.releaseAt) });
    });
  }

  /** Run fn(i, at) now and every `step` seconds until the handle stops */
  _repeat(handle, t, step, fn) {
    // Allow a few milliseconds of jitter. After a stall jump directly to
    // the next grid position, preserving the pitch sequence as well as time.
    const grace = Math.min(0.003, step / 2);
    const tick = (i, at) => {
      if (handle.stopped) return;
      const earliest = this.audioContext.currentTime - grace;
      let nextIndex = i + 1;
      if (i > 0 && at < earliest) {
        nextIndex = Math.max(nextIndex, Math.ceil((earliest - t) / step));
      } else {
        fn(i, at);
      }
      // A held chord or bass can outlast any number of rhythmic steps.
      // Drop only voices the engine has already reaped or stolen.
      handle.voices = handle.voices.filter(({ voiceId }) => this.voices.has(voiceId));
      const next = t + nextIndex * step;
      if (next >= handle.releaseAt || next <= at) {
        this._retireHandle(handle);
        return;
      }
      const event = this.transport.schedule(next, (when) => {
        const k = handle.events.indexOf(event);
        if (k >= 0) handle.events.splice(k, 1);
        tick(nextIndex, when);
      });
      handle.events.push(event);
    };
    tick(0, t);
  }

  noteOff(handle, { when = 0 } = {}) {
    if (!handle || this.handles.get(handle.id) !== handle) return;
    handle.releaseAt = Math.min(this._time(when), handle.releaseAt);
    const now = this.audioContext.currentTime;

    // A release is an exclusive end time. Some attacks still belong to
    // the transport, others have already been submitted to Web Audio.
    handle.events = handle.events.filter(event => {
      if (handle.releaseAt > now && event.when < handle.releaseAt) return true;
      this.transport?.cancel(event);
      return false;
    });
    for (const { voiceId } of handle.voices) this.voiceOff(voiceId, { when: handle.releaseAt });
    this._retireHandle(handle);
  }

  // Keep a future release addressable: the player can still stop it early.
  _retireHandle(handle) {
    if (handle.releaseAt === Infinity || handle.events.length) return;
    if (handle.releaseAt > this.audioContext.currentTime &&
        handle.voices.some(({ voiceId }) => this.voices.has(voiceId))) return;
    handle.stopped = true;
    this.handles.delete(handle.id);
  }

  /**
   * Start a single voice (chord-agnostic). Returns its id.
   */
  voiceOn(noteName, frequency, {
    velocity = 127, keyScope = null, when = 0, isSynthetic = false,
    part = 'chord', playGroup = '', owner = null, patch = null,
  } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);

    // Let a fading release give way before stealing a sustained note from
    // another track or a live player. Lookahead gates can still be in the future.
    if (this.voices.size >= this.maxVoices) {
      const now = this.audioContext.currentTime;
      let oldest = null, tail = null;
      for (const voice of this.voices.values()) {
        if (!oldest || voice.startTime < oldest.startTime) oldest = voice;
        if (voice.releaseAt <= now && (!tail || voice.releaseAt < tail.releaseAt)) tail = voice;
      }
      const victim = tail ?? oldest;
      if (victim) {
        victim.stop(now);
        this.voices.delete(victim.id);
      }
    }

    const noteScope = `note_${noteName}`;
    const { components, scopedProcessors } = this._componentsForNote(noteScope, keyScope, patch);

    const voice = new Voice(this.audioContext, patch?.store ?? this.store, {
      id: `v${this._voiceSeq++}`,
      instrument: patch?.name,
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
      bendSource: this.bendSource,
      onEnded: (v) => {
        this.voices.delete(v.id);
        if (owner) this._retireHandle(owner);
      },
    });

    voice.start(this.busIn, t);
    this.voices.set(voice.id, voice);
    return voice.id;
  }

  voiceOff(voiceId, { when = 0 } = {}) {
    const voice = this.voices.get(voiceId);
    if (!voice) return;
    voice.release(this._time(when));
    // The voice deletes itself from the map when it actually ends
  }

  allOff({ when = 0 } = {}) {
    const t = this._time(when);
    for (const handle of this.handles.values()) this.noteOff(handle, { when: t });
    for (const voice of this.voices.values()) {
      voice.release(t);
    }
  }

  /**
   * Info for the note display: currently sounding voices.
   */
  activeVoiceInfo() {
    const info = [];
    const now = this.audioContext.currentTime;
    for (const voice of this.voices.values()) {
      const sounding = voice.startTime <= now + 0.02 &&
        voice.startTime < voice.releaseAt && now < voice.releaseAt;
      if (sounding) {
        info.push({ frequency: voice.frequency, isSynthetic: voice.isSynthetic });
      }
    }
    return info.sort((a, b) => a.frequency - b.frequency);
  }

  /** Names of the chords currently held, e.g. ['d minor7'] */
  heldChordLabels() {
    const now = this.audioContext.currentTime;
    return [...this.handles.values()].filter(h => h.startTime <= now && now < h.releaseAt).map(h => h.label);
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
