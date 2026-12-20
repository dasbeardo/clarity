// An envelope's cards draw its shape (Nick, Dec 20: "can I see in the
// display the shape based on those envelope elements?")
import { describe, it, expect } from 'vitest';
import { envelopePoints } from '../src/ui/envelope-shape.js';

describe('Envelope shape', () => {
  it('rises over the attack, falls to sustain, holds, then releases', () => {
    const [start, peak, sus, held, end] = envelopePoints({ attack: 300, decay: 300, sustain: 50, release: 900 }, 100, 10);
    expect(start).toEqual([0, 10]);
    expect(peak[1]).toBe(0);
    expect(sus[1]).toBe(5);
    expect(held[1]).toBe(5);
    expect(end[1]).toBe(10);
    // one time scale: the release three times the attack's length
    expect((end[0] - held[0]) / peak[0]).toBeCloseTo(3);
  });
  it('keeps short envelopes on the same 1.5 s scale', () => {
    const a = envelopePoints({ attack: 100, decay: 0, sustain: 100, release: 100 }, 100, 10);
    const b = envelopePoints({ attack: 200, decay: 0, sustain: 100, release: 100 }, 100, 10);
    expect(b[1][0]).toBeCloseTo(a[1][0] * 2);
  });
});
