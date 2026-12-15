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
import { Voice } from './voice.js';
import { createProcessor, roleOf } from './component-factory.js';
import { resolveNumeric } from './resolve.js';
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
    this.busIn = this.audioContext.createGain();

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
      // Values-only: refresh every bound processor param live. paramScale
      // converts text units to param units (e.g. delay ms -> seconds)
      for (const { name, processor } of this._busProcessors) {
        const component = this.store.getComponent(name);
        if (!component) continue;
        for (const [attrName, param] of Object.entries(processor.params)) {
          const scale = processor.paramScale?.[attrName] ?? 1;
          const raw = resolveNumeric(this.store, component.attributes[attrName], null, param.value / scale);
          const target = raw * scale;
          if (Math.abs(target - param.value) > 1e-6) {
            smoothSet(this.audioContext, param, target);
          }
        }
      }
    }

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

  _playSettings(keyScope) {
    const get = (attr) => this.store.getTriggerAttribute('play', attr);
    return {
      mode: (keyScope && this.store.getTriggerAttribute(keyScope, 'mode')) || get('mode') || 'chord',
      strum: Math.max(0, this._num('play', 'strum', 30, keyScope)) / 1000,
      direction: get('direction') || 'up',
      rate: Math.max(1 / 64, this._num('play', 'rate', 0.125, keyScope)),
      octaves: Math.max(1, Math.min(4, Math.round(this._num('play', 'octaves', 1)))),
      gate: Math.max(0.05, Math.min(1, this._num('play', 'gate', 80, keyScope) / 100)),
    };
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

    // All chord voices use the played note's scope (note_c4 overrides apply)
    const sound = (m, at, part = 'chord') => {
      const frequency = midiToFrequency(m);
      const voiceId = this.voiceOn(noteName, frequency, {
        velocity, keyScope, when: at, part,
        isSynthetic: ((m % 12) + 12) % 12 !== rootPc,
      });
      handle.voices.push({ voiceId, frequency, isRoot: m === midiNote });
      return voiceId;
    };

    const play = this._playSettings(keyScope);
    const canSchedule = !!this.transport;

    if (play.mode === 'arp' && canSchedule && notes.length > 0) {
      const sequence = orderNotes(notes, play.direction, play.octaves);
      const step = play.rate * this._barSeconds();
      this._repeat(handle, t, step, (i, at) => {
        const m = play.direction === 'random'
          ? sequence[Math.floor(Math.random() * sequence.length)]
          : sequence[i % sequence.length];
        const id = sound(m, at);
        this.voiceOff(id, { when: at + step * play.gate });
      });
    } else if (play.mode === 'strum' && notes.length > 1) {
      const ordered = play.direction === 'random'
        ? [...notes].sort(() => Math.random() - 0.5)
        : orderNotes(notes, play.direction === 'down' ? 'down' : 'up', 1);
      ordered.forEach((m, i) => sound(m, t + i * play.strum));
    } else {
      notes.forEach(m => sound(m, t));
    }

    this._startBass(handle, midiNote, t, sound);

    this.handles.set(handle.id, handle);
    return handle;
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
      this.voiceOff(id, { when: at + step * 0.9 });
    });
  }

  /** Run fn(i, at) now and every `step` seconds until the handle stops */
  _repeat(handle, t, step, fn) {
    const tick = (i, at) => {
      if (handle.stopped) return;
      fn(i, at);
      // Keep the handle's voice list short: finished arp notes drop off
      if (handle.voices.length > 16) handle.voices.splice(0, handle.voices.length - 16);
      const event = this.transport.schedule(at + step, (next) => {
        const k = handle.events.indexOf(event);
        if (k >= 0) handle.events.splice(k, 1);
        tick(i + 1, next);
      });
      handle.events.push(event);
    };
    tick(0, t);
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
    for (const { voiceId } of handle.voices) {
      const voice = this.voices.get(voiceId);
      // A strummed tone that hasn't started yet still releases after it starts
      const at = voice && voice.startTime > t ? voice.startTime + 0.005 : t;
      this.voiceOff(voiceId, { when: at });
    }
  }

  /**
   * Start a single voice (chord-agnostic). Returns its id.
   */
  voiceOn(noteName, frequency, { velocity = 127, keyScope = null, when = 0, isSynthetic = false, part = 'chord' } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);

    // Polyphony cap: steal the oldest voice
    if (this.voices.size >= this.maxVoices) {
      let oldest = null;
      for (const voice of this.voices.values()) {
        if (!oldest || voice.startTime < oldest.startTime) oldest = voice;
      }
      if (oldest) {
        oldest.stop(this.audioContext.currentTime);
        this.voices.delete(oldest.id);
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
      bendSource: this.bendSource,
      onEnded: (v) => this.voices.delete(v.id),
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
