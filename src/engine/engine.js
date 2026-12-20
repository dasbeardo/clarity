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
import { InstanceStore } from '../dsl/instance-store.js';
import { Voice, playGroupOf } from './voice.js';
import { onEngineChange } from './dsp/next.js';
import { createProcessor, createModulatorFor, createLimiter, processorSignature, roleOf } from './component-factory.js';
import { modulationRefs, amountOf, amountKey, controlValue } from './modulation.js';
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
const MONO_HANDOFF = 0.02;   // one note at a time: the last note's release, cut short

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
    // The wheel's position itself (-1..1), for `modulation bend`
    this.bendPosition = null;
    this._bend = 0;
    if (typeof audioContext.createConstantSource === 'function') {
      this.bendSource = audioContext.createConstantSource();
      this.bendSource.offset.value = 0;
      this.bendSource.start();
      this.bendPosition = audioContext.createConstantSource();
      this.bendPosition.offset.value = 0;
      this.bendPosition.start();
    }

    // Aftertouch (`modulation pressure`): the channel's pressure, 0..1,
    // feeds every note; a key's own (poly) pressure feeds its notes only
    this.pressureNode = null;
    this._pressure = 0;
    if (typeof audioContext.createConstantSource === 'function') {
      this.pressureNode = audioContext.createConstantSource();
      this.pressureNode.offset.value = 0;
      this.pressureNode.start();
    }

    this._rebuildBus();
  }

  /**
   * Aftertouch from a controller, 0..1: channel pressure (no note) moves
   * every note, poly pressure (a MIDI note number) the notes of that key
   */
  setPressure(amount, midiNote = null) {
    const value = Math.max(0, Math.min(1, Number(amount) || 0));
    const t = this.audioContext.currentTime;
    const glideTo = (param) => {
      param.cancelScheduledValues(t);
      param.setTargetAtTime(value, t, 0.01);
    };
    if (midiNote === null || midiNote === undefined) {
      this._pressure = value;
      if (this.pressureNode) glideTo(this.pressureNode.offset);
      return;
    }
    for (const handle of this.handles.values()) {
      if (handle.midi !== midiNote) continue;
      handle.pressure = value;
      if (handle.pressureNode) glideTo(handle.pressureNode.offset);
    }
  }

  /** A key's own aftertouch, made when a `pressure` modulation first needs it */
  _polyPressureNode(handle) {
    if (!handle.pressureNode && typeof this.audioContext.createConstantSource === 'function') {
      handle.pressureNode = this.audioContext.createConstantSource();
      handle.pressureNode.offset.value = handle.pressure || 0;
      handle.pressureNode.start();
    }
    return handle.pressureNode;
  }

  /** Master `velocity`: how the force of playing maps to velocity */
  _curveVelocity(velocity) {
    const v = Math.max(0, Math.min(1, (Number(velocity) || 0) / 127));
    switch (this._masterSetting('velocity')) {
      case 'soft': return 127 * Math.sqrt(v);
      case 'hard': return 127 * v * v;
      case 'full': return 127;
      default: return 127 * v;
    }
  }

  /**
   * Pitch bend from a controller: amount -1..1, scaled by master `bend`
   * (semitones). A short ramp keeps a fast strip from zippering.
   */
  setBend(amount) {
    const position = Math.max(-1, Math.min(1, Number(amount) || 0));
    this._bend = position;
    if (!this.bendSource) return;
    const semitones = this._num('master', 'bend', 2);
    const cents = position * semitones * 100;
    const t = this.audioContext.currentTime;
    this.bendSource.offset.cancelScheduledValues(t);
    this.bendSource.offset.setTargetAtTime(cents, t, 0.005);
    if (this.bendPosition) {
      this.bendPosition.offset.cancelScheduledValues(t);
      this.bendPosition.offset.setTargetAtTime(position, t, 0.005);
    }
  }

  /** What a modulator on the master chain can use: the wheel, no note */
  _masterEnv() {
    return {
      bendNode: this.bendPosition,
      bend: () => this._bend,
      pressureNodes: () => (this.pressureNode ? [this.pressureNode] : []),
      // An envelope on master waits for a note when none is held
      idle: (t) => !this._heldAt(t),
    };
  }

  /** Whether any note is held (started, not yet released) at time t */
  _heldAt(t, except = null) {
    for (const voice of this.voices.values()) {
      if (voice === except || voice._hardStopped) continue;
      if (voice.startTime <= t + 1e-9 && voice.releaseAt > t) return true;
    }
    return false;
  }

  /**
   * Envelopes on the master chain (a filter sweep, a swell on master
   * volume) follow the playing: they start again when a note begins after
   * silence, and release when the last held note does. Legato playing
   * (a new note while another is held) doesn't restart them.
   */
  _masterGate(on, t) {
    if (!this._chain) return;
    const each = (fn) => {
      for (const { processor } of this._chain.processors) fn(processor);
      for (const modulator of this._chain.modulators) fn(modulator);
    };
    if (on) each(m => m.retrigger?.(t));
    else each(m => m.release?.(t));
  }

  /** After a release booked at t: master lets go if nothing is held then */
  _masterReleased(t) {
    if (this._heldAt(t)) return;
    this._masterGate(false, t);
    // A note already booked to start later still restarts it
    let next = Infinity;
    for (const voice of this.voices.values()) {
      if (!voice._hardStopped && voice.startTime > t && voice.startTime < next) next = voice.startTime;
    }
    if (Number.isFinite(next)) this._masterGate(true, next);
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

  /** Modulations of master `volume` (a tremolo on the whole output) */
  _masterVolumeModulations() {
    const raw = this.store.getTriggerAttributeWithModulation('master', 'volume');
    return modulationRefs(this.store, raw).filter(ref => ref.componentType);
  }

  /** What the master chain is made of; a change means building it again */
  _chainSignature() {
    const refs = this._masterRefs();
    const parts = [];
    for (const name of [refs.compressor, refs.filter, refs.effect]) {
      const component = name && this.store.getComponent(name);
      if (component && roleOf(component.type) === ComponentRole.PROCESSOR) parts.push(processorSignature(component, this.store, this.audioContext));
    }
    if (this._masterSetting('limiter') === 'on') parts.push('limiter');
    for (const mod of this._masterVolumeModulations()) parts.push(`volume<${mod.value}*${amountKey(mod)}`);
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
      const processor = createProcessor(ctx, this.store, component, null, { when: t, env: this._masterEnv() });
      if (processor) append(name, processor);
    }
    if (this._masterSetting('limiter') === 'on') append(null, createLimiter(ctx));

    const mods = this._masterVolumeModulations();
    if (mods.length) {
      const tremolo = ctx.createGain();
      tremolo.gain.value = 1;
      for (const mod of mods) {
        const modulator = createModulatorFor(ctx, this.store, mod.value, null, this._masterEnv());
        if (!modulator) continue;
        modulator.connect(tremolo.gain, 'percentage', 1, t, () => amountOf(this.store, mod, null));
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
    for (const modulator of chain.modulators) modulator.dispose();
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
    for (const voice of this.voices.values()) voice.refresh(this.store);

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

  /**
   * A section's number as a note (or step) starts: the written value moved
   * by its modulations. `raw` is the stored { value, modulation }.
   */
  _noteNumber(sectionType, attr, raw, fallback, scopeKey, info) {
    const base = resolveNumeric(this.store, raw, scopeKey, fallback);
    const schema = TRIGGER_SCHEMAS[sectionType]?.attributes?.[attr];
    return controlValue(this.store, raw, schema, scopeKey, base, info);
  }

  _rawAttr(scope, attr) {
    return this.store.components.triggers[scope]?.attributes?.[attr];
  }

  /** The moment a note-time value is read: the key press and now */
  _info(handleInfo, at) {
    return handleInfo ? { ...handleInfo, at, bend: this._bend, pressure: this._pressure } : null;
  }

  _barSeconds(info = null) {
    const tempo = Math.max(20, this._noteNumber('master', 'tempo', this._rawAttr('master', 'tempo'), 100, null, info));
    return 240 / tempo;
  }

  /**
   * Settings for one play group. A named play (`play sparkle`) takes what
   * it sets and falls back to the main `play` section for the rest. A held
   * key or pad's `mode` overrides the main play only: oscillators given
   * their own play keep it.
   */
  _playSettings(keyScope, group = '', info = null) {
    const scope = group ? `play_${group}` : 'play';
    // The whole stored attribute (value and modulation) the play uses
    const stored = (attr) => {
      const own = this._rawAttr(scope, attr);
      const has = own && own.value !== undefined && own.value !== null;
      return has ? own : this._rawAttr('play', attr);
    };
    const raw = (attr) => resolveAttr(this.store, stored(attr), keyScope).value;
    const num = (attr, fallback) => this._noteNumber('play', attr, stored(attr), fallback, keyScope, info);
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

  /**
   * A named instrument (a loop track's sound) as a patch for voiceOn. The
   * parser replaces the store's maps on every edit; the patch keeps the
   * ones it was made from, so a phrase can finish on its instrument even
   * if one edit both reassigns the track and removes the definition.
   */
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

  _bassSettings(info = null) {
    const num = (attr, fallback) => this._noteNumber('bass', attr, this._rawAttr('bass', attr), fallback, null, info);
    return {
      mode: this.store.getTriggerAttribute('bass', 'mode') || 'off',
      octave: Math.round(num('octave', -1)),
      rhythm: Math.max(0, num('rhythm', 0)),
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
    // A named instrument owns its whole voice: its oscillators and
    // processors only. Both feed the master bus.
    if (patch) {
      const scoped = patch.store.getTriggerScopedComponents(patch.scopeKey);
      const components = {};
      const scopedProcessors = [];
      for (const [type, instances] of Object.entries(scoped)) {
        components[type] = { ...instances };
        for (const component of Object.values(instances)) {
          if (roleOf(component.type) === ComponentRole.PROCESSOR) scopedProcessors.push(component);
        }
      }
      return { components, scopedProcessors };
    }

    let components = this.store.getAllComponentsInScope('global');
    const merge = (extra) => {
      const result = { ...components };
      for (const [type, instances] of Object.entries(extra)) {
        result[type] = { ...result[type], ...instances };
      }
      return result;
    };

    // Trigger-scoped components only (no global merge — global processors
    // are patched via master references, not per voice). `note c` (every
    // C) comes first, then `note c4`, which wins where both name one
    const classScope = noteScope.replace(/-?\d+$/, '');
    const classComponents = classScope !== noteScope ? this.store.getTriggerScopedComponents(classScope) : {};
    components = merge(classComponents);
    const noteComponents = this.store.getTriggerScopedComponents(noteScope);
    components = merge(noteComponents);
    let keyComponents = {};
    if (keyScope) {
      keyComponents = this.store.getTriggerScopedComponents(keyScope);
      components = merge(keyComponents);
    }

    const scopedProcessors = [];
    for (const scoped of [classComponents, noteComponents, keyComponents]) {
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
  noteOn(midiNote, { velocity = 127, keyScope = null, instrument = null, when = 0 } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);
    const noteName = midiToNoteName(midiNote);
    // The keyboard can play a loop track's instrument
    const patch = this.instrumentFor(instrument);
    const { notes, label } = this.chordNotes(midiNote, keyScope);
    velocity = this._curveVelocity(velocity);

    // What note-time modulation reads: the key press, how hard, which key
    const handleInfo = { origin: t, velocity, midi: midiNote, seed: Math.random() };

    const handle = {
      id: `h${this._handleSeq++}`,
      midi: midiNote,
      root: noteName,
      label,
      notes,
      keyScope,
      patch,
      velocity,
      info: handleInfo,
      voices: [],
      events: [],
      stopped: false,
      pressure: 0,
      pressureNode: null,
      off: (opts = {}) => this.noteOff(handle, opts),
    };

    if (this._masterSetting('voices') === 'mono') {
      handle.mono = true;
      this._monoOn(handle, t);
    } else {
      this._soundHandle(handle, t, this._glideFrom(midiNote, t, handleInfo));
    }
    this._lastPlayed = midiNote;
    this.handles.set(handle.id, handle);
    return handle;
  }

  /** Master `glide`, in seconds, as a note starts */
  _glideTime(info) {
    const raw = this._rawAttr('master', 'glide');
    return Math.max(0, this._noteNumber('master', 'glide', raw, 0, null, info)) / 1000;
  }

  /**
   * With `glide` set, a new note slides in from the last one played:
   * { from: frequency ratio, time } for its voices, or null
   */
  _glideFrom(midiNote, t, handleInfo) {
    if (this._lastPlayed === undefined || this._lastPlayed === midiNote) return null;
    const time = this._glideTime(this._info(handleInfo, t));
    if (!(time > 0)) return null;
    return { from: Math.pow(2, (this._lastPlayed - midiNote) / 12), time };
  }

  /** Start a handle's voices: its chord, in each play group, and the bass */
  _soundHandle(handle, t, glide = null) {
    const { midi: midiNote, root: noteName, notes, keyScope, patch, velocity, info: handleInfo } = handle;
    const rootPc = ((midiNote % 12) + 12) % 12;
    handle.stopped = false;

    // All chord voices use the played note's scope (note_c4 overrides apply).
    // `chordSize` is how many tones sound together, for master `balance`.
    const sound = (m, at, part = 'chord', playGroup = '', chordSize = 1) => {
      const frequency = midiToFrequency(m);
      const voiceId = this.voiceOn(noteName, frequency, {
        velocity, keyScope, patch, when: at, part, playGroup, chordSize,
        isSynthetic: ((m % 12) + 12) % 12 !== rootPc,
        origin: t, seed: handleInfo.seed,
        glide: glide && at <= t + 1e-9 ? glide : null,
        handle,
      });
      handle.voices.push({ voiceId, frequency, m, part, isRoot: m === midiNote, repeating: handle.repeating });
      return voiceId;
    };

    // Each play group plays the same chord its own way: one oscillator can
    // hold it while another arpeggiates it
    for (const group of this._playGroups(noteName, keyScope, patch)) {
      this._playChord(handle, notes, t, (at) => this._playSettings(keyScope, group, this._info(handleInfo, at)),
        (m, at, size) => sound(m, at, 'chord', group, size), handleInfo);
    }

    this._startBass(handle, midiNote, t, (m, at, part, size) => sound(m, at, part, '', size), handleInfo);
  }

  // --------------------------------------------------------------------
  // One note at a time (master `voices mono`)
  // --------------------------------------------------------------------
  // The newest key sounds. Played legato (a key down while another is
  // held), the sounding voices move to the new note without starting
  // again, gliding there over master `glide`; let go, and the line returns
  // to the key still held. An arpeggio, a bass rhythm or a note section
  // with its own components starts the note fresh instead.

  _monoOn(handle, t) {
    const stack = (this._monoStack || []).filter(h => this.handles.has(h.id));
    const current = this._monoSounding && this.handles.has(this._monoSounding.id) ? this._monoSounding : null;
    this._monoStack = [...stack, handle];
    this._monoMove(current, handle, t);
  }

  _monoOff(handle, t) {
    this._monoStack = (this._monoStack || []).filter(h => h !== handle && this.handles.has(h.id));
    if (this._monoSounding !== handle) {
      // Not sounding: its voices already moved on
      this._silence(handle, t);
      return;
    }
    const back = this._monoStack.at(-1);
    if (back) {
      this._monoMove(handle, back, t);
    } else {
      this._silence(handle, t);
      this._monoSounding = null;
    }
  }

  /** Hand the line from one key to another: legato if it can, else afresh */
  _monoMove(from, to, t) {
    this._monoSounding = to;
    if (from && this._legato(from, to, t)) return;
    if (from) this._silence(from, t, MONO_HANDOFF);
    to.voices = [];
    to.events = [];
    const glide = from ? this._monoGlide(from, to, t) : this._glideFrom(to.midi, t, to.info);
    this._soundHandle(to, t, glide);
  }

  _monoGlide(from, to, t) {
    const time = this._glideTime(this._info(to.info, t));
    if (!(time > 0) || from.midi === to.midi) return null;
    return { from: Math.pow(2, (from.midi - to.midi) / 12), time };
  }

  /** Whether a note section gives this note components of its own */
  _hasNoteComponents(noteName) {
    const has = (scope) => Object.keys(this.store.getTriggerScopedComponents(scope)).length > 0;
    return has(`note_${noteName}`) || has(`note_${noteName.replace(/-?\d+$/, '')}`);
  }

  /** Move `from`'s voices to `to`'s notes without restarting them */
  _legato(from, to, t) {
    if (from.events.length || from.keyScope !== to.keyScope || from.patch?.name !== to.patch?.name) return false;
    if (from.notes.length !== to.notes.length) return false;
    if (this._hasNoteComponents(from.root) || this._hasNoteComponents(to.root)) return false;
    const info = this._info(to.info, t);
    for (const group of this._playGroups(to.root, to.keyScope, to.patch)) {
      if (this._playSettings(to.keyScope, group, info).mode === 'arp') return false;
    }
    const bass = this._bassSettings(info);
    if (bass.mode !== 'off' && bass.rhythm > 0) return false;
    const moves = [];
    for (const entry of from.voices) {
      const voice = this.voices.get(entry.voiceId);
      if (!voice || voice.released || voice.startTime > t) return false;
      const k = from.notes.indexOf(entry.m);
      const m = entry.part === 'bass' ? entry.m + (to.midi - from.midi) : to.notes[k];
      if (m === undefined || (entry.part !== 'bass' && k < 0)) return false;
      moves.push({ voice, entry, m });
    }
    if (!moves.length) return false;
    const time = this._glideTime(info);
    for (const { voice, entry, m } of moves) {
      const frequency = midiToFrequency(m);
      voice.glideTo(frequency, t, time);
      voice.noteName = to.root;
      to.voices.push({ ...entry, frequency, m, isRoot: m === to.midi });
    }
    from.voices = [];
    from.stopped = true;
    to.stopped = false;
    // Its aftertouch moves with it
    to.pressureNode = from.pressureNode;
    from.pressureNode = null;
    return true;
  }

  /**
   * `playAt(at)` gives the play settings at a moment: an arpeggio reads
   * its rate, gate and octaves again at every step, so a modulation on
   * them (an lfo, velocity...) moves the pattern while it plays
   */
  _playChord(handle, notes, t, playAt, sound, handleInfo = null) {
    const play = playAt(t);
    if (play.mode === 'arp' && this.transport && notes.length > 0) {
      const stepAt = (at, now = playAt(at)) =>
        Math.max(MIN_STEP, now.rate * this._barSeconds(this._info(handleInfo, at)));
      this._repeat(handle, t, stepAt, (i, at) => {
        const now = playAt(at);
        const sequence = orderNotes(notes, now.direction, now.octaves);
        const step = stepAt(at, now);
        const m = now.direction === 'random'
          ? sequence[Math.floor(Math.random() * sequence.length)]
          : sequence[i % sequence.length];
        const id = sound(m, at, 1);
        this.voiceOff(id, { when: at + step * now.gate, maxRelease: this._tailLimit(step) });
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

  _startBass(handle, midiNote, t, sound, handleInfo = null) {
    const bass = this._bassSettings(this._info(handleInfo, t));
    if (bass.mode === 'off') return;
    const root = midiNote + 12 * bass.octave;
    const pattern = bass.mode === 'fifth' ? [root, root + 7] : [root];

    if (bass.rhythm <= 0 || !this.transport) {
      pattern.forEach(m => sound(m, t, 'bass', pattern.length));
      return;
    }
    // The rhythm is read again at every step (it may be modulated)
    const stepAt = (at) => {
      const rhythm = this._bassSettings(this._info(handleInfo, at)).rhythm || bass.rhythm;
      return Math.max(MIN_STEP, rhythm * this._barSeconds(this._info(handleInfo, at)));
    };
    this._repeat(handle, t, stepAt, (i, at) => {
      const step = stepAt(at);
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
  _repeat(handle, t, stepOf, fn) {
    const tick = (i, at) => {
      if (handle.stopped) return;
      const now = this.audioContext.currentTime;
      const step = typeof stepOf === 'function' ? stepOf(at) : stepOf;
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
    this.handles.delete(handle.id);
    if (handle.mono) this._monoOff(handle, t);
    else this._silence(handle, t);
  }

  /** Release a handle's voices; `maxRelease` cuts their tails short */
  _silence(handle, t, maxRelease = Infinity) {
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
      // Handing a mono line on: a step already booked to end later ends now
      if (voice && voice.released && Number.isFinite(maxRelease) && voice.releaseAt > t) {
        voice.stop(t);
        continue;
      }
      // A strummed tone that hasn't started yet still releases after it starts
      const at = voice && voice.startTime > t ? voice.startTime + 0.005 : t;
      this.voiceOff(voiceId, { when: at, maxRelease });
    }
    // A key's own aftertouch stops once its notes have died away
    if (handle.pressureNode) {
      let end = t;
      for (const { voiceId } of handle.voices) end = Math.max(end, this.voices.get(voiceId)?.endTime ?? t);
      try { handle.pressureNode.stop(end + 0.1); } catch (e) { /* fine */ }
      handle.pressureNode = null;
    }
  }

  /**
   * Start a single voice (chord-agnostic). Returns its id.
   */
  voiceOn(noteName, frequency, {
    velocity = 127, keyScope = null, when = 0, isSynthetic = false, part = 'chord', playGroup = '', chordSize = 1,
    origin = null, seed = 0, patch = null, glide = null, handle = null,
  } = {}) {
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
      chordSize,
      bendSource: this.bendSource,
      glide,
      // What its modulations can read: how hard, which note, the wheel,
      // aftertouch (the channel's, plus its key's own when played live)
      env: {
        velocity,
        midi: 69 + 12 * Math.log2(frequency / 440),
        bendNode: this.bendPosition,
        bend: () => this._bend,
        pressureNodes: () => [this.pressureNode, handle && this._polyPressureNode(handle)].filter(Boolean),
        pressure: () => this._pressure + (handle?.pressure || 0),
        origin: origin ?? t,
        seed,
      },
      onEnded: (v) => this.voices.delete(v.id),
    });

    if (!this._heldAt(t)) this._masterGate(true, t);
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
    const t = this._time(when);
    const first = !voice.released;
    voice.release(t, { maxRelease });
    if (first) this._masterReleased(t);
    // The voice deletes itself from the map when it actually ends
  }

  allOff({ when = 0 } = {}) {
    const t = this._time(when);
    for (const handle of this.handles.values()) this._silence(handle, t);
    for (const voice of this.voices.values()) {
      voice.release(t);
    }
    this._masterReleased(t);
    this.handles.clear();
    this._monoStack = [];
    this._monoSounding = null;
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
    // (one note at a time: only the key that sounds)
    return [...this.handles.values()].filter(h => !h.mono || h === this._monoSounding).map(h => h.label);
  }
}

// Global instance (window.audioEngine is the visualizer bridge)
let audioEngine = null;

let stopFollowingEngine = null;

function initializeAudioEngine(audioContext, store) {
  audioEngine = new AudioEngine(audioContext, store);
  // Choosing an engine, or the new one finishing loading, rebuilds the
  // master chain; notes started from then on use it
  stopFollowingEngine?.();
  const engine = audioEngine;
  stopFollowingEngine = onEngineChange(() => engine.applySnapshot());
  window.audioEngine = audioEngine;
  return audioEngine;
}

export { audioEngine, initializeAudioEngine };
