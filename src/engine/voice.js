/**
 * Voice — one sounding tone.
 *
 * Gain staging:
 *   osc -> oscGain (per-osc envelope shape: A/S/R, peak == sustain since
 *                   the schema has no per-osc decay; volume modulation adds here)
 *       -> levelGain (osc volume; follows the document live)
 *   sum -> [per-voice processors from instrument or note/key scope] ->
 *   voiceGain (instrument or master A/D/S, normalized 0..1, x velocity) -> bus
 */
import { liveAttributes, resolveAttr, resolveNumeric } from './resolve.js';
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
    this.instrument = opts.instrument ?? null;
    this.instrumentScope = this.instrument ? `instrument_${this.instrument}` : null;
    this.components = opts.components;
    this.scopedProcessors = opts.scopedProcessors || [];
    this.isSynthetic = !!opts.isSynthetic;
    this.part = opts.part || 'chord'; // 'chord' | 'bass': which oscillators sound
    this.playGroup = opts.playGroup || ''; // chord part: '' = main play, else a named play
    this.bendSource = opts.bendSource || null; // controller pitch bend, in cents
    this.onEnded = opts.onEnded || (() => {});

    this.startTime = 0;
    this.oscillators = []; // { osc, tracker, releaseTime }
    this.modulators = [];  // factory modulator instances
    this._liveOscs = [];   // per-osc state re-read by refresh()
    this._liveProcs = [];  // { component, proc } per-voice processors
    this.voiceGain = null;
    this.voiceTracker = null;
    this.releaseAt = Infinity;
    this._nodes = []; // everything to disconnect at reap
  }

  get scopeKey() {
    return this.instrumentScope || this.keyScope || this.noteScope;
  }

  start(destination, when) {
    const ctx = this.ctx;
    this.startTime = when;

    // Instrument settings inherit each omitted envelope stage from master.
    this.voiceGain = ctx.createGain();
    this.voiceGain.connect(destination);
    this._nodes.push(this.voiceGain);
    this.voiceTracker = new EnvelopeTracker(this.voiceGain.gain);

    const master = this.store.getTriggerAttributes('master');
    const local = this.instrumentScope && this.store.getTriggerAttributes(this.instrumentScope);
    const stage = (name, fallback) => resolveNumeric(this.store, local?.[name] ?? master[name], this.scopeKey, fallback);
    const attack = stage('attack', 100) / 1000;
    const decay = stage('decay', 100) / 1000;
    const sustain = stage('sustain', 100) / 100;
    this.masterRelease = stage('release', 500) / 1000;

    const peak = this.velocity / 127;
    scheduleADS(this.voiceTracker, { attack, decay, sustain: sustain * peak, peak }, when);

    // Per-voice processors (declared inside a trigger) chain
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
          this._modulate(osc.detune, action.modulator, 'cents', baseFreq, when, this.keyScope);
        } else if (action.target === 'volume') {
          this._modulate(oscGain.gain, action.modulator, 'percentage', 1, when, this.keyScope);
        }
      }
    }

    // Static detune and level, re-read live by refresh()
    const live = {
      component,
      osc,
      levelGain,
      detuneOf: current => (Number(resolveAttr(this.store, current.detune, this.scopeKey).value) || 0)
        + (Number(resolveAttr(this.store, current.pitch, this.scopeKey).value) || 0)
        + keyPitch,
      levelOf: current => (resolveNumeric(this.store, current.volume, this.scopeKey, 50) / 100) * keyVolume,
    };
    this._liveOscs.push(live);
    osc.detune.value = live.detuneOf(attrs);
    levelGain.gain.value = live.levelOf(attrs);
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

  _modulate(param, modulatorRef, unit, baseValue, when, scope = this.scopeKey) {
    if (!modulatorRef || modulatorRef.type !== 'component_ref') return;
    const component = this.store.getComponent(modulatorRef.value);
    if (!component) {
      console.warn(`Modulator "${modulatorRef.value}" not found`);
      return;
    }
    const modulator = createModulator(this.ctx, this.store, component, scope);
    if (modulator) {
      const amount = Number.isFinite(modulatorRef.amount) ? modulatorRef.amount : 1;
      modulator.connect(param, unit, baseValue, when, amount);
      this.modulators.push(modulator);
    }
  }

  /**
   * Follow the document while sounding: oscillator detune and level,
   * modulator depth and rate, per-voice processor params. Envelope
   * timing and wave shape stay as they were at note-on.
   */
  refresh(store = this.store) {
    if (this.ctx.currentTime >= this.releaseAt) return;
    if (this.instrumentScope && store.components.triggers[this.instrumentScope]) {
      Object.assign(this.store, store);
    }
    for (const { component, osc, levelGain, detuneOf, levelOf } of this._liveOscs) {
      const attrs = liveAttributes(this.store, component);
      const detune = detuneOf(attrs);
      if (Math.abs(detune - osc.detune.value) > 1e-6) smoothSet(this.ctx, osc.detune, detune);
      const level = levelOf(attrs);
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
    // A gate can be booked far in advance. An earlier key-up or Stop
    // can shorten it, but a later release must never reopen the gate.
    if (when >= this.releaseAt) return this.endTime;
    this.releaseAt = when;
    if (when <= this.startTime) {
      // Cancel the pending attack, including a strum or an arp already
      // inside the transport's lookahead window.
      this.voiceTracker.holdAt(when);
      this._scheduleStop(when);
      return this.endTime;
    }

    let endTime = this.voiceTracker.release(when, this.masterRelease);
    for (const { tracker, releaseTime } of this.oscillators) {
      endTime = Math.max(endTime, tracker.release(when, releaseTime));
    }
    for (const modulator of this.modulators) {
      if (modulator.release) modulator.release(when);
    }

    this._scheduleStop(endTime + 0.05);
    return this.endTime;
  }

  /**
   * Temporarily shorten a finite gate for a queued tempo change. Calling
   * stop again replaces the scheduled stop time on each source.
   * Never reopen a gate that has begun releasing or been stolen.
   */
  bookEarlierRelease(when) {
    const { releaseAt, endTime } = this;
    if (!(this.startTime < when && when < releaseAt && Number.isFinite(endTime))) return;
    const restore = [this.voiceTracker.saveFrom(when)];
    for (const { tracker } of [...this.oscillators, ...this.modulators]) {
      if (tracker) restore.push(tracker.saveFrom(when));
    }
    this.release(when);
    return () => {
      if (this.releaseAt !== when || this.ctx.currentTime >= when) return;
      for (const undo of restore) undo();
      this.releaseAt = releaseAt;
      this._scheduleStop(endTime);
    };
  }

  /**
   * Hard-stop (voice stealing): short fade, then stop.
   */
  stop(when) {
    if (when <= this.startTime) return this.release(when);
    const end = when + STEAL_FADE + 0.002;
    if (this.endTime <= end) return;
    this.releaseAt = Math.min(this.releaseAt, when);
    this.voiceTracker.holdAt(when);
    this.voiceTracker.rampTo(0, when + STEAL_FADE);
    this._scheduleStop(end);
  }

  _scheduleStop(at) {
    this.endTime = at;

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
