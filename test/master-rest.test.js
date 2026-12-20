import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Exercise the actual processor callbacks. A GainNode between the keyboard
// and the master effects can deliver zero channels between two notes.
// A false return lets the browser retire the processor permanently.
const processors = new Map();
const rate = 48000;
const block = 128;

beforeAll(async () => {
  vi.stubGlobal('sampleRate', rate);
  vi.stubGlobal('AudioWorkletProcessor', class { port = {}; });
  vi.stubGlobal('registerProcessor', (name, ctor) => processors.set(name, ctor));
  await import('../src/engine/dsp/worklet.js');
});
afterAll(() => vi.unstubAllGlobals());

describe('master processors between notes', () => {
  for (const kind of ['filter', 'drive', 'reverb']) {
    it(`keeps ${kind} available until explicitly stopped`, () => {
      const Processor = processors.get('clarity-' + kind);
      const fx = new Processor();
      const params = Object.fromEntries(Processor.parameterDescriptors.map(
        ({ name, defaultValue }) => [name, Float32Array.of(defaultValue)],
      ));
      const out = new Float32Array(block);
      function render(input) {
        out.fill(0);
        return fx.process([input], [[out]], params);
      }
      function strike() {
        const note = new Float32Array(block);
        note[0] = 0.5;
        let peak = 0;
        for (let i = 0; i < 40; i++) {
          expect(render([note])).toBe(true);
          for (const sample of out) peak = Math.max(peak, Math.abs(sample));
          note[0] = 0;
        }
        expect(peak).toBeGreaterThan(0.001);
      }
      expect(render([])).toBe(true);
      strike();
      for (let i = 0; i < 4 * rate / block; i++) {
        if (!render([])) throw new Error('Retired during a rest at block ' + i);
      }
      expect(out.every(sample => Math.abs(sample) < 1e-5)).toBe(true);
      strike();
      fx.port.onmessage({ data: { stop: true } });
      expect(render([])).toBe(false);
    });
  }
});
