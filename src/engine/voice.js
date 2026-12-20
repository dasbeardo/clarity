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
 *       -> outGain (stealing and instrument comparison) -> bus
 *
 * Everything that follows the document re-reads its component from the
 * store by name, so typed numbers move held notes as variables do.
 */
import { createWire } from './wire/index.js';
import { createH1 } from './h1/index.js';
import { resolveAttr, resolveNumeric, voiceValues } from './resolve.js';
import { EnvelopeTracker, scheduleADS, cancelAndHold } from './envelopes.js';
import { createModulatorFor, createProcessor, currentComponent, noteInfo, noteValue, ringsOut, roleOf } from './component-factory.js';
import { modulationRefs, amountOf, controlValue } from './modulation.js';
import { smoothSet } from './param.js';
import { usesNewEngine } from './dsp/next.js';

// The new engine tunes each oscillator of each note a hair apart, as
// analog oscillators drift: chords beat gently instead of sitting frozen
const DRIFT_CENTS = 3;
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, ComponentRole } from '../dsl/schemas.js';

const OUTPUT_FADE = 0.008;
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
    this.source = opts.source;
    this.noteName = opts.noteName;
    this.frequency = opts.frequency;
    this.velocity = opts.velocity ?? 127;
    this.audible = opts.audible ?? true;
    this.onSteal = opts.onSteal;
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
    this.onVoiceError = opts.onVoiceError;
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
  }

  get model() { return this._model?.model; }

  get scopeKey() {
    return this.instrumentScope || this.keyScope || this.noteScope;
  }

  /** Whether this voice has been released (or stolen, or cancelled) */
  get released() {
    return this._released;
  }

  _levelOfVoice() {
    // A modeled instrument already shapes the strike and level with MIDI velocity.
    return (this._model ? 1 : this.velocity / 127) * balanceGain(this.store, this.chordSize);
  }

  start(destination, when) {
    const ctx = this.ctx;
    this.startTime = when;
    this._model = this.instrumentScope && this.store.getInstrumentVoice(this.instrumentScope);

    // Fade after per-note effects, before the shared master chain.
    this.outGain = ctx.createGain();
    this.outGain.gain.value = this.audible ? 1 : 0;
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

    if (this._model) {
      this._buildModel(this._model, when);
      return;
    }
    for (const oscComponent of Object.values(this.components.oscillators || {})) {
      const plays = resolveAttr(this.store, oscComponent.attributes.plays, this.scopeKey).value || 'both';
      if (plays !== 'both' && plays !== this.part) continue;
      if (this.part === 'chord' && playGroupOf(this.store, oscComponent, this.scopeKey) !== this.playGroup) continue;
      this._buildOscillator(oscComponent, when);
    }
  }

  _buildProcessor(component, when) {
    const proc = createProcessor(this.ctx, this.store, component, this.scopeKey, { when, env: this.env });
    if (!proc) return null;
    this._procs.push(proc);
    return proc;
  }

  _keyNumber(attr, fallback) {
    if (!this.keyScope) return fallback;
    return resolveNumeric(this.store, this.store.getTriggerAttribute(this.keyScope, attr), this.scopeKey, fallback);
  }

  // A complete instrument has its own attack and release. Only explicit
  // instrument stages shape it further. The shared bus, key modifiers and
  // the note handle all work just as they do for a bank of oscillators.
  _buildModel(component, when) {
    const { ctx, store, instrumentScope: scope } = this;
    const values = c => Object.values(voiceValues(store, c, scope));
    const create = component.model === 'wire' ? createWire : createH1;
    this._modelNote = Math.round(this.env.midi);
    const osc = create(ctx, {
      model: component.model, values: values(component), when,
      midi: this._modelNote, velocity: this.velocity / 127,
      onError: this.onVoiceError,
    });
    osc.onended = () => this._reap();
    this._refreshModel = () => {
      const current = store.getInstrumentVoice(scope);
      if (current?.model === component.model) osc.refresh(values(current));
    };

    const envGain = ctx.createGain();
    const levelGain = ctx.createGain();
    this._nodes.push(osc.output, envGain, levelGain);
    osc.output.connect(envGain);
    envGain.connect(levelGain);
    levelGain.connect(this._sumTarget);

    const stages = store.components.triggers[scope].attributes;
    const tracker = new EnvelopeTracker(envGain.gain);
    const stage = (name, fallback) => {
      if (!stages[name]) return fallback;
      const spec = TRIGGER_SCHEMAS.instrument.attributes[name];
      const value = resolveNumeric(store, stages[name], scope, fallback);
      return controlValue(store, stages[name], spec, scope, value, noteInfo(this.env, when));
    };
    const attack = stage('attack', 0) / 1000;
    const decay = stage('decay', 0) / 1000;
    const sustain = stage('sustain', 100) / 100;
    tracker.setValueAt(attack ? 0 : 1, when);
    if (attack) tracker.rampTo(1, when + attack);
    if (sustain !== 1) tracker.rampTo(sustain, when + attack + Math.max(0.003, decay));
    const nativeRelease = stages.release == null;
    const release = nativeRelease ? osc.tail : stage('release', 0) / 1000;
    const copies = [{ osc }];
    this.oscillators.push({ osc, copies, tracker, release, nativeRelease, baseFreq: this.frequency });
    if (this.glide?.time > 0) this._glideModel(when, this.glide.time, 1200 * Math.log2(this.glide.from));

    const detuneOf = () => this._keyNumber('pitch', 0);
    const levelOf = () => this._keyNumber('volume', 100) / 100;
    this._liveOscs.push({ osc, copies, levelGain, detuneOf, levelOf });
    osc.detune.value = detuneOf();
    levelGain.gain.value = levelOf();
    if (this.bendSource) {
      this.bendSource.connect(osc.detune);
      (this._bendTargets ||= []).push(osc.detune);
    }
    for (const ref of this._keyMods.pitch) this._modulate(osc.detune, ref, 'cents', this.frequency, when);
    for (const ref of this._keyMods.volume) this._modulate(levelGain.gain, ref, 'percentage', 1, when);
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
      return Math.max(schema.min, Math.min(schema.max, n));
    };
    const count = Math.round(unisonAttr('unison'));
    const copies = [];
    for (let i = 0; i < count; i++) {
      const osc = ctx.createOscillator();
      osc.type = wave;
      // Evenly placed: -1 for the lowest (and leftmost), 1 for the highest
      const place = count > 1 ? (i / (count - 1)) * 2 - 1 : 0;
      copies.push({ osc, place });
    }
    const osc = copies[0].osc;
    for (const { osc: copy } of copies) this._setPitch(copy.frequency, baseFreq, when);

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

    const levelGain = ctx.createGain();
    tail.connect(levelGain);
    levelGain.connect(this._sumTarget);
    this._nodes.push(...copies.map(c => c.osc), envGain, levelGain);

    for (const ref of keyPitchMods) this._modulate(detuneTarget, ref, 'cents', baseFreq, when);
    for (const ref of keyVolumeMods) this._modulate(tremGain.gain, ref, 'percentage', 1, when);

    // Static detune and level, re-read live by refresh()
    const drift = usesNewEngine(ctx) ? (Math.random() * 2 - 1) * DRIFT_CENTS : 0;
    const live = {
      osc,
      copies,
      // Each copy's place in the spread, in cents (live: spread follows edits)
      offsetOf: (copy) => copy.place * unisonAttr('spread') / 2,
      panOf: (copy) => copy.place * unisonAttr('width') / 100,
      levelGain,
      detuneOf: () => drift + (Number(resolveAttr(store, now().detune, this.scopeKey).value) || 0)
        + (Number(resolveAttr(store, now().pitch, this.scopeKey).value) || 0)
        + this._keyNumber('pitch', 0),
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
    this.oscillators.push({ osc, copies, detuneBus, tracker, release: env.release, baseFreq });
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

  // The Wire bank caps detune at four octaves from the original strike.
  // Beyond that, start a fresh string rather than clipping a legato move.
  canGlideTo(midi) {
    return this.model !== 'wire' || Math.abs(midi - this._modelNote) <= 48;
  }

  // A modeled source starts on one MIDI note. Move it in cents through
  // its worklet's detune input, independently of the wheel and key pitch.
  // A linear ramp in cents gives the same glide as an exponential Hz ramp.
  _glideModel(when, time, initial = 0) {
    const { osc, baseFreq } = this.oscillators[0];
    if (!this._modelPitch) {
      const pitch = this.ctx.createConstantSource();
      pitch.offset.value = 0;
      pitch.connect(osc.detune);
      pitch.start(when);
      this._nodes.push(pitch);
      this._modelPitch = pitch;
      this._modelSlide = new EnvelopeTracker(pitch.offset);
      this._modelSlide.setValueAt(initial, when);
    }
    const target = 1200 * Math.log2(this.frequency / baseFreq);
    this._modelSlide.holdAt(when);
    if (time > 0) this._modelSlide.rampTo(target, when + time);
    else this._modelSlide.setValueAt(target, when);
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
    if (this._model) return this._glideModel(when, time);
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
    this._refreshModel?.();
    for (const { copies, offsetOf, panOf, levelGain, detuneOf, levelOf } of this._liveOscs) {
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
    for (const { osc, tracker, release, nativeRelease } of this.oscillators) {
      const duration = Math.min(release, maxRelease);
      if (nativeRelease) {
        osc.release(when, duration);
        endTime = Math.max(endTime, when + duration);
      } else {
        endTime = Math.max(endTime, tracker.release(when, duration));
      }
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
      for (const { osc, release, nativeRelease } of this.oscillators) {
        if (nativeRelease) osc.release(releaseAt, Math.min(release, this._maxRelease));
      }
      this.releaseAt = releaseAt;
      this.endTime = endTime;
      this._scheduleStop(endTime);
    };
  }

  // Comparing two instruments leaves both envelopes and gates running.
  // The same tracker also handles rapid reversals and stopping mid-fade.
  setAudible(on, when = this.ctx.currentTime) {
    if (this.audible === on || this._hardStopped) return;
    this.audible = on;
    this._outTracker.holdAt(when);
    this._outTracker.rampTo(on ? 1 : 0, when + OUTPUT_FADE);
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
    // A withdrawn attack within the fade window must never start.
    if (this.startTime > when) this._outTracker.setValueAt(0, when);
    else this._outTracker.rampTo(0, when + OUTPUT_FADE);
    this.endTime = when + OUTPUT_FADE + 0.002;
    this._scheduleStop(this.endTime);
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
    this.endTime = Math.max(now, this.startTime);
    this._scheduleStop(this.endTime);
  }

  // Moving a booked release must move the source's stop as well. Otherwise
  // every pass of a short section can leave a silent oscillator running.
  _scheduleStop(at) {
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
    this._modelPitch?.stop();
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
    this.onEnded(this);
  }
}
