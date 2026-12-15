/**
 * Voice — one sounding tone.
 *
 * Gain staging:
 *   osc -> oscGain (per-osc envelope shape: A/S/R, peak == sustain since
 *                   the schema has no per-osc decay; volume modulation adds here)
 *       -> levelGain (osc volume; follows the document live)
 *   sum -> [per-voice processors from note/key scope] ->
 *   voiceGain (master A/D/S envelope, normalized 0..1, x velocity) -> bus
 */
import { resolveAttr, resolveNumeric } from './resolve.js';
import { EnvelopeTracker, scheduleAttackSustain, scheduleADS } from './envelopes.js';
import { createModulator, createProcessor, refreshProcessor } from './component-factory.js';
import { smoothSet } from './param.js';

const STEAL_FADE = 0.008;

/** Which play an oscillator follows: '' for the main play, else its name */
export function playGroupOf(store, oscComponent, scopeKey) {
  const name = resolveAttr(store, oscComponent.attributes.play, scopeKey).value;
  return !name || name === 'main' ? '' : String(name);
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
    this.components = opts.components; // merged global+note+key, keyed by plural type
    this.scopedProcessors = opts.scopedProcessors || []; // note/key-scope processors only
    this.isSynthetic = !!opts.isSynthetic;
    this.part = opts.part || 'chord'; // 'chord' | 'bass': which oscillators sound
    this.playGroup = opts.playGroup || ''; // chord part: '' = main play, else a named play
    this.bendSource = opts.bendSource || null; // controller pitch bend, in cents
    this.onEnded = opts.onEnded || (() => {});

    this.startTime = 0;
    this.oscillators = []; // { osc, tracker, releaseTime }
    this.modulators = [];  // factory modulator instances
    this._liveOscs = [];   // per-osc state re-read by refresh()
    this._liveProcs = [];  // { component, proc } note/key-scope processors
    this.voiceGain = null;
    this.voiceTracker = null;
    this._released = false;
    this._stopped = false;
    this._nodes = []; // everything to disconnect at reap
  }

  get scopeKey() {
    return this.keyScope || this.noteScope;
  }

  start(destination, when) {
    const ctx = this.ctx;
    this.startTime = when;

    // Voice stage: normalized master envelope x velocity
    this.voiceGain = ctx.createGain();
    this.voiceGain.connect(destination);
    this._nodes.push(this.voiceGain);
    this.voiceTracker = new EnvelopeTracker(this.voiceGain.gain);

    const masterAttrs = this.store.getTriggerAttributes('master');
    const attack = resolveNumeric(this.store, masterAttrs.attack, this.scopeKey, 100) / 1000;
    const decay = resolveNumeric(this.store, masterAttrs.decay, this.scopeKey, 100) / 1000;
    const sustain = resolveNumeric(this.store, masterAttrs.sustain, this.scopeKey, 100) / 100;
    this.masterRelease = resolveNumeric(this.store, masterAttrs.release, this.scopeKey, 500) / 1000;

    const peak = this.velocity / 127;
    scheduleADS(this.voiceTracker, { attack, decay, sustain: sustain * peak, peak }, when);

    // Per-voice processors (declared inside note/key triggers) chain
    // between the oscillator sum and the voice gain
    let sumTarget = this.voiceGain;
    for (const component of this.scopedProcessors) {
      const proc = createProcessor(ctx, this.store, component, this.scopeKey);
      if (!proc) continue;
      proc.output.connect(sumTarget);
      sumTarget = proc.input;
      this._nodes.push(proc.node);
      this._liveProcs.push({ component, proc });
    }
    this._sumTarget = sumTarget;

    // Key-scope actions (held modifier keys)
    this.actions = this.keyScope ? this.store.collectActions(this.keyScope) : [];

    for (const oscComponent of Object.values(this.components.oscillators || {})) {
      const plays = resolveAttr(this.store, oscComponent.attributes.plays, this.scopeKey).value || 'both';
      if (plays !== 'both' && plays !== this.part) continue;
      if (this.part === 'chord' && playGroupOf(this.store, oscComponent, this.scopeKey) !== this.playGroup) continue;
      this._buildOscillator(oscComponent, when);
    }
  }

  _buildOscillator(component, when) {
    const ctx = this.ctx;
    const attrs = component.attributes;

    const osc = ctx.createOscillator();
    osc.type = resolveAttr(this.store, attrs.wave, this.scopeKey).value || 'sine';

    const octave = resolveNumeric(this.store, attrs.octave, this.scopeKey, 0);
    const baseFreq = this.frequency * Math.pow(2, octave);
    osc.frequency.value = baseFreq;

    const detune = resolveAttr(this.store, attrs.detune, this.scopeKey);
    const pitch = resolveAttr(this.store, attrs.pitch, this.scopeKey);
    const volume = resolveAttr(this.store, attrs.volume, this.scopeKey);

    const oscGain = ctx.createGain();
    const levelGain = ctx.createGain();
    osc.connect(oscGain);
    oscGain.connect(levelGain);
    levelGain.connect(this._sumTarget);
    this._nodes.push(osc, oscGain, levelGain);

    // Held-key actions: pitch offsets, volume scaling, extra modulation.
    // Volume modulation lands before levelGain, so its base is 1.
    let keyPitch = 0;
    let keyVolume = 1;
    for (const action of this.actions) {
      if (action.type === 'set_pitch') {
        keyPitch += action.value;
      } else if (action.type === 'set_volume') {
        keyVolume *= action.value / 100;
      } else if (action.type === 'apply_modulation') {
        if (action.target === 'pitch') {
          this._modulate(osc.detune, action.modulator, 'cents', baseFreq, when);
        } else if (action.target === 'volume') {
          this._modulate(oscGain.gain, action.modulator, 'percentage', 1, when);
        }
      }
    }

    // Static detune and level, re-read live by refresh()
    const live = {
      osc,
      levelGain,
      detuneOf: () => (Number(resolveAttr(this.store, attrs.detune, this.scopeKey).value) || 0)
        + (Number(resolveAttr(this.store, attrs.pitch, this.scopeKey).value) || 0)
        + keyPitch,
      levelOf: () => (resolveNumeric(this.store, attrs.volume, this.scopeKey, 50) / 100) * keyVolume,
    };
    this._liveOscs.push(live);
    osc.detune.value = live.detuneOf();
    levelGain.gain.value = live.levelOf();
    if (this.bendSource) {
      this.bendSource.connect(osc.detune);
      (this._bendTargets ||= []).push(osc.detune);
    }

    if (pitch.modulation) this._modulate(osc.detune, pitch.modulation, 'cents', baseFreq, when);
    if (detune.modulation) this._modulate(osc.detune, detune.modulation, 'cents', baseFreq, when);
    if (volume.modulation) this._modulate(oscGain.gain, volume.modulation, 'percentage', 1, when);

    // Per-osc envelope: level shape (peak == sustain)
    const attack = resolveNumeric(this.store, attrs.attack, this.scopeKey, 100) / 1000;
    const sustainPct = resolveNumeric(this.store, attrs.sustain, this.scopeKey, 50) / 100;
    const releaseTime = resolveNumeric(this.store, attrs.release, this.scopeKey, 500) / 1000;

    const tracker = new EnvelopeTracker(oscGain.gain);
    scheduleAttackSustain(tracker, { attack, sustain: sustainPct }, when);

    osc.start(when);
    this.oscillators.push({ osc, tracker, releaseTime });
  }

  _modulate(param, modulatorRef, unit, baseValue, when) {
    if (!modulatorRef || modulatorRef.type !== 'component_ref') return;
    const component = this.store.getComponent(modulatorRef.value);
    if (!component) {
      console.warn(`Modulator "${modulatorRef.value}" not found`);
      return;
    }
    const modulator = createModulator(this.ctx, this.store, component, this.scopeKey);
    if (modulator) {
      const amount = Number.isFinite(modulatorRef.amount) ? modulatorRef.amount : 1;
      modulator.connect(param, unit, baseValue, when, amount);
      this.modulators.push(modulator);
    }
  }

  /**
   * Follow the document while sounding: oscillator detune and level,
   * modulator depth and rate, note/key-scope processor params. Envelope
   * timing and wave shape stay as they were at note-on.
   */
  refresh() {
    if (this._stopped) return;
    for (const { osc, levelGain, detuneOf, levelOf } of this._liveOscs) {
      const detune = detuneOf();
      if (Math.abs(detune - osc.detune.value) > 1e-6) smoothSet(this.ctx, osc.detune, detune);
      const level = levelOf();
      if (Math.abs(level - levelGain.gain.value) > 1e-6) smoothSet(this.ctx, levelGain.gain, level);
    }
    for (const modulator of this.modulators) {
      if (modulator.refresh) modulator.refresh();
    }
    for (const { component, proc } of this._liveProcs) {
      refreshProcessor(this.ctx, this.store, component, proc, this.scopeKey);
    }
  }

  /**
   * Release the voice at `when`; returns the time it reaches silence.
   */
  release(when) {
    if (this._released) return this.endTime;
    this._released = true;
    this.releaseAt = when; // may be in the future (arp gates)

    let endTime = this.voiceTracker.release(when, this.masterRelease);
    for (const { tracker, releaseTime } of this.oscillators) {
      endTime = Math.max(endTime, tracker.release(when, releaseTime));
    }
    for (const modulator of this.modulators) {
      if (modulator.release) modulator.release(when);
    }

    this.endTime = endTime + 0.05;
    this._scheduleStop(this.endTime);
    return this.endTime;
  }

  /**
   * Hard-stop (voice stealing): short fade, then stop.
   */
  stop(when) {
    if (this._stopped) return;
    this._released = true;
    this.voiceTracker.holdAt(when);
    this.voiceTracker.rampTo(0, when + STEAL_FADE);
    this.endTime = when + STEAL_FADE + 0.002;
    this._scheduleStop(this.endTime);
  }

  _scheduleStop(at) {
    if (this._stopped) return;
    this._stopped = true;

    const first = this.oscillators[0];
    if (first) {
      first.osc.onended = () => this._reap();
    }
    for (const { osc } of this.oscillators) {
      try { osc.stop(at); } catch (e) { /* already stopped */ }
    }
    for (const modulator of this.modulators) {
      modulator.stop(at);
    }
    if (!first) this._reap();
  }

  _reap() {
    for (const param of this._bendTargets || []) {
      try { this.bendSource.disconnect(param); } catch (e) { /* already gone */ }
    }
    this._bendTargets = [];
    for (const node of this._nodes) {
      try { node.disconnect(); } catch (e) { /* already disconnected */ }
    }
    this._nodes = [];
    this.onEnded(this);
  }
}
