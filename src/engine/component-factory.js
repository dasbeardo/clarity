/**
 * Schema-role-keyed component factory.
 *
 * A new component type needs only a schema entry (role + attributes) and,
 * if it introduces genuinely new node behavior, one factory entry here.
 *
 * Every built modulator and processor reads its component back from the
 * store BY NAME whenever it refreshes, so a held note follows a typed number
 * (`volume 40` -> `80`) as well as a variable. Fallbacks come from the
 * schema defaults, never from numbers written here.
 *
 * Modulation depth semantics (lfo / noise / envelope `depth`), by the
 * target attribute's schema `modulationUnit`:
 *  - 'cents'      -> shape x depth, in cents
 *  - 'percentage' -> shape x (depth/100) x base value (volume, resonance)
 *  - 'frequency'  -> shape x (depth/100) x base frequency (filter cutoff)
 */
import { COMPONENT_SCHEMAS } from '../dsl/schemas.js';
import { resolveAttr, resolveNumeric } from './resolve.js';
import { EnvelopeTracker, scheduleADS } from './envelopes.js';
import { getSharedNoiseBuffer, NOISE_BASE_RATE } from './noise.js';
import { smoothSet } from './param.js';

const SWAP_FADE = 0.04; // crossfade when a reverb or distortion is regenerated

function depthForUnit(unit, depth, baseValue) {
  if (unit === 'cents') return depth;
  if (unit === 'percentage') return (depth / 100) * Math.abs(baseValue ?? 1);
  if (unit === 'frequency') return (depth / 100) * Math.abs(baseValue || 440);
  return depth;
}

/** The schema default of a component attribute (undefined if none) */
export function schemaDefault(type, attr) {
  return COMPONENT_SCHEMAS[type]?.attributes?.[attr]?.default;
}

/** The component as it is in the store now (by name), else as built */
export function currentComponent(store, component) {
  return (component && store.getComponent(component.name)) || component;
}

/** Numeric reader for a component's attributes: live, schema-defaulted */
function reader(store, component, scopeKey) {
  return (attr, fallback = schemaDefault(component.type, attr)) => {
    const now = currentComponent(store, component);
    return resolveNumeric(store, now.attributes[attr], scopeKey, fallback);
  };
}

// ---------------------------------------------------------------------------
// MODULATORS (lfo, noise, envelope) — connect to a target AudioParam
// ---------------------------------------------------------------------------

function buildLfo(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const rateOf = () => Math.max(0.01, num('rate'));
  const depthOf = () => num('depth');
  const wave = resolveAttr(store, component.attributes.wave, scopeKey).value || schemaDefault('lfo', 'wave');

  const lfo = ctx.createOscillator();
  lfo.type = wave;
  lfo.frequency.value = rateOf();
  const links = connectionTracker(ctx, depthOf);
  let started = false;

  return {
    connect(param, unit, baseValue, when, amount = 1) {
      lfo.connect(links.add(param, unit, baseValue, amount));
      if (!started) { lfo.start(when); started = true; }
    },
    // Live update while the note sounds (a knob moved a variable)
    refresh() {
      const rate = rateOf();
      if (Math.abs(rate - lfo.frequency.value) > 1e-6) smoothSet(ctx, lfo.frequency, rate);
      links.refresh();
    },
    release() {},
    stop(at) {
      try { lfo.stop(at); } catch (e) { /* already stopped */ }
    },
    dispose() {
      this.stop(ctx.currentTime);
      links.dispose();
      try { lfo.disconnect(); } catch (e) { /* fine */ }
    },
  };
}

/**
 * Depth gains for each param a modulator drives, re-scalable live.
 * `baseValue` may be a function: a filter's cutoff can itself move, and
 * a percentage depth follows it.
 */
function connectionTracker(ctx, depthOf) {
  const links = [];
  const baseOf = (b) => (typeof b === 'function' ? b() : b);
  return {
    add(param, unit, baseValue, amount) {
      const depthGain = ctx.createGain();
      depthGain.gain.value = depthForUnit(unit, depthOf(), baseOf(baseValue)) * amount;
      depthGain.connect(param);
      links.push({ depthGain, unit, baseValue, amount });
      return depthGain;
    },
    refresh() {
      const depth = depthOf();
      for (const { depthGain, unit, baseValue, amount } of links) {
        const target = depthForUnit(unit, depth, baseOf(baseValue)) * amount;
        if (Math.abs(target - depthGain.gain.value) > 1e-6) smoothSet(ctx, depthGain.gain, target);
      }
    },
    dispose() {
      for (const { depthGain } of links) {
        try { depthGain.disconnect(); } catch (e) { /* fine */ }
      }
    },
  };
}

function buildNoise(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const playbackOf = () => Math.max(0.01, num('rate')) / NOISE_BASE_RATE;
  const depthOf = () => num('depth');

  const source = ctx.createBufferSource();
  source.buffer = getSharedNoiseBuffer(ctx);
  source.loop = true;
  source.playbackRate.value = playbackOf();
  const links = connectionTracker(ctx, depthOf);
  let started = false;

  return {
    connect(param, unit, baseValue, when, amount = 1) {
      source.connect(links.add(param, unit, baseValue, amount));
      // Each voice starts at its own random point in the (seamless) loop,
      // so a chord's notes drift independently
      if (!started) {
        const duration = source.buffer.duration || (source.buffer.length / ctx.sampleRate);
        source.start(when, Math.random() * duration);
        started = true;
      }
    },
    refresh() {
      const playback = playbackOf();
      if (Math.abs(playback - source.playbackRate.value) > 1e-6) smoothSet(ctx, source.playbackRate, playback);
      links.refresh();
    },
    release() {},
    stop(at) {
      try { source.stop(at); } catch (e) { /* already stopped */ }
    },
    dispose() {
      this.stop(ctx.currentTime);
      links.dispose();
      try { source.disconnect(); } catch (e) { /* fine */ }
    },
  };
}

function buildEnvelopeModulator(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const attack = num('attack') / 1000;
  const decay = num('decay') / 1000;
  const sustain = num('sustain') / 100;
  const depthOf = () => num('depth');

  // ConstantSource carries the 0..1 envelope shape; a gain node scales it
  // to the target unit. The shape's timing is fixed at note-on; its depth
  // follows the document live.
  const shape = ctx.createConstantSource();
  shape.offset.value = 0;
  const tracker = new EnvelopeTracker(shape.offset);
  const links = connectionTracker(ctx, depthOf);
  let started = false;

  return {
    connect(param, unit, baseValue, when, amount = 1) {
      shape.connect(links.add(param, unit, baseValue, amount));
      if (!started) {
        shape.start(when);
        scheduleADS(tracker, { attack, decay, sustain }, when);
        started = true;
      }
    },
    refresh() {
      links.refresh();
    },
    release(when) {
      return tracker.release(when, num('release') / 1000);
    },
    stop(at) {
      try { shape.stop(at); } catch (e) { /* already stopped */ }
    },
    dispose() {
      this.stop(ctx.currentTime);
      links.dispose();
      try { shape.disconnect(); } catch (e) { /* fine */ }
    },
  };
}

// ---------------------------------------------------------------------------
// PROCESSORS (filters, compressor, effects) — audio in, audio out
// ---------------------------------------------------------------------------
// A builder returns { input, output, nodes, params, paramScale?, update?,
// tail? }. createProcessor wraps it with modulation, refresh and teardown.

function buildFilter(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const filter = ctx.createBiquadFilter();
  filter.type = component.type; // lowpass | highpass | bandpass | notch
  filter.frequency.value = num('frequency');
  filter.Q.value = num('resonance');
  return {
    input: filter,
    output: filter,
    nodes: [filter],
    params: { frequency: filter.frequency, resonance: filter.Q },
  };
}

function buildCompressor(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = num('threshold');
  comp.ratio.value = num('ratio');
  comp.knee.value = num('knee');
  comp.attack.value = num('attack');
  comp.release.value = num('release');
  return {
    input: comp,
    output: comp,
    nodes: [comp],
    params: {
      threshold: comp.threshold,
      ratio: comp.ratio,
      knee: comp.knee,
      attack: comp.attack,
      release: comp.release,
    },
  };
}

/**
 * Wet/dry facade: one "param" that fans out to the wet and dry gains so
 * live mix updates stay a single bound attribute. Implements the subset
 * of the AudioParam interface that smoothSet/cancelAndHold use.
 */
function mixParam(wetGain, dryGain) {
  return {
    get value() { return wetGain.gain.value; },
    setValueAtTime(v, t) {
      wetGain.gain.setValueAtTime(v, t);
      dryGain.gain.setValueAtTime(1 - v, t);
    },
    setTargetAtTime(v, t, tc) {
      wetGain.gain.setTargetAtTime(v, t, tc);
      dryGain.gain.setTargetAtTime(1 - v, t, tc);
    },
    cancelScheduledValues(t) {
      wetGain.gain.cancelScheduledValues(t);
      dryGain.gain.cancelScheduledValues(t);
    },
  };
}

/** Shell for wet/dry effects: input -> dry -> output, input -> (chain) -> wet -> output */
function wetDryShell(ctx, mixPercent) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const mix = Math.max(0, Math.min(1, mixPercent / 100));
  dry.gain.value = 1 - mix;
  wet.gain.value = mix;
  input.connect(dry);
  dry.connect(output);
  wet.connect(output);
  return { input, output, dry, wet, nodes: [input, output, dry, wet] };
}

/**
 * A node that can be regenerated in place (a reverb's impulse response, a
 * distortion's curve): the new one fades in while the old one fades out,
 * so an edit is heard without a click and the old tail rings on briefly.
 */
function swappable(ctx, input, output, make) {
  const add = (fadeIn) => {
    const node = make();
    const gain = ctx.createGain();
    input.connect(node);
    node.connect(gain);
    gain.connect(output);
    if (fadeIn) {
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(1, t + SWAP_FADE);
    }
    return { node, gain };
  };
  let current = add(false);
  return {
    swap() {
      const old = current;
      const t = ctx.currentTime;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(old.gain.gain.value, t);
      old.gain.gain.linearRampToValueAtTime(0, t + SWAP_FADE);
      current = add(true);
      setTimeout(() => {
        try { input.disconnect(old.node); } catch (e) { /* fine */ }
        try { old.node.disconnect(); old.gain.disconnect(); } catch (e) { /* fine */ }
      }, (SWAP_FADE * 1000) + 60);
    },
    get node() { return current.node; },
    dispose() {
      for (const n of [current.node, current.gain]) {
        try { n.disconnect(); } catch (e) { /* fine */ }
      }
    },
  };
}

function buildDelay(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const shell = wetDryShell(ctx, num('mix'));
  const delay = ctx.createDelay(2.0);
  delay.delayTime.value = Math.min(2, Math.max(0.001, num('time') / 1000));
  const feedbackGain = ctx.createGain();
  feedbackGain.gain.value = Math.min(0.95, num('feedback') / 100);

  shell.input.connect(delay);
  delay.connect(feedbackGain);
  feedbackGain.connect(delay);
  delay.connect(shell.wet);

  return {
    input: shell.input,
    output: shell.output,
    nodes: [...shell.nodes, delay, feedbackGain],
    params: {
      time: delay.delayTime, // NOTE: bound value is in seconds; text is ms
      feedback: feedbackGain.gain,
      mix: mixParam(shell.wet, shell.dry),
    },
    // Live param refresh needs unit conversion
    paramScale: { time: 1 / 1000, feedback: 1 / 100, mix: 1 / 100 },
    // Until the echoes fall below -60 dB
    tail() {
      const time = Math.min(2, Math.max(0.001, num('time') / 1000));
      const feedback = Math.min(0.95, Math.max(0, num('feedback') / 100));
      const repeats = feedback > 0.001 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) : 1;
      return Math.min(10, time * (repeats + 1));
    },
  };
}

/** Exponentially decaying noise impulse response */
function makeImpulseResponse(ctx, decaySeconds) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * decaySeconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.5);
    }
  }
  return buffer;
}

function buildReverb(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const decayOf = () => Math.max(0.01, num('decay') / 1000);
  const shell = wetDryShell(ctx, num('mix'));
  let decay = decayOf();
  const room = swappable(ctx, shell.input, shell.wet, () => {
    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulseResponse(ctx, decay);
    return convolver;
  });

  return {
    input: shell.input,
    output: shell.output,
    nodes: shell.nodes,
    params: { mix: mixParam(shell.wet, shell.dry) },
    paramScale: { mix: 1 / 100 },
    // A new decay needs a new impulse response: regenerate in place
    update() {
      const next = decayOf();
      if (Math.abs(next - decay) < 1e-6) return;
      decay = next;
      room.swap();
    },
    tail: () => decay,
    dispose: () => room.dispose(),
  };
}

function distortionCurve(amount) {
  const k = amount * 4;
  const samples = 1024;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function buildDistortion(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const shell = wetDryShell(ctx, num('mix'));
  let amount = num('amount');
  const drive = swappable(ctx, shell.input, shell.wet, () => {
    const shaper = ctx.createWaveShaper();
    shaper.curve = distortionCurve(amount);
    shaper.oversample = '2x';
    return shaper;
  });

  return {
    input: shell.input,
    output: shell.output,
    nodes: shell.nodes,
    params: { mix: mixParam(shell.wet, shell.dry) },
    paramScale: { mix: 1 / 100 },
    // A new amount needs a new curve: regenerate in place
    update() {
      const next = num('amount');
      if (next === amount) return;
      amount = next;
      drive.swap();
    },
    dispose: () => drive.dispose(),
  };
}

function buildPan(ctx, store, component, scopeKey) {
  const num = reader(store, component, scopeKey);
  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, num('position') / 100));
  return {
    input: panner,
    output: panner,
    nodes: [panner],
    params: { position: panner.pan },
    paramScale: { position: 1 / 100 },
  };
}

const MODULATOR_BUILDERS = {
  lfo: buildLfo,
  noise: buildNoise,
  envelope: buildEnvelopeModulator,
};

const PROCESSOR_BUILDERS = {
  lowpass: buildFilter,
  highpass: buildFilter,
  bandpass: buildFilter,
  notch: buildFilter,
  compressor: buildCompressor,
  delay: buildDelay,
  reverb: buildReverb,
  distortion: buildDistortion,
  pan: buildPan,
};

export function createModulator(ctx, store, component, scopeKey) {
  const build = MODULATOR_BUILDERS[component.type];
  if (!build) {
    console.warn(`No modulator builder for component type "${component.type}"`);
    return null;
  }
  return build(ctx, store, component, scopeKey);
}

/**
 * Modulation lines under a component's attributes, as the schema allows
 * them: [{ attr, ref, unit }]
 */
function modulationsOf(component) {
  const schema = COMPONENT_SCHEMAS[component.type];
  const found = [];
  for (const [attr, value] of Object.entries(component.attributes || {})) {
    const attrSchema = schema?.attributes?.[attr];
    const ref = value && typeof value === 'object' && !value.type ? value.modulation : null;
    if (!ref || ref.type !== 'component_ref' || !attrSchema?.acceptsModulation) continue;
    found.push({ attr, ref, unit: attrSchema.modulationUnit || 'percentage' });
  }
  return found;
}

/**
 * What a built processor can't follow live: its type and its modulation
 * wiring. When this changes the processor must be built again.
 */
export function processorSignature(component) {
  if (!component) return '';
  const mods = modulationsOf(component).map(({ attr, ref }) => `${attr}<${ref.value}*${ref.amount ?? 1}`);
  return [component.type, component.name, ...mods].join('|');
}

/**
 * Build a processor: audio in, audio out, with any modulation written
 * under its attributes (an LFO breathing a filter's cutoff, an envelope
 * sweeping it per note). `when` starts the modulators.
 *
 * The result: { input, output, params, signature, refresh(), release(when),
 * stop(at), tail(), dispose() }.
 */
export function createProcessor(ctx, store, component, scopeKey, { when = ctx.currentTime } = {}) {
  const build = PROCESSOR_BUILDERS[component.type];
  if (!build) {
    console.warn(`No processor builder for component type "${component.type}"`);
    return null;
  }
  const built = build(ctx, store, component, scopeKey);
  const modulators = [];

  for (const { attr, ref, unit } of modulationsOf(component)) {
    const param = built.params?.[attr];
    const source = store.getComponent(ref.value);
    if (!param || !source) continue;
    const modulator = createModulator(ctx, store, source, scopeKey);
    if (!modulator) continue;
    const scale = built.paramScale?.[attr] ?? 1;
    const baseOf = () => resolveNumeric(store, currentComponent(store, component).attributes[attr],
      scopeKey, schemaDefault(component.type, attr)) * scale;
    modulator.connect(param, unit, baseOf, when, Number.isFinite(ref.amount) ? ref.amount : 1);
    modulators.push(modulator);
  }

  const processor = {
    ...built,
    modulators,
    signature: processorSignature(component),
    /** Follow the document: glide params, regenerate what can't glide */
    refresh() {
      const now = currentComponent(store, component);
      for (const [attrName, param] of Object.entries(built.params || {})) {
        const scale = built.paramScale?.[attrName] ?? 1;
        const raw = resolveNumeric(store, now.attributes[attrName], scopeKey, param.value / scale);
        const target = raw * scale;
        if (Math.abs(target - param.value) > 1e-6) smoothSet(ctx, param, target);
      }
      if (built.update) built.update();
      for (const modulator of modulators) if (modulator.refresh) modulator.refresh();
    },
    release(at) {
      for (const modulator of modulators) if (modulator.release) modulator.release(at);
    },
    stop(at) {
      for (const modulator of modulators) modulator.stop(at);
    },
    tail() {
      return built.tail ? built.tail() : 0;
    },
    dispose() {
      for (const modulator of modulators) {
        if (modulator.dispose) modulator.dispose();
        else modulator.stop(ctx.currentTime);
      }
      if (built.dispose) built.dispose();
      for (const node of built.nodes || []) {
        try { node.disconnect(); } catch (e) { /* already disconnected */ }
      }
    },
  };
  return processor;
}

export function roleOf(componentType) {
  return COMPONENT_SCHEMAS[componentType]?.role || null;
}

/** Whether a processor type rings on after its input stops (delay, reverb) */
export function ringsOut(componentType) {
  return !!COMPONENT_SCHEMAS[componentType]?.ringsOut;
}

/**
 * The output limiter (`limiter on` under master): a fast, hard-kneed
 * compressor that only acts near full scale.
 */
export function createLimiter(ctx) {
  const threshold = -2;
  const ratio = 20;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = threshold;
  comp.knee.value = 0;
  comp.ratio.value = ratio;
  comp.attack.value = 0.002;
  comp.release.value = 0.1;
  // Browsers add makeup gain of (1 / full-range gain)^0.6; take it back
  // out so playing below the threshold is left exactly as it was
  const fullRangeGain = Math.pow(10, (threshold - threshold / ratio) / 20);
  const unity = ctx.createGain();
  unity.gain.value = Math.pow(fullRangeGain, 0.6);
  comp.connect(unity);
  return {
    input: comp,
    output: unity,
    params: {},
    signature: 'limiter',
    latency: 0.006, // the compressor's lookahead
    refresh() {},
    release() {},
    stop() {},
    tail: () => 0,
    dispose() {
      for (const node of [comp, unity]) {
        try { node.disconnect(); } catch (e) { /* fine */ }
      }
    },
  };
}
