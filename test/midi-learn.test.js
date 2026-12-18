import { it, expect } from 'vitest';
import { createMidiLearn } from '../src/ui/midi-learn.js';

it('listens explicitly and leaves sustain and channel mode alone', () => {
  const learn = createMidiLearn();
  expect(learn.capture(74, 50, 'a', 1)).toBe(false);
  learn.arm();
  for (const number of [64, 120, 121, 123, 127]) {
    expect(learn.capture(number, 127, 'a', 1)).toBe(false);
  }
  expect(learn.listening).toBe(true);
  expect(learn.capture(0, 0, 'a', 1)).toBe(true);
  expect(learn.listening).toBe(false);
  expect(learn.gesture).toEqual({ number: 0, raw: 0, port: 'a', channel: 1 });
});

it('reserves only the chosen CC and remembers the last movement on its original input', () => {
  const learn = createMidiLearn();
  learn.arm();
  learn.capture(74, 5, 'a', 1);
  expect(learn.capture(74, 21, 'a', 1)).toBe(true);
  expect(learn.capture(74, 32, 'b', 1)).toBe(true);
  expect(learn.capture(74, 48, 'a', 2)).toBe(true);
  expect(learn.capture(33, 79, 'a', 1)).toBe(false);
  expect(learn.gesture).toEqual({ number: 74, raw: 21, port: 'a', channel: 1 });
});

it('forgets the hardware position on manual entry, clear and re-arm', () => {
  const learn = createMidiLearn();
  learn.arm();
  learn.capture(20, 91, 'a', 0);
  learn.type(21);
  expect(learn.gesture).toBeNull();
  expect(learn.capture(20, 80, 'a', 0)).toBe(false);
  expect(learn.capture(21, 80, 'a', 0)).toBe(true);
  expect(learn.gesture).toBeNull();
  learn.type(null);
  expect(learn.capture(21, 30, 'a', 0)).toBe(false);
  learn.arm();
  learn.capture(21, 7, 'a', 0);
  learn.arm();
  expect(learn.gesture).toBeNull();
});
