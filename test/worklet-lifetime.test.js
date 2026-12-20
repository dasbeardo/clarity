import { describe, it, expect, beforeAll } from 'vitest';

// The processors as the audio thread runs them: registered by name, fed
// 128-sample blocks, ended only when process() returns false.
const processors = new Map();

beforeAll(async () => {
  globalThis.sampleRate = 48000;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null }; } };
  globalThis.registerProcessor = (name, cls) => processors.set(name, cls);
  await import('../src/engine/dsp/worklet.js');
});

const block = () => new Float32Array(128);
const make = (name, mode) => {
  const node = new (processors.get(name))({ processorOptions: { mode } });
  return node;
};
const params = {
  'clarity-filter': { frequency: Float32Array.of(800), resonance: Float32Array.of(1) },
  'clarity-reverb': { decay: Float32Array.of(1.5) },
  'clarity-drive': { amount: Float32Array.of(25) },
};

describe('a block that fails is one silent block, not the end of the processor', () => {
  for (const name of ['clarity-filter', 'clarity-reverb', 'clarity-drive']) {
    it(`${name} restarts clean and says so once`, () => {
      const node = make(name, 'lowpass');
      const sent = [];
      node.port.postMessage = message => sent.push(message);
      const sound = [[block().fill(0.5), block().fill(0.5)]];
      const run = () => {
        const out = [[block().fill(9), block().fill(9)]];
        expect(node.process(sound, out, params[name])).toBe(true);
        return out[0];
      };
      let before = run();
      for (let i = 0; i < 40; i++) before = run(); // past the room's pre-delay
      expect(before[0].some(v => v !== 0)).toBe(true);
      // Break the Rust state under it, as a trap in the kernel would
      const state = node.reverb ?? node.filters?.[0] ?? node.drives[0];
      for (let failures = 0; failures < 2; failures++) {
        const live = node.reverb ?? node.filters?.[0] ?? node.drives[0];
        live.process = () => { throw new Error('unreachable'); };
        expect(run().every(channel => channel.every(v => v === 0))).toBe(true);
        let after = run();
        for (let i = 0; i < 40; i++) after = run(); // past the room's pre-delay
        expect(after[0].some(v => v !== 0)).toBe(true);
        expect(after[0].every(Number.isFinite)).toBe(true);
      }
      expect(node.reverb ?? node.filters?.[0] ?? node.drives[0]).not.toBe(state);
      expect(sent).toEqual([{ error: 'unreachable' }]);
      node.port.onmessage({ data: { stop: true } });
      expect(node.process([[]], [[block(), block()]], params[name])).toBe(false);
    });
  }
});

describe('a failure while a tail drains ends the tail, not the processor', () => {
  for (const name of ['clarity-filter', 'clarity-drive']) {
    it(`${name} goes quiet, idles, and plays the next note`, () => {
      const node = make(name, 'lowpass');
      const sound = [[block().fill(0.5), block().fill(0.5)]];
      const run = input => {
        const out = [[block().fill(9), block().fill(9)]];
        expect(node.process(input, out, params[name])).toBe(true);
        return out[0];
      };
      run(sound);
      // No input now: it is draining what the note left behind
      (node.filters?.[0] ?? node.drives[0]).process = () => { throw new Error('unreachable'); };
      expect(run([[]]).every(channel => channel.every(v => v === 0))).toBe(true);
      // With its state gone there is nothing left to drain: the block is left alone
      expect(run([[]])[0][0]).toBe(9);
      const next = run(sound);
      expect(next[0].some(v => v !== 0) && next[0].every(Number.isFinite)).toBe(true);
    });
  }
});

describe('worklet processors stay alive until told to stop', () => {
  for (const name of ['clarity-filter', 'clarity-reverb', 'clarity-drive']) {
    it(`${name} keeps running through long silence between notes`, () => {
      const node = make(name, 'lowpass');
      const sound = [[block().fill(0.5), block().fill(0.5)]];
      const out = () => [[block(), block()]];
      expect(node.process(sound, out(), params[name])).toBe(true);
      // Ten seconds with nothing coming in (no input channels at all)
      for (let i = 0; i < 48000 * 10 / 128; i++) {
        expect(node.process([[]], out(), params[name])).toBe(true);
      }
      // The next note still gets through
      const after = out();
      expect(node.process(sound, after, params[name])).toBe(true);
      expect(after[0].some(v => v !== 0)).toBe(true);
      // Told to stop, it ends
      node.port.onmessage({ data: { stop: true } });
      expect(node.process([[]], out(), params[name])).toBe(false);
    });
  }
});

describe('disconnected sources leave no frozen history', () => {
  for (const name of ['clarity-filter', 'clarity-drive']) {
    const controls = name === 'clarity-filter'
      ? { frequency: Float32Array.of(55), resonance: Float32Array.of(20) }
      : params[name];
    const run = (node, input, channels = 2) => {
      const out = Array.from({ length: channels }, block);
      node.process([input], [out], controls);
      return out;
    };
    const hit = block();
    hit[127] = 0.5;

    it(`${name} drains in time, on the original side, even with no input channels`, () => {
      const actual = make(name);
      const control = make(name);
      for (const node of [actual, control]) run(node, [block(), hit]);
      const first = run(actual, []);
      expect(first[0].every(v => v === 0)).toBe(true);
      expect(first[1].some(v => v !== 0)).toBe(true);
      expect(first).toEqual(run(control, [block()]));
      let error = 0;
      for (let i = 0; i < 750; i++) {
        const absent = run(actual, [])[1];
        const silent = run(control, [block()])[1];
        for (let j = 0; j < 128; j++) error = Math.max(error, Math.abs(absent[j] - silent[j]));
      }
      expect(error).toBeLessThan(1e-7);
      const resumed = run(actual, [block()]);
      expect(resumed.every(ch => ch.every(v => v === 0))).toBe(true);
    });

    it(`${name} cannot replay a retired right channel when stereo returns`, () => {
      const node = make(name);
      run(node, [block(), hit]);
      run(node, [block()], 1);
      expect(run(node, [block(), block()])[1].every(v => v === 0)).toBe(true);
    });
  }
});
