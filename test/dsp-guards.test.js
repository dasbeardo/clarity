import { describe, it, expect } from 'vitest';
import { SVFilter, FDNReverb, Drive } from '../src/engine/dsp/kernel.js';

const SR = 48000;
// A filter and a drive over 256 samples of noise, from the kernel at a733ec8
const REFERENCE_SUM = 7.782223535440919;

function noise(n, seed = 7) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = (seed / 2147483647) * 2 - 1;
  }
  return out;
}

describe.each([NaN, Infinity, -Infinity])('one bad sample (%s)', bad => {
  const note = i => 0.5 * Math.sin(2 * Math.PI * 440 * i / SR);
  const sounds = out => out.every(Number.isFinite) && out.some(v => Math.abs(v) > 0.01);

  it.each(['lowpass', 'highpass', 'bandpass', 'notch'])('does not stay in a %s filter', mode => {
    const filter = new SVFilter(SR, mode);
    filter.tune(1000, 6);
    expect(Number.isFinite(filter.tick(bad))).toBe(true);
    expect(sounds(Array.from({ length: 480 }, (_, i) => filter.tick(note(i))))).toBe(true);
    // and through a block, as the worklet calls it
    const input = Float32Array.from({ length: 128 }, (_, i) => note(i));
    input[5] = bad;
    const out = new Float32Array(128);
    filter.process(input, out, Float32Array.of(1000), Float32Array.of(6));
    expect(sounds(Array.from(out))).toBe(true);
    filter.free();
  });

  it('does not stay in the drive, as a sample or as its amount', () => {
    const drive = new Drive();
    expect(Number.isFinite(drive.tick(bad, 60))).toBe(true);
    expect(Number.isFinite(drive.tick(0.5, bad))).toBe(true);
    expect(sounds(Array.from({ length: 480 }, (_, i) => drive.tick(note(i), 60)))).toBe(true);
    drive.free();
  });

  it('never enters the room, which has no pause to clear it in', () => {
    const room = new FDNReverb(SR);
    const input = Float32Array.from({ length: 128 }, (_, i) => note(i));
    input[5] = bad;
    const [left, right] = [new Float32Array(128), new Float32Array(128)];
    room.process(input, null, left, right, 1.5);
    for (let i = 0; i < 400; i++) room.process(null, null, left, right, 1.5);
    expect(left.every(Number.isFinite) && right.every(Number.isFinite)).toBe(true);
    room.process(input.fill(0.5), null, left, right, 1.5);
    for (let i = 0; i < 40; i++) room.process(null, null, left, right, 1.5);
    expect(sounds(Array.from(left)) && sounds(Array.from(right))).toBe(true);
    room.free();
  });
});

it('an input too large to carry is held to a size the filter recovers from', () => {
  const filter = new SVFilter(SR, 'lowpass');
  filter.tune(1000, 6);
  for (let i = 0; i < 8; i++) expect(Number.isFinite(filter.tick(1e308))).toBe(true);
  const out = Array.from({ length: 4800 }, (_, i) => filter.tick(0.5 * Math.sin(2 * Math.PI * 440 * i / SR)));
  expect(out.every(Number.isFinite)).toBe(true);
  expect(Math.max(...out.slice(2400).map(Math.abs))).toBeLessThan(1);
  filter.free();
});

it('the guards leave ordinary sound exactly as it was', () => {
  // Checked against the kernel before the guards were added
  const x = noise(256);
  const filter = new SVFilter(SR, 'lowpass');
  filter.tune(1200, 6);
  const drive = new Drive();
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += filter.tick(x[i]) + drive.tick(x[i], 60);
  filter.free();
  drive.free();
  expect(sum).toBeCloseTo(REFERENCE_SUM, 9);
});
