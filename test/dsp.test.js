import { describe, it, expect } from 'vitest';
import { SVFilter, FDNReverb, Drive, driveCurve, resonanceToQ, softClip } from '../src/engine/dsp/worklet.js';

const SR = 48000;

/** Steady-state gain of a filter for a sine at `freq` */
function gainAt(filter, freq, seconds = 0.25) {
  const n = Math.floor(SR * seconds);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const y = filter.tick(Math.sin((2 * Math.PI * freq * i) / SR));
    if (i > n / 2) peak = Math.max(peak, Math.abs(y));
  }
  return peak;
}

function lowpass(freq, res = 0) {
  const f = new SVFilter(SR, 'lowpass');
  f.tune(freq, res);
  return f;
}

describe('the filter', () => {
  it('passes the low end and cuts the top at 12 dB an octave', () => {
    expect(gainAt(lowpass(1000), 50)).toBeCloseTo(1, 1);
    // Two octaves above: about -24 dB
    const g = gainAt(lowpass(1000), 4000);
    expect(g).toBeLessThan(0.08);
    expect(g).toBeGreaterThan(0.04);
  });

  it('peaks at the cutoff as resonance rises', () => {
    expect(gainAt(lowpass(1000, 0), 1000)).toBeCloseTo(1, 1);
    expect(gainAt(lowpass(1000, 12), 1000)).toBeGreaterThan(3);
  });

  it('reads resonance as Web Audio does: dB for lowpass, Q for bandpass', () => {
    expect(resonanceToQ('lowpass', 20)).toBeCloseTo(10, 5);
    expect(resonanceToQ('bandpass', 4)).toBe(4);
  });

  it('highpass, bandpass and notch do what they say', () => {
    const hp = new SVFilter(SR, 'highpass'); hp.tune(1000, 0);
    expect(gainAt(hp, 50)).toBeLessThan(0.01);
    expect(gainAt(hp, 10000)).toBeCloseTo(1, 1);
    const bp = new SVFilter(SR, 'bandpass'); bp.tune(1000, 2);
    expect(gainAt(bp, 1000)).toBeCloseTo(1, 1);
    expect(gainAt(bp, 100)).toBeLessThan(0.1);
    const notch = new SVFilter(SR, 'notch'); notch.tune(1000, 2);
    expect(gainAt(notch, 1000)).toBeLessThan(0.05);
    expect(gainAt(notch, 100)).toBeGreaterThan(0.9);
  });

  it('stays stable and bounded under wild sweeps at full resonance', () => {
    const f = new SVFilter(SR, 'lowpass');
    let worst = 0;
    for (let i = 0; i < SR * 2; i++) {
      f.tune(20 + 19000 * (0.5 + 0.5 * Math.sin(i / 37)), 20);
      const y = f.tick(Math.sign(Math.sin(i / 11)) * 2);
      expect(Number.isFinite(y)).toBe(true);
      worst = Math.max(worst, Math.abs(y));
    }
    expect(worst).toBeLessThan(60);
  });

  it('saturates softly: small signals linear, large ones rounded', () => {
    expect(softClip(0.01)).toBeCloseTo(0.01, 4);
    expect(softClip(10)).toBe(1);
    expect(softClip(-1)).toBeCloseTo(-Math.tanh(1), 1);
  });
});

describe('the reverb', () => {
  /** Energy of the impulse response in 50 ms windows */
  function decayCurve(seconds) {
    const r = new FDNReverb(SR);
    r.setDecay(seconds);
    const out = new Float32Array(2);
    const win = SR / 20;
    const windows = [];
    let acc = 0;
    let left = 0;
    let right = 0;
    let cross = 0;
    for (let i = 0; i < SR * seconds * 1.5; i++) {
      r.tick(i === 0 ? 1 : 0, i === 0 ? 1 : 0, out);
      acc += out[0] * out[0] + out[1] * out[1];
      left += out[0] * out[0];
      right += out[1] * out[1];
      cross += out[0] * out[1];
      if ((i + 1) % win === 0) { windows.push(acc); acc = 0; }
    }
    return { windows, correlation: cross / Math.sqrt(left * right) };
  }

  it('falls 60 dB in about the decay time', () => {
    for (const t of [0.8, 2]) {
      const { windows } = decayCurve(t);
      const db = windows.map(e => 10 * Math.log10(e + 1e-30));
      // Fit the slope between 100 ms and 70% of the decay time
      const from = 2;
      const to = Math.floor(t * 20 * 0.7);
      const slope = (db[to] - db[from]) / ((to - from) / 20); // dB per second
      const rt60 = -60 / slope;
      expect(rt60).toBeGreaterThan(t * 0.7);
      expect(rt60).toBeLessThan(t * 1.4);
    }
  });

  it('left and right are different rooms, not one copied', () => {
    const { correlation } = decayCurve(1.5);
    expect(Math.abs(correlation)).toBeLessThan(0.3);
  });

  it('keeps the oldest modulated sample at 192 kHz', () => {
    const room = new FDNReverb(192000);
    const delay = room.lengths[1] + room.modDepth;
    // A descending ramp gives each sample its age, even between samples.
    const line = room.lines[1];
    for (let age = Math.ceil(delay); age > 0; age--) line.push(age);
    expect(line.read(delay - 1)).toBeCloseTo(delay, 3);
  });

  it('stays bounded at the longest decay with steady noise', () => {
    const r = new FDNReverb(SR);
    r.setDecay(8);
    const out = new Float32Array(2);
    let worst = 0;
    let seed = 1;
    for (let i = 0; i < SR * 10; i++) {
      seed = (seed * 16807) % 2147483647;
      const x = (seed / 2147483647) * 2 - 1;
      r.tick(x * 0.5, x * 0.5, out);
      worst = Math.max(worst, Math.abs(out[0]), Math.abs(out[1]));
    }
    expect(Number.isFinite(worst)).toBe(true);
    expect(worst).toBeLessThan(20);
  });
});

describe('the distortion', () => {
  /** Magnitude of one DFT bin of a signal */
  function bin(signal, freq) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < signal.length; i++) {
      re += signal[i] * Math.cos((2 * Math.PI * freq * i) / SR);
      im -= signal[i] * Math.sin((2 * Math.PI * freq * i) / SR);
    }
    return Math.hypot(re, im) / signal.length;
  }

  it('follows the language curve on a low tone', () => {
    const d = new Drive();
    const n = SR / 10;
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const x = 0.8 * Math.sin((2 * Math.PI * 50 * i) / SR);
      const y = d.tick(x, 40);
      // Compare steady peaks, independent of the oversampling delay.
      if (i > 200) worst = Math.max(worst, Math.abs(y));
    }
    expect(worst).toBeCloseTo(driveCurve(0.8, 40), 1);
  });

  it('aliases far less than the plain curve on a high, hard-driven tone', () => {
    // A 5 kHz sine driven hard makes harmonics at 15, 25, 35 kHz...; above
    // Nyquist those fold back to 23 and 13 kHz (35 -> 13 kHz, 25 -> 23 kHz)
    const n = SR / 4;
    const plain = new Float32Array(n);
    const over = new Float32Array(n);
    const d = new Drive();
    for (let i = 0; i < n; i++) {
      const x = Math.sin((2 * Math.PI * 5000 * i) / SR);
      plain[i] = driveCurve(x, 100);
      over[i] = d.tick(x, 100);
    }
    const aliasPlain = bin(plain, 13000) + bin(plain, 23000);
    const aliasOver = bin(over, 13000) + bin(over, 23000);
    expect(aliasOver).toBeLessThan(aliasPlain / 4);
    // ...while the wanted harmonic is kept
    expect(bin(over, 15000)).toBeGreaterThan(bin(plain, 15000) * 0.5);
  });
});
