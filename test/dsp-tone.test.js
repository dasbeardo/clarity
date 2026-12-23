import { describe, it, expect } from 'vitest';
import { Tone, Oscillator, kernel } from '../src/engine/dsp/kernel.js';

const SR = 48000;
const one = (v) => new Float32Array([v]);
const controls = (over = {}) => ({
  frequency: one(440), detune: one(0), envelope: one(1), tremolo: one(1), level: one(1),
  cutoff: one(20000), resonance: one(0), ...over,
});

/** Render `blocks` blocks of a tone */
function render(tone, blocks, c = controls()) {
  const out = new Float32Array(128 * blocks);
  const block = new Float32Array(128);
  for (let b = 0; b < blocks; b++) {
    tone.process(c, block);
    out.set(block, b * 128);
  }
  return out;
}

describe('the tone (one oscillator of a note, in Rust)', () => {
  it('plays a sine like the browser does: from zero, rising, at its pitch', () => {
    const out = render(new Tone(SR, 'sine'), 4);
    for (let i = 0; i < out.length; i++) {
      expect(out[i]).toBeCloseTo(Math.sin((2 * Math.PI * 440 * i) / SR), 4);
    }
  });

  it('uses the synth’s half-width pulse in the standalone oscillator', () => {
    const pulse = new Oscillator(SR, 'pulse');
    const square = new Oscillator(SR, 'square');
    try {
      let error = 0;
      for (let i = 0; i < 512; i++) {
        error = Math.max(error, Math.abs(pulse.tick(1173) - square.tick(1173)));
      }
      expect(error).toBeLessThan(1e-9);
    } finally {
      pulse.free();
      square.free();
    }
  });

  it('uses the same default pulse in the offline tone', () => {
    const pulse = new Tone(SR, 'pulse');
    const square = new Tone(SR, 'square');
    try {
      const a = render(pulse, 4);
      const b = render(square, 4);
      expect(a.every((v, i) => Math.abs(v - b[i]) < 1e-6)).toBe(true);
    } finally {
      pulse.free();
      square.free();
    }
  });

  it('multiplies envelope, tremolo and level', () => {
    const out = render(new Tone(SR, 'square'), 2, controls({ envelope: one(0.5), tremolo: one(0.5), level: one(0.8) }));
    expect(Math.abs(out[40])).toBeCloseTo(0.2 / 1.179, 3);
  });

  it('detune is in cents, sample by sample', () => {
    const det = new Float32Array(128).fill(1200);
    const tone = new Tone(SR, 'sine');
    const out = new Float32Array(128);
    tone.process(controls({ detune: det }), out);
    for (let i = 0; i < 128; i++) expect(out[i]).toBeCloseTo(Math.sin((2 * Math.PI * 880 * i) / SR), 3);
  });

  it('is silent before its start and from its stop, within a block', () => {
    const tone = new Tone(SR, 'square');
    const out = new Float32Array(128);
    tone.process(controls(), out, 50, 100);
    expect(out[49]).toBe(0);
    expect(Math.abs(out[53])).toBeCloseTo(1 / 1.179, 2);
    expect(out[100]).toBe(0);
  });

  it('its filter cuts what it should', () => {
    const peak = (filter, cutoff) => {
      const out = render(new Tone(SR, 'sine', filter), 40, controls({ frequency: one(4000), cutoff: one(cutoff) }));
      return Math.max(...out.subarray(2560).map(Math.abs));
    };
    expect(peak(null, 500)).toBeCloseTo(1, 2);
    expect(peak('lowpass', 500)).toBeLessThan(0.03);
    expect(peak('highpass', 500)).toBeGreaterThan(0.95);
  });

  it('band-limited: a sawtooth stays within bounds and has no DC', () => {
    const osc = new Oscillator(SR, 'sawtooth');
    let sum = 0;
    let worst = 0;
    for (let i = 0; i < SR; i++) {
      const y = osc.tick(1000);
      sum += y;
      worst = Math.max(worst, Math.abs(y));
    }
    expect(worst).toBeLessThan(1.1);
    expect(Math.abs(sum / SR)).toBeLessThan(0.01);
  });

  it('gives its memory back', () => {
    for (let i = 0; i < 100; i++) new Tone(SR, 'sawtooth', 'lowpass').free();
    const before = kernel().memory.buffer.byteLength;
    for (let i = 0; i < 3000; i++) new Tone(SR, 'sawtooth', 'lowpass').free();
    expect(kernel().memory.buffer.byteLength).toBe(before);
  });
});
