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
