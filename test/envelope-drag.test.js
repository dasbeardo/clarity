import { describe, it, expect } from 'vitest';
import { envelopePoints, envelopeHandle, envelopeDrag } from '../src/ui/envelope-shape.js';

const W = 240, H = 64;
const values = { attack: 100, decay: 200, sustain: 50, release: 500 };

describe('dragging the envelope drawing', () => {
  it('picks the corner under the pointer', () => {
    const pts = envelopePoints(values, W, H);
    expect(envelopeHandle(values, ...pts[1], W, H)).toBe('attack');
    expect(envelopeHandle(values, ...pts[2], W, H)).toBe('decay');
    expect(envelopeHandle(values, ...pts[4], W, H)).toBe('release');
    expect(envelopeHandle(values, (pts[2][0] + pts[3][0]) / 2, pts[2][1], W, H)).toBe('sustain');
  });

  it('turns a move across into milliseconds on the scale the drag began on', () => {
    // 1.5 s across 78% of 240 units: 30 units is about 240 ms
    expect(envelopeDrag('release', values, 30, H, W, H).release).toBe(500 + Math.round(30 / (W * 0.78 / 1500)));
    expect(envelopeDrag('attack', values, -1000, 0, W, H).attack).toBe(0);
  });

  it('sets the sustain from the height, held between 0 and 100', () => {
    expect(envelopeDrag('sustain', values, 0, H / 4, W, H)).toEqual({ sustain: 75 });
    expect(envelopeDrag('sustain', values, 0, -50, W, H)).toEqual({ sustain: 100 });
    expect(envelopeDrag('decay', values, 0, H, W, H)).toEqual({ decay: 200, sustain: 0 });
  });
});
