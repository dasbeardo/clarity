/**
 * Voice — one sounding tone.
 *
 * Gain staging:
 *   osc -> [osc filter: `filter f` under the oscillator, one per note]
 *       -> envGain   (the envelope: each stage is the oscillator's own line
 *                     if it writes one, else master's; schema `inherits`)
 *       -> [tremGain] (volume modulation scales the enveloped level, so it
 *                     follows attack and release)
 *       -> levelGain (osc volume x held-key volume; follows the document live)
 *   sum -> [note/key-scope processors] -> voiceGain (velocity x balance)
 *       -> [note/key-scope delay/reverb: after the envelope, ringing out]
 *       -> outGain (only moves when the voice is stolen) -> bus
 *
 * Everything that follows the document re-reads its component from the
 * store by name, so typed numbers move held notes as variables do.
 */
import { resolveAttr, resolveNumeric, reachScope } from './resolve.js';
import { EnvelopeTracker, scheduleADS, cancelAndHold } from './envelopes.js';
import { createModulatorFor, createProcessor, currentComponent, noteInfo, noteValue, ringsOut, roleOf } from './component-factory.js';
import { modulationRefs, amountOf, controlValue } from './modulation.js';
import { smoothSet } from './param.js';
import { usesNewEngine } from './dsp/next.js';
import { readWave, waveCoefficients } from '../dsl/wave-shape.js';
import { oscillatorEffects, splitEffects, sharedChain } from './osc-effects.js';
import { noteNameToMidi } from './voicing.js';
import { findSample, sliceOf, SAMPLE_ROOT_HZ } from './samples.js';

// The new engine tunes each oscillator of each note a hair apart, as
// analog oscillators drift: chords beat gently instead of sitting frozen
const DRIFT_CENTS = 3;
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, ComponentRole, textRange } from '../dsl/schemas.js';

const STEAL_FADE = 0.008;

// PeriodicWaves made per context: a shape's harmonics are worked out once
const periodicWaves = new WeakMap();

/**
 * A browser oscillator's wave for `wave pulse`, `harmonics` or `shape`
 * (`read`: readWave's), or null for a plain wave. A pulse's width is
 * read in steps of a tenth of a percent.
 */
export function periodicWaveFor(ctx, read, duty = 50) {
  if (!read || read.error || read.kind === 'plain' || typeof ctx.createPeriodicWave !== 'function') return null;
  const width = Math.round(duty * 10) / 10;
  const key = read.kind === 'pulse' ? `pulse ${width}` : read.kind === 'harmonics' ? `harmonics ${read.amps.join(' ')}` : `shape ${read.formula}`;
  let cache = periodicWaves.get(ctx);
  if (!cache) periodicWaves.set(ctx, cache = new Map());
  if (!cache.has(key)) {
    const { real, imag, normalize } = waveCoefficients(read, width);
    cache.set(key, ctx.createPeriodicWave(real, imag, { disableNormalization: !normalize }));
    if (cache.size > 256) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

const ENVELOPE_STAGES = ['attack', 'decay', 'sustain', 'release'];

/** Which play an oscillator follows: '' for the main play, else its name */
export function playGroupOf(store, oscComponent, scopeKey) {
  const name = resolveAttr(store, oscComponent.attributes.play, scopeKey).value;
  return !name || name === 'main' ? '' : String(name);
}

/**
 * A component's envelope, in seconds and 0..1. Each stage is the
 * component's own line when it writes one; otherwise, if the schema says
 * the attribute `inherits` from a section (or the component has no such
 * attribute at all), that section's line, then that section's default.
 */
/**
 * A sample component's recording, as both engines read it: the `file` it
 * names, its root as cents to add to detune (a recording plays as recorded
 * on c4, so a root of c3 is +1200), where it is cut (milliseconds) and
 * whether it repeats
 */
export function sampleOf(store, component, scopeKey) {
  const now = currentComponent(store, component).attributes;
  const schema = COMPONENT_SCHEMAS.sample.attributes;
  const file = resolveAttr(store, now.file, scopeKey).value;
  const root = noteNameToMidi(String(resolveAttr(store, now.root, scopeKey).value || schema.root.default)) ?? 60;
  return {
    file: typeof file === 'string' ? file : '',
    rootCents: (60 - root) * 100,
    start: Math.max(0, resolveNumeric(store, now.start, scopeKey, schema.start.unset)),
    end: Math.max(0, resolveNumeric(store, now.end, scopeKey, schema.end.unset)),
    loop: resolveAttr(store, now.repeat, scopeKey).value === 'on',
  };
}

// The classic engine's recordings, as AudioBuffers: the cut part, then a
// short silence it can sit in (looping) once it has played, so the node
// lives until the note ends
const TAIL = 128;
const sampleBuffers = new WeakMap(); // ctx -> Map(key -> buffer)

function sampleBuffer(ctx, sample) {
  const entry = findSample(sample.file);
  const part = entry ? sliceOf(entry, sample.start, sample.end) : new Float32Array(0);
  const rate = entry ? entry.rate : ctx.sampleRate;
  const key = entry ? `${entry.id}|${sample.start}|${sample.end}` : '';
  let cache = sampleBuffers.get(ctx);
  if (!cache) sampleBuffers.set(ctx, cache = new Map());
  let buffer = cache.get(key);
  if (!buffer) {
    buffer = ctx.createBuffer(1, part.length + TAIL, rate);
    buffer.getChannelData(0).set(part);
    cache.set(key, buffer);
  }
  return { buffer, length: part.length / rate, rate };
}

export function envelopeOf(store, component, scopeKey, info = null, instrumentScope = null) {
  const schema = COMPONENT_SCHEMAS[component.type]?.attributes || {};
  const result = {};
  // Inside a named instrument, an oscillator inherits the instrument's
  // stage first, then master's
  const instrumentAttrs = instrumentScope ? store.components?.triggers?.[instrumentScope]?.attributes : null;
  for (const stage of ENVELOPE_STAGES) {
    const own = component.attributes?.[stage];
    const parent = schema[stage] ? schema[stage].inherits : 'master';
    let value;
    // A modulation comes with the line the value comes from: the
    // oscillator's own, else master's (read as the note starts)
    if (own !== undefined && own !== null) {
      value = resolveNumeric(store, own, scopeKey, undefined);
      if (value !== undefined) value = controlValue(store, own, schema[stage], scopeKey, value, info);
    }
    if (value === undefined && parent === 'master' && instrumentAttrs?.[stage] != null) {
      const parentSchema = TRIGGER_SCHEMAS.instrument?.attributes?.[stage];
      const raw = instrumentAttrs[stage];
      value = resolveNumeric(store, raw, scopeKey, parentSchema?.default);
      value = controlValue(store, raw, parentSchema, scopeKey, value, info);
    }
    if (value === undefined && parent) {
      const parentSchema = TRIGGER_SCHEMAS[parent]?.attributes?.[stage];
      const raw = store.components?.triggers?.[parent]?.attributes?.[stage];
      value = resolveNumeric(store, raw, scopeKey, parentSchema?.default);
      value = controlValue(store, raw, parentSchema, scopeKey, value, info);
    }
    if (value === undefined) value = schema[stage]?.default ?? 0;
    result[stage] = stage === 'sustain' ? Math.max(0, Math.min(1, value / 100)) : Math.max(0, value / 1000);
  }
  return result;
}

/** Master `balance`: chords turned down by the square root of their size */
export function balanceGain(store, chordSize) {
  const raw = store.getTriggerAttribute('master', 'balance');
  const balance = raw ?? TRIGGER_SCHEMAS.master.attributes.balance?.default;
  if (balance === 'off') return 1;
  return 1 / Math.sqrt(Math.max(1, chordSize || 1));
}

export class Voice {
  constructor(ctx, store, opts) {
    this.ctx = ctx;
    this.store = store;
    this.id = opts.id;
    this.noteName = opts.noteName;
    this.frequency = opts.frequency;
    this.velocity = opts.velocity ?? 127;
    this.noteScope = opts.noteScope;
    this.keyScope = opts.keyScope || null;
    // A loop track's named instrument: its scope holds the oscillators
    this.instrument = opts.instrument ?? null;
    this.instrumentScope = this.instrument ? `instrument_${this.instrument}` : null;
    this.components = opts.components; // merged global+note+key, keyed by plural type
    this.scopedProcessors = opts.scopedProcessors || []; // note/key-scope processors only
    this.isSynthetic = !!opts.isSynthetic;
    this.part = opts.part || 'chord'; // 'chord' | 'bass': which oscillators sound
    this.playGroup = opts.playGroup || ''; // chord part: '' = main play, else a named play
    this.chordSize = opts.chordSize || 1; // tones sounding together, for master `balance`
    this.bendSource = opts.bendSource || null; // controller pitch bend, in cents
    // Glide: { from, time } starts the pitch at `from` x its own and slides
    // there over `time` seconds (master `glide`)
    this.glide = opts.glide || null;
    // What modulation reads: { velocity, midi, bendNode, bend(), origin, seed }
    this.env = opts.env || { velocity: this.velocity };
    this.onEnded = opts.onEnded || (() => {});

    this.startTime = 0;
    this.releaseAt = Infinity;
    this.oscillators = []; // { osc, tracker, release }
    this.modulators = [];  // factory modulator instances
    this._liveOscs = [];   // per-osc state re-read by refresh()
    this._procs = [];      // every processor this voice built (scoped + per-osc)
    this.voiceGain = null;
    this.outGain = null;
    this._tail = 0;
    this._released = false;
    this._stopped = false;
    this._nodes = []; // everything to disconnect at reap
    this._sends = []; // into oscillators' shared effect chains (their level follows voiceGain's)
    this._chains = []; // the shared chains this voice feeds
  }

  get scopeKey() {
    // A held key, the exact note, the note in any octave (reachScope)
    return this.instrumentScope || reachScope(this.store, this.keyScope, this.noteScope);
  }

  /** Whether this voice has been released (or stolen, or cancelled) */
  get released() {
    return this._released;
  }

  _levelOfVoice() {
    return (this.velocity / 127) * balanceGain(this.store, this.chordSize);
  }

  start(destination, when) {
    const ctx = this.ctx;
    this.startTime = when;
    this._destination = destination;

    // Output: steal fade only
    this.outGain = ctx.createGain();
    this.outGain.connect(destination);
    this._outTracker = new EnvelopeTracker(this.outGain.gain);
    this._nodes.push(this.outGain);

    // Voice stage: velocity x balance (no envelope; that's per oscillator)
    this.voiceGain = ctx.createGain();
    this.voiceGain.gain.value = this._levelOfVoice();
    this._nodes.push(this.voiceGain);

    // Note/key-scope processors: delay and reverb ring out after the
    // envelope; the rest shape the sound before it
    const before = this.scopedProcessors.filter(c => !ringsOut(c.type));
    const after = this.scopedProcessors.filter(c => ringsOut(c.type));

    let tailTarget = this.outGain;
    for (const component of [...after].reverse()) {
      const proc = this._buildProcessor(component, when);
      if (!proc) continue;
      proc.output.connect(tailTarget);
      tailTarget = proc.input;
    }
    this.voiceGain.connect(tailTarget);

    let sumTarget = this.voiceGain;
    for (const component of [...before].reverse()) {
      const proc = this._buildProcessor(component, when);
      if (!proc) continue;
      proc.output.connect(sumTarget);
      sumTarget = proc.input;
    }
    this._sumTarget = sumTarget;

    // A held key's pitch and volume modulations (its own lines and its
    // variables')
    const keyRefs = (attr) => (this.keyScope
      ? modulationRefs(this.store, this.store.components.triggers[this.keyScope]?.attributes?.[attr])
      : []);
    this._keyMods = { pitch: keyRefs('pitch'), volume: keyRefs('volume') };

    for (const oscComponent of Object.values(this.components.oscillators || {})) {
      const plays = resolveAttr(this.store, oscComponent.attributes.part, this.scopeKey).value || 'both';
      if (plays !== 'both' && plays !== this.part) continue;
      if (this.part === 'chord' && playGroupOf(this.store, oscComponent, this.scopeKey) !== this.playGroup) continue;
      this._buildOscillator(oscComponent, when);
    }
  }

  _buildProcessor(component, when) {
    const proc = createProcessor(this.ctx, this.store, component, this.scopeKey, { when, env: this.env, bus: this._destination });
    if (!proc) return null;
    this._procs.push(proc);
    return proc;
  }

  _keyNumber(attr, fallback) {
    if (!this.keyScope) return fallback;
    return resolveNumeric(this.store, this.store.getTriggerAttribute(this.keyScope, attr), this.scopeKey, fallback);
  }

  _buildOscillator(component, when) {
    const ctx = this.ctx;
    const store = this.store;
    const attrs = component.attributes;
    const now = () => currentComponent(store, component).attributes;

    const wave = resolveAttr(store, attrs.wave, this.scopeKey).value || COMPONENT_SCHEMAS.oscillator.attributes.wave.default;

    // Octave is read as the note starts (velocity or key can move it)
    const info = noteInfo(this.env, when);
    const octave = Math.round(noteValue(store, component, 'octave', this.scopeKey, info) || 0);
    const baseFreq = this.frequency * Math.pow(2, octave);

    // Unison: `unison 3` sounds three copies, `spread` cents apart from
    // the lowest to the highest, `width` across the stereo field. One copy
    // is the plain oscillator, as before.
    // (read with their modulations as the note starts; typed edits follow)
    const unisonAttr = (attr) => {
      const schema = COMPONENT_SCHEMAS.oscillator.attributes[attr];
      const raw = now()[attr];
      const base = resolveNumeric(store, raw, this.scopeKey, schema.unset);
      const n = controlValue(store, raw, schema, this.scopeKey, base, info);
      const { min, max } = textRange(schema); // (unison may be written up to 16)
      return Math.max(min, Math.min(max, n));
    };
    const count = Math.round(unisonAttr('unison'));
    // A sample plays a recording: its speed is its pitch (1 on c4)
    const sample = component.type === 'sample' ? sampleOf(store, component, this.scopeKey) : null;
    const recording = sample ? sampleBuffer(ctx, sample) : null;
    // pulse, harmonics and shape play a PeriodicWave; a pulse's duty is
    // read as the note starts (with its modulations) and follows edits
    const read = readWave(wave);
    const dutyOf = (noteStart) => {
      const schema = COMPONENT_SCHEMAS.oscillator.attributes.duty;
      const raw = now().duty;
      const base = resolveNumeric(store, raw, this.scopeKey, schema.unset);
      const n = noteStart ? controlValue(store, raw, schema, this.scopeKey, base, info) : base;
      return Math.max(schema.min, Math.min(schema.max, n));
    };
    const periodic = recording ? null : periodicWaveFor(ctx, read, read.kind === 'pulse' ? dutyOf(true) : 50);
    const copies = [];
    for (let i = 0; i < count; i++) {
      let osc;
      if (recording) {
        osc = ctx.createBufferSource();
        osc.buffer = recording.buffer;
        osc.loop = true;
        const total = recording.buffer.duration;
        if (sample.loop && recording.length > 0) {
          osc.loopStart = 0;
          osc.loopEnd = recording.length;
        } else {
          // Played once, it then sits in the silent tail
          osc.loopStart = recording.length;
          osc.loopEnd = total;
        }
        // Read as a frequency by everything that moves pitch
        osc.frequency = osc.playbackRate;
      } else {
        osc = ctx.createOscillator();
        if (periodic) osc.setPeriodicWave(periodic);
        else osc.type = read.kind === 'plain' ? read.type : 'sine';
      }
      // Evenly placed: -1 for the lowest (and leftmost), 1 for the highest
      const place = count > 1 ? (i / (count - 1)) * 2 - 1 : 0;
      copies.push({ osc, place });
    }
    const osc = copies[0].osc;
    // (a recording's "frequency" is its speed: 1 at c4)
    const pitchOf = (freq) => (recording ? freq / SAMPLE_ROOT_HZ : freq);
    for (const { osc: copy } of copies) this._setPitch(copy.frequency, pitchOf(baseFreq), when);

    const mods = (attr) => modulationRefs(store, attrs[attr]).filter(ref => ref.componentType);
    const pitchMods = [...mods('pitch'), ...mods('detune')];
    const volumeMods = mods('volume');
    const keyVolumeMods = this._keyMods.volume.filter(ref => ref.componentType);
    const keyPitchMods = this._keyMods.pitch.filter(ref => ref.componentType);

    // osc -> [filter] -> envGain -> [tremGain] -> levelGain -> sum
    // (unison: each copy -> its pan -> unisonGain, the sum of the copies)
    let head = osc;
    let unisonGain = null;
    let detuneBus = null;
    if (count > 1) {
      unisonGain = ctx.createGain();
      unisonGain.gain.value = 1 / Math.sqrt(count);
      for (const copy of copies) {
        if (typeof ctx.createStereoPanner === 'function') {
          copy.pan = ctx.createStereoPanner();
          copy.pan.pan.value = copy.place * unisonAttr('width') / 100;
          copy.osc.connect(copy.pan);
          copy.pan.connect(unisonGain);
          this._nodes.push(copy.pan);
        } else {
          copy.osc.connect(unisonGain);
        }
      }
      // One sum of every pitch modulation, fed to each copy's detune
      detuneBus = ctx.createConstantSource();
      detuneBus.offset.value = 0;
      for (const copy of copies) detuneBus.connect(copy.osc.detune);
      this._nodes.push(unisonGain, detuneBus);
      head = unisonGain;
    }
    const detuneTarget = detuneBus ? detuneBus.offset : osc.detune;
    const filterRef = resolveAttr(store, attrs.filter, this.scopeKey).value;
    const filterName = filterRef && typeof filterRef === 'object' ? filterRef.value : filterRef;
    const filterComponent = typeof filterName === 'string' ? store.getComponent(filterName) : null;
    if (filterComponent && roleOf(filterComponent.type) === ComponentRole.PROCESSOR) {
      const proc = this._buildProcessor(filterComponent, when);
      if (proc) {
        head.connect(proc.input);
        head = proc.output;
      }
    }

    const envGain = ctx.createGain();
    envGain.gain.value = 0;
    head.connect(envGain);
    let tail = envGain;

    let tremGain = null;
    if (volumeMods.length || keyVolumeMods.length) {
      tremGain = ctx.createGain();
      tremGain.gain.value = 1;
      tail.connect(tremGain);
      tail = tremGain;
      this._nodes.push(tremGain);
    }

    // Its own effects, after its filter: each note's own, then a delay or
    // reverb (and what follows it) shared by every note of the oscillator
    const { perNote, shared } = splitEffects(oscillatorEffects(store, component));
    for (const effect of perNote) {
      const proc = this._buildProcessor(effect, when);
      if (!proc) continue;
      tail.connect(proc.input);
      tail = proc.output;
    }

    const levelGain = ctx.createGain();
    tail.connect(levelGain);
    const chain = shared.length
      ? sharedChain(ctx, store, component.name, this.instrumentScope, shared, this._destination)
      : null;
    if (chain) {
      // Into the shared chain at the note's level (velocity x balance);
      // faded with the voice when it is stolen
      const send = ctx.createGain();
      send.gain.value = this._levelOfVoice();
      levelGain.connect(send);
      send.connect(chain.input);
      this._sends.push(send);
      this._nodes.push(send);
      chain.users.add(this);
      this._chains.push(chain);
    } else {
      levelGain.connect(this._sumTarget);
    }
    this._nodes.push(...copies.map(c => c.osc), envGain, levelGain);

    for (const ref of keyPitchMods) this._modulate(detuneTarget, ref, 'cents', baseFreq, when);
    for (const ref of keyVolumeMods) this._modulate(tremGain.gain, ref, 'percentage', 1, when);

    // Static detune and level, re-read live by refresh()
    const drift = usesNewEngine(ctx) ? (Math.random() * 2 - 1) * DRIFT_CENTS : 0;
    const live = {
      osc,
      copies,
      // A pulse's width, re-read when the document changes (not moved by
      // modulation here: the synth engine moves it continuously)
      pulse: !recording && read.kind === 'pulse' ? { duty: dutyOf(false), dutyOf: () => dutyOf(false), read } : null,
      // Each copy's place in the spread, in cents (live: spread follows edits)
      offsetOf: (copy) => copy.place * unisonAttr('spread') / 2,
      panOf: (copy) => copy.place * unisonAttr('width') / 100,
      levelGain,
      detuneOf: () => drift + (Number(resolveAttr(store, now().detune, this.scopeKey).value) || 0)
        + (Number(resolveAttr(store, now().pitch, this.scopeKey).value) || 0)
        + this._keyNumber('pitch', 0)
        + (sample ? sampleOf(store, component, this.scopeKey).rootCents : 0),
      levelOf: () => (resolveNumeric(store, now().volume, this.scopeKey,
        COMPONENT_SCHEMAS.oscillator.attributes.volume.default) / 100)
        * (this._keyNumber('volume', 100) / 100),
    };
    this._liveOscs.push(live);
    const detune = live.detuneOf();
    for (const copy of copies) copy.osc.detune.value = detune + (count > 1 ? live.offsetOf(copy) : 0);
    levelGain.gain.value = live.levelOf();
    if (this.bendSource) {
      for (const copy of copies) {
        this.bendSource.connect(copy.osc.detune);
        (this._bendTargets ||= []).push(copy.osc.detune);
      }
    }

    for (const ref of pitchMods) this._modulate(detuneTarget, ref, 'cents', baseFreq, when);
    for (const ref of volumeMods) this._modulate(tremGain.gain, ref, 'percentage', 1, when);

    // The envelope: own lines, else master's (with their modulations,
    // read as the note starts)
    const env = envelopeOf(store, component, this.scopeKey, info, this.instrumentScope);
    const tracker = new EnvelopeTracker(envGain.gain);
    scheduleADS(tracker, { attack: env.attack, decay: env.decay, sustain: env.sustain, peak: 1 }, when);

    for (const copy of copies) copy.osc.start(when);
    if (detuneBus) detuneBus.start(when);
    this.oscillators.push({ osc, copies, detuneBus, tracker, release: env.release, baseFreq: pitchOf(baseFreq) });
  }

  /** Set a frequency param for a note starting at `when`, gliding in if asked */
  _setPitch(param, frequency, when) {
    const glide = this.glide;
    if (glide && glide.time > 0 && Number.isFinite(glide.from) && glide.from > 0 && glide.from !== 1) {
      param.value = frequency * glide.from;
      param.setValueAtTime(frequency * glide.from, when);
      param.exponentialRampToValueAtTime(frequency, when + glide.time);
    } else {
      param.value = frequency;
    }
  }

  /**
   * Move a sounding voice to a new pitch without starting it again (a mono
   * line played legato): over `time` seconds, or at once
   */
  glideTo(frequency, when, time = 0) {
    if (this._hardStopped || !(frequency > 0)) return;
    const ratio = frequency / this.frequency;
    this.frequency = frequency;
    if (this.env) this.env.midi = 69 + 12 * Math.log2(frequency / 440);
    for (const entry of this.oscillators) {
      entry.baseFreq *= ratio;
      for (const { osc } of entry.copies) {
        cancelAndHold(osc.frequency, when);
        if (time > 0) osc.frequency.exponentialRampToValueAtTime(entry.baseFreq, when + time);
        else osc.frequency.setValueAtTime(entry.baseFreq, when);
      }
    }
  }

  _modulate(param, modulatorRef, unit, baseValue, when) {
    if (!modulatorRef || modulatorRef.type !== 'component_ref') return;
    const modulator = createModulatorFor(this.ctx, this.store, modulatorRef.value, this.scopeKey, this.env);
    if (!modulator) return;
    modulator.connect(param, unit, baseValue, when, () => amountOf(this.store, modulatorRef, this.scopeKey));
    this.modulators.push(modulator);
  }

  /**
   * Follow the document while sounding: oscillator detune and level,
   * balance, modulator depth and rate, processor params. Envelope timing
   * and wave shape stay as they were at note-on.
   */
  refresh(store = this.store) {
    // A release booked ahead (a loop note's end) still follows the document
    if (this._hardStopped || this.ctx.currentTime >= this.releaseAt) return;
    // An instrument voice keeps the store it was made from; while its
    // instrument is still defined, it follows the new one
    if (store !== this.store && this.instrumentScope && store.components.triggers[this.instrumentScope]) {
      Object.assign(this.store, store);
    }
    for (const { copies, offsetOf, panOf, levelGain, detuneOf, levelOf, pulse } of this._liveOscs) {
      if (pulse) {
        const duty = pulse.dutyOf();
        if (duty !== pulse.duty) {
          pulse.duty = duty;
          const wave = periodicWaveFor(this.ctx, pulse.read, duty);
          if (wave) for (const copy of copies) copy.osc.setPeriodicWave(wave);
        }
      }
      const detune = detuneOf();
      for (const copy of copies) {
        const target = detune + (copies.length > 1 ? offsetOf(copy) : 0);
        if (Math.abs(target - copy.osc.detune.value) > 1e-6) smoothSet(this.ctx, copy.osc.detune, target);
        if (copy.pan) {
          const pan = panOf(copy);
          if (Math.abs(pan - copy.pan.pan.value) > 1e-6) smoothSet(this.ctx, copy.pan.pan, pan);
        }
      }
      const level = levelOf();
      if (Math.abs(level - levelGain.gain.value) > 1e-6) smoothSet(this.ctx, levelGain.gain, level);
    }
    const voiceLevel = this._levelOfVoice();
    if (Math.abs(voiceLevel - this.voiceGain.gain.value) > 1e-6) smoothSet(this.ctx, this.voiceGain.gain, voiceLevel);
    for (const send of this._sends) {
      if (Math.abs(voiceLevel - send.gain.value) > 1e-6) smoothSet(this.ctx, send.gain, voiceLevel);
    }
    for (const chain of this._chains) chain.refresh();
    for (const modulator of this.modulators) {
      if (modulator.refresh) modulator.refresh();
    }
    for (const proc of this._procs) proc.refresh();
  }

  /**
   * Release the voice at `when`; returns the time it reaches silence.
   * `maxRelease` (seconds) shortens the release (arp tails when voices
   * run short).
   */
  release(when, { maxRelease = Infinity } = {}) {
    if (this._released) return this.endTime;
    this._released = true;
    this._maxRelease = maxRelease;
    this.releaseAt = when; // may be in the future (arp gates)

    let endTime = when;
    for (const { tracker, release } of this.oscillators) {
      endTime = Math.max(endTime, tracker.release(when, Math.min(release, maxRelease)));
    }
    for (const modulator of this.modulators) {
      if (modulator.release) modulator.release(when);
    }
    for (const proc of this._procs) proc.release(when);

    // Delay and reverb in a note or key section ring on after the envelope
    let tail = 0;
    for (const proc of this._procs) tail = Math.max(tail, proc.tail());
    this._tail = tail;

    this.endTime = endTime + tail + 0.05;
    this._scheduleStop(this.endTime);
    return this.endTime;
  }

  /**
   * Bring a release booked for later forward to `when` (a loop's tempo
   * change lands on a downbeat inside a held note). Returns an undo that
   * restores the original gate, or nothing if there was nothing to move.
   */
  bookEarlierRelease(when) {
    const { releaseAt, endTime } = this;
    if (!this._released || this._hardStopped) return;
    if (!(this.startTime < when && when < releaseAt && Number.isFinite(endTime))) return;
    const trackers = [...this.oscillators.map(o => o.tracker), ...this.modulators.map(m => m.tracker)].filter(Boolean);
    const restore = trackers.map(tracker => tracker.saveFrom(when));
    this._released = false;
    this.release(when, { maxRelease: this._maxRelease });
    return () => {
      if (this.releaseAt !== when || this._hardStopped || this.ctx.currentTime >= when) return;
      for (const undo of restore) undo();
      this.releaseAt = releaseAt;
      this.endTime = endTime;
      this._scheduleStop(endTime, { force: true });
    };
  }

  /**
   * Hard-stop (voice stealing): short fade, then stop.
   */
  stop(when) {
    if (this._hardStopped) return;
    this._hardStopped = true;
    this._released = true;
    this.releaseAt = Math.min(this.releaseAt, when);
    this._outTracker.holdAt(when);
    this._outTracker.rampTo(0, when + STEAL_FADE);
    for (const send of this._sends) {
      if (!cancelAndHold(send.gain, when)) send.gain.setValueAtTime(send.gain.value, when);
      send.gain.linearRampToValueAtTime(0, when + STEAL_FADE);
    }
    this.endTime = when + STEAL_FADE + 0.002;
    this._scheduleStop(this.endTime, { force: true });
  }

  /**
   * Cancel a voice that hasn't started yet (a scheduled arp step after
   * key-up): it never sounds.
   */
  cancel() {
    if (this._hardStopped) return;
    this._hardStopped = true;
    this._released = true;
    const now = this.ctx.currentTime;
    this.outGain.gain.cancelScheduledValues(now);
    this.outGain.gain.setValueAtTime(0, now);
    for (const send of this._sends) {
      send.gain.cancelScheduledValues(now);
      send.gain.setValueAtTime(0, now);
    }
    this.endTime = Math.max(now, this.startTime);
    this._scheduleStop(this.endTime, { force: true });
  }

  _scheduleStop(at, { force = false } = {}) {
    if (this._stopped && !force) return;
    const first = this.oscillators[0];
    if (!this._stopped && first) {
      first.osc.onended = () => this._reap();
    }
    this._stopped = true;
    for (const { copies, detuneBus } of this.oscillators) {
      for (const { osc } of copies) {
        try { osc.stop(at); } catch (e) { /* already stopped */ }
      }
      if (detuneBus) {
        try { detuneBus.stop(at); } catch (e) { /* already stopped */ }
      }
    }
    for (const modulator of this.modulators) {
      modulator.stop(at);
    }
    for (const proc of this._procs) proc.stop(at);
    if (!first) this._reap();
  }

  _reap() {
    if (this._reaped) return;
    this._reaped = true;
    for (const param of this._bendTargets || []) {
      try { this.bendSource.disconnect(param); } catch (e) { /* already gone */ }
    }
    this._bendTargets = [];
    for (const modulator of this.modulators) modulator.dispose();
    for (const proc of this._procs) proc.dispose();
    for (const node of this._nodes) {
      try { node.disconnect(); } catch (e) { /* already disconnected */ }
    }
    this._nodes = [];
    for (const chain of this._chains) chain.leave(this);
    this._chains = [];
    this.onEnded(this);
  }
}
