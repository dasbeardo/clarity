import { expect, it, vi } from 'vitest';
import { ccAt, ccStep, ccNumber, wireScale } from '../src/ui/cc-scale.js';

it('selects every learnable CC exactly once and steps over sustain', () => {
  const numbers = Array.from({ length: 119 }, (_, i) => ccAt(i / 118));
  expect(numbers).toEqual(Array.from({ length: 120 }, (_, i) => i).filter(n => n !== 64));
  for (const n of numbers) expect(ccNumber(ccStep(n))).toBe(n);
  expect([ccAt(-.1), ccAt(1.2)]).toEqual([0, 119]);
});

it('accepts a drag anywhere on the scale, skips vertical pans and cancels cleanly', () => {
  const select = vi.fn();
  const input = {
    setPointerCapture: vi.fn(),
    getBoundingClientRect: () => ({ left: 30, width: 236 }),
  };
  const marks = { append: vi.fn() };
  const touch = (x, y = 0) => ({ isPrimary: true, pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {} });
  vi.stubGlobal('document', { createElement: () => ({ dataset: {}, style: {} }) });
  try {
    wireScale(input, marks, select);
  } finally {
    vi.unstubAllGlobals();
  }
  input.onpointerdown(touch(102));
  input.onpointermove(touch(104, 18));
  input.onpointercancel();
  input.onpointerup(touch(106, 18));
  expect(select).not.toHaveBeenCalled();
  input.onpointerdown(touch(92));
  input.onpointermove(touch(176));
  expect(select).toHaveBeenLastCalledWith(74);
  input.onpointerup(touch(300));
  expect(select).toHaveBeenLastCalledWith(119);
  input.onpointerdown(touch(30));
  input.onpointerup(touch(30));
  expect(select).toHaveBeenLastCalledWith(0);
  input.valueAsNumber = 64;
  input.oninput();
  expect(select).toHaveBeenLastCalledWith(65);
});
