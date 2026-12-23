import { expect, it } from 'vitest';
import { tapRelease } from '../src/ui/tap.js';

it('lets a touch strike sound even when the audio clock has not advanced', () => {
  expect(tapRelease(2, 2, false)).toBeCloseTo(2.03);
  expect(tapRelease(0, 0, true)).toBeCloseTo(0.35);
});

it('keeps the actual release time of a sustained touch', () => {
  expect(tapRelease(1, 1.2, false)).toBe(1.2);
  expect(tapRelease(1, 2, true)).toBe(2);
});
