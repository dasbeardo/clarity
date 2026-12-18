import { describe, expect, it } from 'vitest';
import { numberFieldLift } from '../src/ui/compact.js';

describe('Sequencer fields above the phone keyboard', () => {
  const visible = { scale: 1, offsetTop: 0, height: 389 };

  it('clears the keyboard accessory bar and restores the normal layout on dismissal', () => {
    const shift = numberFieldLift(471, visible, 699);
    expect(shift).toBe(102);
    expect(numberFieldLift(471, { ...visible, height: 699 }, 699)).toBe(0);
    expect(numberFieldLift(250, visible, 699)).toBe(0);
  });

  it('honors Safari panning, leaves pinch zoom alone and limits the lift on short screens', () => {
    expect(numberFieldLift(471, { ...visible, offsetTop: 76 }, 699)).toBe(26);
    expect(numberFieldLift(471, { ...visible, scale: 1.5 }, 699)).toBe(0);
    expect(numberFieldLift(900, visible, 699)).toBe(310);
  });
});
