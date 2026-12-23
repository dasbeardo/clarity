/**
 * A recording stand-in for an AudioContext: every node remembers what it
 * connects to, every param the automation scheduled on it, every source its
 * start/stop calls. Enough to test the engine's graph and scheduling
 * without audio.
 */
export function fakeParam(value = 0, name = 'param') {
  const param = {
    name,
    value,
    events: [],
    setValueAtTime(v, t) { param.events.push(['set', v, t]); return param; },
    linearRampToValueAtTime(v, t) { param.events.push(['ramp', v, t]); return param; },
    exponentialRampToValueAtTime(v, t) { param.events.push(['exp', v, t]); return param; },
    setTargetAtTime(v, t, tc) { param.events.push(['target', v, t, tc]); return param; },
    cancelScheduledValues(t) { param.events.push(['cancel', t]); return param; },
    cancelAndHoldAtTime(t) { param.events.push(['hold', t]); return param; },
    /** The last target the automation was heading for */
    get lastTarget() {
      const e = [...param.events].reverse().find(ev => ev[0] !== 'cancel' && ev[0] !== 'hold');
      return e ? e[1] : param.value;
    },
  };
  return param;
}

export function fakeContext({ sampleRate = 48000 } = {}) {
  const ctx = {
    currentTime: 0,
    sampleRate,
    state: 'running',
    created: [], // every node, in creation order
    resume: () => Promise.resolve(),
  };

  const node = (kind, extra = {}) => {
    const n = {
      kind,
      connections: [],
      disconnected: false,
      connect(target) { n.connections.push(target); return target; },
      disconnect(target) {
        if (target === undefined) { n.connections = []; n.disconnected = true; }
        else n.connections = n.connections.filter(c => c !== target);
      },
      ...extra,
    };
    ctx.created.push(n);
    return n;
  };
  const source = (kind, extra = {}) => {
    const n = node(kind, {
      starts: [],
      stops: [],
      onended: null,
      start(when = 0, offset) { n.starts.push(offset === undefined ? [when] : [when, offset]); },
      stop(when = 0) { n.stops.push(when); },
      ...extra,
    });
    return n;
  };

  ctx.destination = node('destination');
  ctx._fakeNode = node; // for installFakeWorklet
  ctx.createGain = () => node('gain', { gain: fakeParam(1, 'gain') });
  ctx.createOscillator = () => {
    const osc = source('oscillator', {
      type: 'sine', frequency: fakeParam(440, 'frequency'), detune: fakeParam(0, 'detune'),
      periodicWave: null,
      setPeriodicWave(wave) { osc.periodicWave = wave; osc.type = 'custom'; },
    });
    return osc;
  };
  ctx.createPeriodicWave = (real, imag, options = {}) => ({ kind: 'periodicwave', real, imag, options });
  ctx.createConstantSource = () => source('constant', { offset: fakeParam(1, 'offset') });
  ctx.createBufferSource = () => source('buffer', {
    buffer: null, loop: false, playbackRate: fakeParam(1, 'playbackRate'), detune: fakeParam(0, 'detune'),
  });
  ctx.createBiquadFilter = () => node('biquad', {
    type: 'lowpass', frequency: fakeParam(350, 'frequency'), Q: fakeParam(1, 'Q'), detune: fakeParam(0, 'detune'),
  });
  ctx.createDynamicsCompressor = () => node('compressor', {
    threshold: fakeParam(-24), ratio: fakeParam(12), knee: fakeParam(30),
    attack: fakeParam(0.003), release: fakeParam(0.25),
  });
  ctx.createDelay = () => node('delay', { delayTime: fakeParam(0, 'delayTime') });
  ctx.createConvolver = () => node('convolver', { buffer: null });
  ctx.createWaveShaper = () => node('waveshaper', { curve: null, oversample: 'none' });
  ctx.createStereoPanner = () => node('panner', { pan: fakeParam(0, 'pan') });
  ctx.createBuffer = (channels, length, rate) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: (c) => data[c] };
  };

  ctx.nodesOf = (kind) => ctx.created.filter(n => n.kind === kind);
  return ctx;
}

/** A transport whose queue the test fires by hand */
export function manualTransport(ctx) {
  const queue = [];
  return {
    queue,
    schedule(when, fn) { const e = { when, fn }; queue.push(e); return e; },
    cancel(e) { const i = queue.indexOf(e); if (i >= 0) queue.splice(i, 1); },
    /** Fire the earliest pending event (as the real transport would) */
    fireNext() {
      queue.sort((a, b) => a.when - b.when);
      const e = queue.shift();
      if (e) e.fn(e.when);
      return e;
    },
  };
}

/**
 * A stand-in AudioWorkletNode (the new engine's processors): a recording
 * node with the processor's name, its params as fake AudioParams, and the
 * messages posted to it. Returns a function that removes it again.
 */
export function installFakeWorklet() {
  const before = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = function FakeWorkletNode(ctx, name, options = {}) {
    const parameters = new Map(
      Object.entries(options.parameterData || {}).map(([k, v]) => [k, fakeParam(v, k)]),
    );
    const port = { messages: [], postMessage(m) { port.messages.push(m); } };
    return ctx._fakeNode(`worklet:${name}`, { name, parameters, port, options });
  };
  return () => { globalThis.AudioWorkletNode = before; };
}
