import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import { SVFilter, FDNReverb, Drive, kernel } from '../src/engine/dsp/kernel.js';
import { SOURCE_HASH } from '../src/engine/dsp/kernel.wasm.js';
import { dspSourceHash } from '../scripts/dsp-hash.mjs';

const SR = 48000;

function noise(n, seed = 7) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = (seed / 2147483647) * 2 - 1;
  }
  return out;
}

describe('the Rust kernel', () => {
  it('is built from the Rust sources as they are now (run npm run build:dsp)', () => {
    expect(SOURCE_HASH).toBe(dspSourceHash(join(__dirname, '..', 'dsp')));
  });

  it('needs nothing from the page to run', () => {
    expect(typeof kernel().filter_new).toBe('function');
    expect(kernel().memory).toBeInstanceOf(WebAssembly.Memory);
  });

  it('filters a block as it filters sample by sample, cutoff moving each sample', () => {
    const n = 1000; // more than one internal block
    const x = noise(n);
    const freq = new Float32Array(n).map((_, i) => 200 + 5000 * (i / n));
    const res = new Float32Array([6]);
    const block = new SVFilter(SR, 'lowpass');
    const out = new Float32Array(n);
    block.process(x, out, freq, res);
    const single = new SVFilter(SR, 'lowpass');
    for (let i = 0; i < n; i++) {
      single.tune(Math.fround(freq[i]), 6);
      expect(out[i]).toBeCloseTo(single.tick(x[i]), 5);
    }
  });

  it('runs the room and the drive in blocks as sample by sample', () => {
    const n = 700;
    const x = noise(n);
    const room = new FDNReverb(SR);
    const outL = new Float32Array(n);
    const outR = new Float32Array(n);
    const peak = room.process(x, null, outL, outR, 2);
    const one = new FDNReverb(SR);
    one.setDecay(2);
    const o = [0, 0];
    let worst = 0;
    for (let i = 0; i < n; i++) {
      one.tick(x[i], x[i], o);
      expect(outL[i]).toBeCloseTo(o[0], 5);
      expect(outR[i]).toBeCloseTo(o[1], 5);
      worst = Math.max(worst, Math.abs(o[0]) + Math.abs(o[1]));
    }
    expect(peak).toBeCloseTo(worst, 4);

    const drive = new Drive();
    const driven = new Float32Array(n);
    drive.process(x, driven, 60);
    const d1 = new Drive();
    for (let i = 0; i < n; i++) expect(driven[i]).toBeCloseTo(d1.tick(x[i], 60), 5);
  });

  it.each([176400, 192000])('keeps the early reflections independent of modulation at %i Hz', rate => {
    // No delay line should answer in the first 30 ms, even at full sway.
    const impulse = new Float32Array(rate * 0.03);
    impulse[0] = 1;
    function early(wait) {
      const room = new FDNReverb(rate);
      const right = new Float32Array(impulse.length);
      room.process(null, null, new Float32Array(Math.round(rate * wait)), null, 1.5);
      room.process(null, impulse, new Float32Array(impulse.length), right, 1.5);
      room.free();
      return right;
    }
    const start = early(0);
    const crest = early(0.25 / 0.31); // quarter turn of the 0.31 Hz modulation
    expect(start.some(x => x !== 0)).toBe(true);
    expect(Math.max(...crest.map((x, i) => Math.abs(x - start[i])))).toBe(0);
  });

  it('a room with no input rings out to silence', () => {
    const room = new FDNReverb(SR);
    const block = new Float32Array(128);
    room.process(new Float32Array(128).fill(0.5), null, block, null, 0.3);
    let peak = 1;
    for (let i = 0; i < 200; i++) peak = room.process(null, null, block, null, 0.3);
    expect(peak).toBeLessThan(1e-5);
  });

  it('gives its memory back: thousands of notes leave the module the same size', () => {
    for (let i = 0; i < 200; i++) new SVFilter(SR).free();
    const before = kernel().memory.buffer.byteLength;
    for (let i = 0; i < 5000; i++) {
      const f = new SVFilter(SR);
      const d = new Drive();
      f.free();
      d.free();
      f.free(); // a second free is harmless
    }
    expect(kernel().memory.buffer.byteLength).toBe(before);
  });
});

describe('the worklet processors', () => {
  const registered = {};

  beforeAll(async () => {
    globalThis.sampleRate = SR;
    globalThis.AudioWorkletProcessor = class {
      constructor() { this.port = { onmessage: null }; }
    };
    globalThis.registerProcessor = (name, cls) => { registered[name] = cls; };
    await import('../src/engine/dsp/worklet.js?processors');
  });

  const block = (fill) => new Float32Array(128).fill(fill);

  it('registers the filter, the room and the drive', () => {
    expect(Object.keys(registered).sort()).toEqual(['clarity-drive', 'clarity-filter', 'clarity-reverb']);
  });

  it('the filter passes DC on both channels, idles without input, and ends when told to stop', () => {
    const p = new registered['clarity-filter']({ processorOptions: { mode: 'lowpass' } });
    const out = [[block(0), block(0)]];
    let alive;
    for (let i = 0; i < 40; i++) {
      alive = p.process([[block(0.5), block(-0.5)]], out, { frequency: new Float32Array([1000]), resonance: new Float32Array([0]) });
    }
    expect(alive).toBe(true);
    expect(out[0][0][127]).toBeCloseTo(0.5, 3);
    expect(out[0][1][127]).toBeCloseTo(-0.5, 3);
    // No input is silence between notes, not the end (a master filter waits)
    expect(p.process([[]], out, { frequency: new Float32Array([1000]), resonance: new Float32Array([0]) })).toBe(true);
    p.port.onmessage({ data: { stop: true } });
    expect(p.process([[]], out, { frequency: new Float32Array([1000]), resonance: new Float32Array([0]) })).toBe(false);
    expect(p.filters.length).toBe(0);
  });

  it('a mode message changes the filter', () => {
    const p = new registered['clarity-filter']({ processorOptions: { mode: 'lowpass' } });
    p.port.onmessage({ data: { mode: 'highpass' } });
    const out = [[block(0)]];
    for (let i = 0; i < 40; i++) p.process([[block(0.5)]], out, { frequency: new Float32Array([1000]), resonance: new Float32Array([0]) });
    expect(Math.abs(out[0][0][127])).toBeLessThan(0.01);
  });

  it('the room answers an impulse in stereo, waits through silence, and ends when told to stop', () => {
    const p = new registered['clarity-reverb']();
    const impulse = block(0); impulse[0] = 1;
    const out = [[block(0), block(0)]];
    p.process([[impulse]], out, { decay: [0.2] });
    let energy = 0;
    for (let i = 0; i < 10; i++) {
      p.process([[block(0)]], out, { decay: [0.2] });
      for (const ch of out[0]) for (const v of ch) energy += v * v;
    }
    expect(energy).toBeGreaterThan(0);
    let alive = true;
    for (let i = 0; i < 2000 && alive; i++) alive = p.process([[]], out, { decay: [0.2] });
    expect(alive).toBe(true);
    p.port.onmessage({ data: { stop: true } });
    expect(p.process([[]], out, { decay: [0.2] })).toBe(false);
    expect(p.reverb).toBe(null);
  });

  it('the drive shapes and stops', () => {
    const p = new registered['clarity-drive']();
    const out = [[block(0)]];
    for (let i = 0; i < 4; i++) p.process([[block(0.3)]], out, { amount: [50] });
    expect(out[0][0][127]).toBeGreaterThan(0.3);
    p.port.onmessage({ data: { stop: true } });
    expect(p.process([[block(0.3)]], out, { amount: [50] })).toBe(false);
  });
});
