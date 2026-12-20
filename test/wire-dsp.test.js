import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wasm = new WebAssembly.Module(readFileSync(new URL('../src/engine/wire/wire.wasm', import.meta.url)));
const synth = () => new WebAssembly.Instance(wasm).exports;
const rate = 48000;
const single = [41, 68, 0, 0];

function strike(w, slot = 0, settings = single, velocity = 99 / 127, midi = 69, hz = rate) {
  w.strike(slot, hz, midi, velocity, ...settings, 101);
}

// The live host shares one Wasm instance. Copy each short block before
// rendering a different slot. The right channel always begins at 128.
function play(w, frames, { slot = 0, held = 1, cents = 0, damp = 0, pair = 0 } = {}) {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    const n = Math.min(128, frames - i);
    const offset = w.render(slot, n, held, cents, damp, pair);
    const samples = new Float32Array(w.memory.buffer, offset, 256);
    left.set(samples.subarray(0, n), i);
    right.set(samples.subarray(128, 128 + n), i);
  }
  return [left, right];
}

const peak = x => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
const rms = x => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const difference = (a, b) => a.map((v, i) => v - b[i]);

// Measure a frequency directly. The overtones can add extra zero crossings.
function energy(signal, hz) {
  let re = 0, im = 0;
  for (let i = 0; i < signal.length; i++) {
    const phase = 2 * Math.PI * i * hz / rate;
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / signal.length);
    re += signal[i] * window * Math.cos(phase);
    im += signal[i] * window * Math.sin(phase);
  }
  return re * re + im * im;
}

describe('Wire · dry instrument', () => {
  // The original First Light offline study, A4 at velocity 99, seed 101.
  // Alternate L and R after applying the live gain, in millionths.
  it.each([
    [[74, 31, 76, 0], [5758, 2350, 106470, 84215, 51764, -57498, -38051, -1676, 199]],
    [[13, 78, 48, 14], [25044, 9657, 68700, 25539, 26512, -131465, -121622, 17265, 12764]],
    [[41, 68, 8, 86], [13089, 4661, 74797, 106440, 52595, -151862, -123891, 22609, 36908]],
  ])('preserves the study at %j', (settings, expected) => {
    const w = synth();
    strike(w, 0, settings);
    const output = play(w, 19201, { damp: settings[2], pair: settings[3] });
    [7, 56, 129, 467, 910, 2713, 5003, 10579, 19200].forEach((index, i) => {
      expect(Math.abs(output[i % 2][index] * 1e6 - expected[i])).toBeLessThan(1);
    });
  });

  it.each([44100, 48000, 96000])('stays finite at every control corner at %i Hz', hz => {
    const w = synth();
    for (const midi of [24, 48, 60, 72, 96, 108]) {
      for (let mask = 0; mask < 16; mask++) {
        const settings = [1, 2, 4, 8].map(bit => mask & bit ? 100 : 0);
        strike(w, 0, settings, 1, midi, hz);
        for (const channel of play(w, Math.round(hz * .024), { damp: settings[2], pair: settings[3] })) {
          const level = peak(channel);
          expect(level).toBeGreaterThan(.01);
          expect(level).toBeLessThan(1);
        }
      }
    }
  });

  it('changes both the energy and brightness of the strike with velocity', () => {
    const w = synth();
    const onset = velocity => {
      strike(w, 0, single, velocity);
      return play(w, 2880)[0];
    };
    const edge = x => rms(difference(x.slice(1), x)) / rms(x);
    const soft = onset(.23), loud = onset(.92);
    expect(peak(onset(0))).toBe(0);
    expect(rms(loud)).toBeGreaterThan(rms(soft) * 3);
    expect(edge(loud)).toBeGreaterThan(edge(soft) * 1.1);
  });

  it('bends a ringing A4 up a whole tone without restriking', () => {
    const w = synth();
    strike(w);
    const before = play(w, rate / 4)[0];
    const after = play(w, rate / 4, { cents: 200 })[0];
    const b = 440 * 2 ** (2 / 12);
    expect(energy(before, 440)).toBeGreaterThan(100 * energy(before, b));
    expect(energy(after, b)).toBeGreaterThan(100 * energy(after, 440));
    expect(Math.abs(after[0] - before.at(-1))).toBeLessThan(.03);
  });

  it('mutes a bent partial above Nyquist and brings it back in tune', () => {
    const w = synth();
    strike(w, 0, single, 1, 120);
    play(w, rate / 8);
    const high = play(w, rate / 8, { cents: 2400 })[0];
    expect(peak(high.subarray(128))).toBeLessThan(.001);
    expect(peak(play(w, rate / 8)[0])).toBeGreaterThan(.01);
  });

  it('opens a second string smoothly, then closes it to dual mono', () => {
    const w = synth();
    strike(w);
    expect(peak(difference(...play(w, 7133)))).toBe(0);
    const opening = difference(...play(w, 12000, { pair: 100 }));
    expect(Math.abs(opening[0])).toBeLessThan(.001);
    expect(rms(opening.subarray(5000))).toBeGreaterThan(.005);
    const closing = difference(...play(w, 12000));
    expect(peak(closing.subarray(10000))).toBe(0);
  });

  it('damps a held note independently and never restores lost energy', () => {
    const w = synth();
    strike(w, 0);
    strike(w, 1);
    play(w, 7243);
    play(w, 7243, { slot: 1 });
    const stopped = play(w, rate / 2, { damp: 100 })[0];
    const ringing = play(w, rate / 2, { slot: 1 })[0];
    expect(Math.abs(stopped[0] - ringing[0])).toBeLessThan(.001);
    expect(peak(ringing.slice(-128))).toBeGreaterThan(.02);
    expect(peak(stopped.slice(-128))).toBeLessThan(.001);
    expect(peak(play(w, 2400)[0])).toBeLessThan(.001);
  });

  it('uses fixed memory, independent gates and exact split frames on all 32 slots', () => {
    const w = synth();
    const memory = w.memory.buffer;
    for (let slot = 0; slot < 32; slot++) strike(w, slot);
    const reference = play(w, 128)[0];
    expect(peak(reference)).toBeGreaterThan(.01);
    for (let slot = 1; slot < 32; slot++) {
      const part = play(w, slot, { slot })[0];
      expect(part).toEqual(reference.slice(0, slot));
      expect(play(w, 128 - slot, { slot })[0]).toEqual(reference.slice(slot));
    }
    const release = play(w, 120000, { slot: 31, held: 0 })[0];
    expect(peak(release.slice(0, 200))).toBeGreaterThan(.01);
    expect(peak(release.slice(-200))).toBeLessThan(.00001);
    expect(peak(play(w, 200)[0])).toBeGreaterThan(.01);
    strike(w, 31);
    expect(play(w, 128, { slot: 31 })[0]).toEqual(reference);
    expect(w.memory.buffer).toBe(memory);
    expect(() => w.memory.grow(1)).toThrow(RangeError);
  });
});
