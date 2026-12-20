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
 *   voices -> busIn -> [compressor?] -> [filter?] -> [effect?] -> [tremolo?]
 *          -> [limiter?] -> chainOut -> masterGain -> destination
 * busIn and masterGain persist across edits (voices connect to busIn; the
 * visualizer taps masterGain). When the chain's structure changes (a
 * processor added, removed, retyped or rewired), a new chain is built
 * beside the old one and they crossfade; the old one is then torn down.
 */
import { CHORD_DEFINITIONS } from '../dsl/chords.js';
import { createAudioRecovery } from './audio-recovery.js';
import { InstanceStore } from '../dsl/instance-store.js';
import { Voice, playGroupOf } from './voice.js';
import { onEngineChange } from './dsp/next.js';
import { createProcessor, createModulatorFor, createLimiter, processorSignature, roleOf } from './component-factory.js';
import { modulationRefs, amountOf, amountKey, controlValue } from './modulation.js';
import { resolveAttr, resolveNumeric } from './resolve.js';
import { smoothSet } from './param.js';
import { cancelAndHold } from './envelopes.js';
import { ComponentRole, TRIGGER_SCHEMAS } from '../dsl/schemas.js';
import { resolveChord, voiceChord, orderNotes, noteNameToMidi, combineChords, walkStep } from './voicing.js';

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

const CHAIN_FADE = 0.03;     // crossfade between old and new master chains
const CHAIN_PREROLL = 0.012; // new chain runs silently this long before fading in
const MIN_STEP = 0.03;       // arp / bass rhythm floor, seconds per step
const TAIL_PRESSURE = 0.75;  // share of the voice cap where arp tails shorten
const MONO_HANDOFF = 0.02;   // one note at a time: the last note's release, cut short
const LATE_START = 0.04;     // a synced part pressed this soon after a step plays at once
const WALK_STEP = 0.25;      // a walking bass with no rhythm walks in quarter notes
const MIN_STRUM_TONE = 0.03; // a tapped strum's tones sound at least this long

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
    // Offline renders own their suspend checkpoints.
    if (!audioContext.startRendering) {
      this.recovery = createAudioRecovery(audioContext, {
        onBlocked: () => this.onAudioBlocked?.(true),
        onReady: () => this.onAudioBlocked?.(false),
      });
    }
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

    // Only an emergency stop retires the input with its entire signal path.
    this.busIn = audioContext.createGain();
    this._chain = null; // { out, processors: [{ name, processor }], modulators, signature }

    this.voices = new Map();   // voiceId -> Voice
    this.handles = new Map();  // handleId -> NoteHandle
    // A tap released before the first synced attack can outlive its key.
    // Keep that one event reachable by panic and per-input All Sound Off.
    this._pendingTaps = new Set();
    this._voiceSeq = 0;
    this._handleSeq = 0;
    this.transport = null;
    // The shared beat: arpeggio and bass steps sit on a grid of the tempo
    // counted from here (a loop that starts moves it to its own downbeat)
    this.beatOrigin = 0;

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
    const chain = { input: this.busIn, processors: [], modulators: [], signature: this._chainSignature() };

    // busIn -> [compressor] -> [filter] -> [effect] -> [tremolo] -> [limiter] -> out
    let tail = this.busIn;
    const append = (name, processor) => {
      chain.first ??= processor.input;
      tail.connect(processor.input);
      tail = processor.output;
      chain.processors.push({ name, processor });
    };
    // A master tail can outlast the last stereo voice. Keep its width
    // unless a downstream panner needs the distinction between mono and stereo.
    const stereo = !refs.effect || this.store.getComponent(refs.effect)?.type !== 'pan';
    for (const name of [refs.compressor, refs.filter, refs.effect]) {
      if (!name) continue;
      const component = this.store.getComponent(name);
      if (!component || roleOf(component.type) !== ComponentRole.PROCESSOR) continue;
      const processor = createProcessor(ctx, this.store, component, null, { when: t, env: this._masterEnv(), stereo });
      if (processor) append(name, processor);
    }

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
      chain.first ??= tremolo;
      tail.connect(tremolo);
      tail = tremolo;
      chain.tremolo = tremolo;
    }

    if (this._masterSetting('limiter') === 'on') append(null, createLimiter(ctx));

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
    const first = chain.first || chain.out;
    try { chain.input.disconnect(first); } catch (e) { /* fine */ }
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

  // Held chord keys > note-specific chord ('c4', then 'c') > master chord.
  // `chordScopes`: every held chord key and pad, in the order pressed;
  // two or more combine into one chord. Without it, `keyScope` alone.
  _chordSpec(noteName, keyScope, chordScopes = null) {
    const get = (scope) => this.store.getTriggerAttribute(scope, 'chord');
    const set = (chord) => chord && chord !== 'none';
    const held = (chordScopes ?? (keyScope ? [keyScope] : [])).map(get).filter(set);
    if (held.length > 1) {
      const lists = held.map(spec => resolveChord(spec, this.chordTable)).filter(Boolean).map(c => c.intervals);
      const combined = combineChords(lists).join(' ');
      const named = Object.keys(this.chordTable)
        .find(name => [...this.chordTable[name]].sort((a, b) => a - b).join(' ') === combined);
      return named || combined;
    }
    return held[0]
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
      sync: raw('sync') !== 'off',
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
    if (patch && store.getInstrumentVoice(scope)) groups.add('');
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
      sync: this.store.getTriggerAttribute('bass', 'sync') !== 'off',
    };
  }

  /**
   * The notes a key press will sound, after chord lookup and voicing.
   * Pure with respect to audio; updates the voice-leading memory.
   */
  chordNotes(midiNote, keyScope = null, chordScopes = null) {
    const noteName = midiToNoteName(midiNote);
    const spec = this._chordSpec(noteName, keyScope, chordScopes);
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
    this.recovery?.resume();
  }

  /**
   * Start a note: chord lookup, voicing, play mode (chord / strum / arp)
   * and the bass part. Returns a NoteHandle that owns every voice and
   * every scheduled event, so off() always silences everything.
   *
   * `chordScopes` are the held chord keys and pads, in the order pressed:
   * two or more make one chord (minor + dominant7 is minor7).
   *
   * `from` is the handle this note replaces when a chord key changes the
   * chord under a held note: tones both chords share, and a held bass,
   * keep sounding rather than starting again, and an arpeggio or bass line
   * carries on from its place instead of restarting.
   * @param {number} midiNote - MIDI note number of the root
   */
  noteOn(midiNote, { velocity = 127, keyScope = null, chordScopes = null, instrument = null, source = null, when = 0, from = null } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);
    const noteName = midiToNoteName(midiNote);
    // The keyboard can play a written name or a temporary patch from the picker.
    const patch = typeof instrument === 'string' ? this.instrumentFor(instrument) : instrument;
    const { notes, label } = this.chordNotes(midiNote, keyScope, chordScopes);
    if (from && !this.handles.has(from.id)) from = null;
    // A re-voiced note keeps its press: velocity, seed and when it began
    velocity = from ? from.velocity : this._curveVelocity(velocity);

    // What note-time modulation reads: the key press, how hard, which key
    const handleInfo = from?.info ?? { origin: t, velocity, midi: midiNote, seed: Math.random() };

    const handle = {
      id: `h${this._handleSeq++}`,
      midi: midiNote,
      root: noteName,
      label,
      notes,
      keyScope,
      patch,
      source: from ? from.source : source,
      velocity,
      info: handleInfo,
      voices: [],
      events: [],
      repeaters: {},
      start: t,
      stopped: false,
      pressure: from?.pressure ?? 0,
      pressureNode: null,
      off: (opts = {}) => this.noteOff(handle, opts),
    };

    if (this._masterSetting('voices') === 'mono') {
      handle.mono = true;
      if (from) this._monoReplace(from, handle, t);
      else this._monoOn(handle, t);
    } else if (from) {
      // Both the old tones and the new ones should share this key's pressure.
      handle.pressureNode = from.pressureNode;
      from.pressureNode = null;
      this._soundHandle(handle, t, null, from);
      // What was adopted now belongs to the new handle; the rest stops
      const kept = new Set(handle.voices.map(v => v.voiceId));
      from.voices = from.voices.filter(v => !kept.has(v.voiceId));
      this.handles.delete(from.id);
      this._silence(from, t, Infinity, { cut: true });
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
  _soundHandle(handle, t, glide = null, from = null) {
    const { midi: midiNote, root: noteName, notes, keyScope, patch, source, velocity, info: handleInfo } = handle;
    const rootPc = ((midiNote % 12) + 12) % 12;
    handle.stopped = false;
    handle.cut = false;

    // Held tones of the old chord that the new one sounds too
    const adoptable = from ? this._adoptable(from, keyScope) : new Map();

    // All chord voices use the played note's scope (note_c4 overrides apply).
    // `chordSize` is how many tones sound together, for master `balance`.
    const sound = (m, at, part = 'chord', playGroup = '', chordSize = 1) => {
      const key = `${part}|${playGroup}|${m}`;
      if (!handle.repeating && adoptable.has(key)) {
        const entry = adoptable.get(key);
        adoptable.delete(key);
        handle.voices.push(entry);
        return entry.voiceId;
      }
      const frequency = midiToFrequency(m);
      const voiceId = this.voiceOn(noteName, frequency, {
        velocity, keyScope, patch, source, when: at, part, playGroup, chordSize,
        isSynthetic: ((m % 12) + 12) % 12 !== rootPc,
        origin: from ? handleInfo.origin : t, seed: handleInfo.seed,
        glide: glide && at <= t + 1e-9 ? glide : null,
        handle,
      });
      handle.voices.push({
        voiceId, frequency, m, part, key, isRoot: m === midiNote,
        repeating: handle.repeating, first: handle.firstStep,
      });
      return voiceId;
    };

    // Each play group plays the same chord its own way: one oscillator can
    // hold it while another arpeggiates it
    for (const group of this._playGroups(noteName, keyScope, patch)) {
      this._playChord(handle, notes, t, (at) => this._playSettings(keyScope, group, this._info(handleInfo, at)),
        (m, at, size) => sound(m, at, 'chord', group, size), handleInfo, { group, from });
    }

    this._startBass(handle, midiNote, t, (m, at, part, size) => sound(m, at, part, '', size), handleInfo,
      { notes, from });
  }

  /**
   * The held, single tones of a handle that a new chord can take over,
   * keyed part|group|note. Only when the key scope sounds the same: a
   * chord key with its own pitch, level or oscillators starts afresh.
   */
  _adoptable(from, keyScope) {
    const adoptable = new Map();
    const sig = (scope) => {
      const get = (attr) => JSON.stringify((scope && this.store.getTriggerAttribute(scope, attr)) ?? null);
      if (!scope) return `${get('pitch')}|${get('volume')}`;
      const own = Object.values(this.store.getTriggerScopedComponents(scope) || {})
        .some(instances => Object.keys(instances).length > 0);
      return own ? `own:${scope}` : `${get('pitch')}|${get('volume')}`;
    };
    if (sig(from.keyScope) !== sig(keyScope)) return adoptable;
    for (const entry of from.voices) {
      if (entry.repeating || !entry.key) continue;
      const voice = this.voices.get(entry.voiceId);
      if (!voice || voice.released) continue;
      if (!adoptable.has(entry.key)) adoptable.set(entry.key, entry);
    }
    return adoptable;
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

  /** A chord change under a held mono note: the new handle takes its place */
  _monoReplace(from, handle, t) {
    this._monoStack = (this._monoStack || []).map(h => (h === from ? handle : h));
    this.handles.delete(from.id);
    if (this._monoSounding === from) this._monoMove(from, handle, t);
    else this._silence(from, t, Infinity, { cut: true });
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
    if (bass.mode !== 'off' && (bass.rhythm > 0 || bass.mode === 'walk')) return false;
    const moves = [];
    for (const entry of from.voices) {
      const voice = this.voices.get(entry.voiceId);
      if (!voice || voice.released || voice.startTime > t) return false;
      const k = from.notes.indexOf(entry.m);
      const m = entry.part === 'bass' ? entry.m + (to.midi - from.midi) : to.notes[k];
      if (m === undefined || (entry.part !== 'bass' && k < 0)) return false;
      if (!voice.canGlideTo(m)) return false;
      moves.push({ voice, entry, m });
    }
    if (!moves.length) return false;
    const time = this._glideTime(info);
    for (const { voice, entry, m } of moves) {
      const frequency = midiToFrequency(m);
      voice.glideTo(frequency, t, time);
      voice.noteName = to.root;
      voice.source = to.source;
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
   * When a repeating part's first step falls. Synced (the default), steps
   * sit on one grid of the tempo shared by every arpeggio, bass line and
   * loop, so the part starts on the next step; a press just after a step
   * (within LATE_START) plays at once. Free (`sync off`), it starts now.
   */
  _firstStep(t, step, sync) {
    if (!sync) return t;
    const origin = this.beatOrigin;
    const k = Math.ceil((t - origin) / step - 1e-9);
    const next = origin + k * step;
    const late = Math.min(LATE_START, step / 4);
    return next - t > step - late ? t : next;
  }

  /** The step after `at`: on the shared grid when synced */
  _nextStep(at, step, sync) {
    if (!sync) return at + step;
    const origin = this.beatOrigin;
    const next = origin + Math.round((at + step - origin) / step) * step;
    return next > at + step / 2 ? next : next + step;
  }

  /**
   * `playAt(at)` gives the play settings at a moment: an arpeggio reads
   * its rate, gate and octaves again at every step, so a modulation on
   * them (an lfo, velocity...) moves the pattern while it plays
   */
  _playChord(handle, notes, t, playAt, sound, handleInfo = null, { group = '', from = null } = {}) {
    const play = playAt(t);
    if (play.mode === 'arp' && this.transport && notes.length > 0) {
      const stepAt = (at, now = playAt(at)) =>
        Math.max(MIN_STEP, now.rate * this._barSeconds(this._info(handleInfo, at)));
      this._repeat(handle, `arp:${group}`, t, stepAt, play.sync, (i, at) => {
        const now = playAt(at);
        const sequence = orderNotes(notes, now.direction, now.octaves);
        const step = stepAt(at, now);
        const m = now.direction === 'random'
          ? sequence[Math.floor(Math.random() * sequence.length)]
          : sequence[i % sequence.length];
        const id = sound(m, at, 1);
        this.voiceOff(id, { when: at + step * now.gate, maxRelease: this._tailLimit(step) });
      }, from);
    } else if (play.mode === 'strum' && notes.length > 1) {
      const ordered = play.direction === 'random'
        ? [...notes].sort(() => Math.random() - 0.5)
        : orderNotes(notes, play.direction === 'down' ? 'down' : 'up', 1);
      ordered.forEach((m, i) => sound(m, t + i * play.strum, notes.length));
    } else {
      notes.forEach(m => sound(m, t, notes.length));
    }
  }

  _startBass(handle, midiNote, t, sound, handleInfo = null, { notes = [midiNote], from = null } = {}) {
    const bass = this._bassSettings(this._info(handleInfo, t));
    if (bass.mode === 'off') return;
    const root = midiNote + 12 * bass.octave;
    const intervals = notes.map(n => n - midiNote);
    const walk = bass.mode === 'walk';
    const pattern = bass.mode === 'fifth' ? [root, root + 7] : [root];

    if ((bass.rhythm <= 0 && !walk) || !this.transport) {
      pattern.forEach(m => sound(m, t, 'bass', pattern.length));
      return;
    }
    // The rhythm is read again at every step (it may be modulated). A walk
    // with no rhythm set walks in quarter notes
    const stepAt = (at) => {
      const rhythm = this._bassSettings(this._info(handleInfo, at)).rhythm || bass.rhythm || WALK_STEP;
      return Math.max(MIN_STEP, rhythm * this._barSeconds(this._info(handleInfo, at)));
    };
    this._repeat(handle, 'bass', t, stepAt, bass.sync, (i, at) => {
      const step = stepAt(at);
      const m = walk ? root + walkStep(intervals, i) : pattern[i % pattern.length];
      const id = sound(m, at, 'bass', 1);
      this.voiceOff(id, { when: at + step * 0.9, maxRelease: this._tailLimit(step) });
    }, from);
  }

  /**
   * How long a repeating note may ring after its gate: unlimited, until the
   * voices run short; then about one step, so tails don't crowd out held notes
   */
  _tailLimit(step) {
    return this.voices.size >= this.maxVoices * TAIL_PRESSURE ? Math.max(MIN_STEP, step) : Infinity;
  }

  /**
   * Run fn(i, at) at the first step and every step after until the handle
   * stops. Steps already in the past (a background tab slowed the timers)
   * are skipped rather than played in a burst; the pattern keeps its phase.
   * `name` keeps the part's place on the handle, so a handle that replaces
   * it (`from`, a chord change) carries on at the same step.
   */
  _repeat(handle, name, t, stepOf, sync, fn, from = null) {
    const stepAtTime = (at) => (typeof stepOf === 'function' ? stepOf(at) : stepOf);
    const state = { next: null, last: null };
    handle.repeaters[name] = state;

    const tick = (i, at, first = false) => {
      // A tap shorter than the wait for the first synced step still plays it
      if (handle.stopped && !(first && !handle.cut)) return;
      const now = this.audioContext.currentTime;
      const step = stepAtTime(at);
      if (at < now - 0.005) {
        const behind = Math.ceil((now - at) / step);
        i += behind;
        at += behind * step;
      }
      handle.repeating = true;
      handle.firstStep = first;
      try { fn(i, at); } finally {
        handle.repeating = false;
        handle.firstStep = false;
      }
      state.last = { i, at };
      // Keep the handle's voice list short: only finished (released) notes
      // drop off, never a held one
      this._trimHandle(handle);
      if (handle.stopped) return;
      const nextAt = this._nextStep(at, step, sync);
      state.next = { i: i + 1, at: nextAt };
      later(i + 1, nextAt);
    };
    const later = (i, at, first = false) => {
      const event = this.transport.schedule(at, (when) => {
        const k = handle.events.indexOf(event);
        if (k >= 0) handle.events.splice(k, 1);
        tick(i, when, first);
        if (handle.stopped && !handle.events.length) {
          this._pendingTaps.delete(handle);
          this._stopPressure(handle, when);
        }
      });
      event.first = first;
      handle.events.push(event);
    };

    // Carry on from the handle this one replaces: the step it had
    // scheduled ahead (cancelled with it) or the one after
    const prior = from?.repeaters?.[name];
    const now = this.audioContext.currentTime;
    if (prior && (prior.last || prior.next)) {
      const resume = prior.last && prior.last.at > Math.max(t, now) + 1e-6 ? prior.last : prior.next;
      if (resume) {
        if (resume.at <= t + 1e-6) tick(resume.i, Math.max(resume.at, t));
        else later(resume.i, resume.at);
        return;
      }
    }
    const start = this._firstStep(t, stepAtTime(t), sync);
    if (start <= t) tick(0, t, true);
    else {
      state.next = { i: 0, at: start };
      later(0, start, true);
    }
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
    // A future key-up must leave earlier arp and bass steps in the queue.
    // Keep its event on the handle so an immediate stop still wins.
    const finish = () => {
      this.handles.delete(handle.id);
      if (handle.mono) this._monoOff(handle, t);
      else this._silence(handle, t);
    };
    if (t > this.audioContext.currentTime && handle.events.some(event => event.when < t)) {
      handle.events.push(this.transport.schedule(t, finish));
    } else finish();
  }

  /**
   * Stop a handle at t. Its tones release (`maxRelease` cuts their tails
   * short); an arp or bass step scheduled ahead never sounds, except a
   * synced part's first step, which a tap shorter than the wait still
   * plays. Strummed tones not yet started finish the strum: each sounds as
   * long as the first was held. `cut` (a chord change, or everything off)
   * cancels whatever hasn't started.
   */
  _silence(handle, t, maxRelease = Infinity, { cut = false } = {}) {
    handle.stopped = true;
    handle.cut = cut || Number.isFinite(maxRelease);
    const keep = (event) => event.first && !handle.cut;
    if (this.transport) {
      for (const event of handle.events) if (!keep(event)) this.transport.cancel(event);
    }
    handle.events = handle.events.filter(keep);
    if (handle.events.length) this._pendingTaps.add(handle);
    else this._pendingTaps.delete(handle);
    const held = Math.max(MIN_STRUM_TONE, t - (handle.start ?? t));
    for (const { voiceId, repeating, first } of handle.voices) {
      const voice = this.voices.get(voiceId);
      // The first synced attack may already be booked in the lookahead
      // window. Treat it just like the tap still waiting on the transport.
      if (voice && first && !handle.cut && voice.startTime >= t) continue;
      if (voice && voice.startTime > t && handle.cut) {
        voice.cancel();
        continue;
      }
      if (voice && repeating && !Number.isFinite(maxRelease)) {
        // A late tick can jump straight to the key-up. The final gate
        // ends at that boundary and no new attack belongs there.
        if (voice.startTime >= t - 1e-9) voice.cancel();
        else if (voice.releaseAt > t) voice.bookEarlierRelease(t);
        continue;
      }
      // Handing a mono line on: a step already booked to end later ends now
      if (voice && voice.released && Number.isFinite(maxRelease) && voice.releaseAt > t) {
        voice.stop(t);
        continue;
      }
      // (a strum's later tones: the first sounded from the handle's start)
      const strummed = voice && !repeating && voice.startTime > (handle.start ?? t) + 1e-6;
      const at = strummed ? Math.max(t, voice.startTime + held) : t;
      this.voiceOff(voiceId, { when: at, maxRelease });
    }
    if (!handle.events.length) this._stopPressure(handle, t);
  }

  // A key's own aftertouch stops once its notes have died away.
  _stopPressure(handle, t) {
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
    source = null, audible = true, onSteal = null, destination = this.busIn,
  } = {}) {
    this._resumeIfNeeded();
    const t = this._time(when);

    // An inaudible comparison must never steal an audible note. Among
    // audible voices, steal the nearest release first, then the oldest held.
    // Leave eight of Wire’s 32 physical slots for overlapping steal fades.
    // Limit only this model. A full Wire bank must never evict a non-Wire key.
    let bankFull = false;
    if (patch?.store.getInstrumentVoice(patch.scopeKey)?.model === 'wire') {
      let count = 0;
      for (const voice of this.voices.values()) if (voice.model === 'wire') count++;
      bankFull = count >= 24;
    }
    if (bankFull || this.voices.size >= this.maxVoices) {
      const victim = this._stealCandidate(bankFull ? 'wire' : null);
      if (!audible && victim?.audible) return null;
      if (victim) {
        if (victim.releaseAt > this.audioContext.currentTime) victim.onSteal?.();
        victim.stop(this.audioContext.currentTime);
        this.voices.delete(victim.id);
      }
    }

    const noteScope = `note_${noteName}`;
    const { components, scopedProcessors } = this._componentsForNote(noteScope, keyScope, patch);

    const voice = new Voice(this.audioContext, patch?.store ?? this.store, {
      id: `v${this._voiceSeq++}`,
      instrument: patch?.name,
      source,
      audible,
      onSteal,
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
      onVoiceError: this.onVoiceError,
    });

    if (!this._heldAt(t)) this._masterGate(true, t);
    voice.start(destination, t);
    this.voices.set(voice.id, voice);
    return voice.id;
  }

  _stealCandidate(model) {
    let released = null;
    let held = null;
    for (const voice of this.voices.values()) {
      if (model && voice.model !== model) continue;
      if (!voice.audible) return voice;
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

  _cancelTaps(source = null) {
    for (const handle of this._pendingTaps) {
      if (source !== null && source !== handle.source) continue;
      this._silence(handle, this.audioContext.currentTime, Infinity, { cut: true });
    }
  }

  // After the caller lifts the keys, silence the source's remaining
  // envelopes and future attacks. Leave the shared effects bus intact.
  cutSource(source) {
    if (source == null) return;
    this._cancelTaps(source);
    const now = this.audioContext.currentTime;
    for (const voice of this.voices.values()) {
      if (voice.source === source) voice.stop(now);
    }
  }

  // Emergency silence also retires delay and reverb. Isolate the next
  // note from the old voices' short fades without disconnecting the
  // visualizer, recorder or output. The sequencer owns its own clocks.
  panic() {
    this._cancelTaps();
    const now = this.audioContext.currentTime;
    for (const handle of this.handles.values()) {
      handle.stopped = true;
      handle.pressureNode?.stop(now);
      for (const event of handle.events) this.transport?.cancel(event);
      handle.events = [];
    }
    this.handles.clear();
    for (const voice of this.voices.values()) {
      if (voice.startTime > now) voice.cancel();
      else voice.stop(now);
    }
    this.voices.clear();
    this._monoStack = [];
    this._monoSounding = null;
    this._lastChord = null;
    this._lastPlayed = undefined;
    this.setPressure(0);
    this.setBend(0);
    this.busIn = this.audioContext.createGain();
    this._rebuildBus();
  }

  allOff({ when = 0 } = {}) {
    this._cancelTaps();
    const t = this._time(when);
    for (const handle of this.handles.values()) this._silence(handle, t, Infinity, { cut: true });
    for (const voice of this.voices.values()) {
      // A tapped strum or sync step may already be booked, even after
      // the key left the live handle map.
      if (voice.startTime > t) voice.cancel();
      else voice.release(t);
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
      const sounding = voice.audible && voice.startTime <= now + 0.02 &&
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
