import { describe, it, expect } from 'vitest';
import { Drive } from '../src/engine/dsp/kernel.js';
import { DRIVE_LATENCY } from '../src/engine/dsp/next.js';

const SR = 48000;

describe('the drive and the clean signal beside it', () => {
  it('the drive is late by a whole number of frames, the same before and after', () => {
    // A tiny impulse stays on the straight part of the curve, so this is
    // the two resampling filters alone
    const drive = new Drive();
    const ir = Array.from({ length: 64 }, (_, i) => drive.tick(i === 0 ? 1e-3 : 0, 0));
    drive.free();
    const peak = ir.reduce((best, v, i) => (Math.abs(v) > Math.abs(ir[best]) ? i : best), 0);
    expect(peak).toBe(DRIVE_LATENCY);
    for (let k = 1; k <= DRIVE_LATENCY; k++) {
      expect(ir[DRIVE_LATENCY - k]).toBeCloseTo(ir[DRIVE_LATENCY + k], 12);
    }
  });

  it('a clean signal held back that long adds to the driven one without a comb', () => {
    // Half clean, half driven, levels matched, in the curve's straight
    // part: the sum should be flat. Unaligned, 2 kHz all but cancels.
    const gain = 1 / 3; // the curve's slope at rest with amount 0
    const level = (hz, hold) => {
      const drive = new Drive();
      const n = 4800;
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const wet = drive.tick(1e-3 * Math.sin(2 * Math.PI * hz * i / SR), 0) / gain;
        const dry = i < hold ? 0 : 1e-3 * Math.sin(2 * Math.PI * hz * (i - hold) / SR);
        if (i > n / 2) peak = Math.max(peak, Math.abs(0.5 * wet + 0.5 * dry));
      }
      drive.free();
      return 20 * Math.log10(peak / 1e-3);
    };
    expect(level(2182, 0)).toBeLessThan(-20);
    for (const hz of [500, 1000, 2182, 4000, 6545, 9001]) {
      expect(Math.abs(level(hz, DRIVE_LATENCY))).toBeLessThan(0.1);
    }
  });
});
