import { describe, expect, it } from 'vitest';
import { createTake, linesFor, placeNote } from '../src/ui/loop-recorder.js';
import { Parser } from '../src/dsl/parser.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import * as schemas from '../src/dsl/schemas.js';

schemas.initializeChordValues();
const timing = { origin: 1, seconds: 0.25, length: 8 };

describe('Recording in time', () => {
  it('places a note on its nearest step with how late or early it was, and its length', () => {
    expect(placeNote(1.3, 1.8, timing)).toEqual({ step: 1, late: expect.closeTo(0.2), duration: expect.closeTo(2) });
    // Just before the loop comes round: the first step, early.
    expect(placeNote(2.95, 3.1, timing)).toMatchObject({ step: 0, late: expect.closeTo(-0.2) });
    // A second pass lands in the same loop.
    expect(placeNote(3.5, 3.75, timing).step).toBe(2);
  });

  it('writes notes pressed together as a named chord, and others note by note', () => {
    const lines = linesFor([
      { midi: 60, pitch: 'c4', on: 1, off: 1.5, velocity: 100 },
      { midi: 64, pitch: 'e4', on: 1.01, off: 1.5, velocity: 90 },
      { midi: 67, pitch: 'g4', on: 1.02, off: 1.45, velocity: 80 },
      { midi: 62, pitch: 'd4', on: 1.75, off: 2, velocity: 50 },
      { midi: 66, pitch: 'f#4', on: 1.76, off: 2, velocity: 50 },
    ], timing);
    expect(lines).toEqual([
      'note c4 chord major at 1 for 2 velocity 100',
      'note d4 at 4 for 1 velocity 50',
      'note f#4 at 4 late 0.04 for 0.96 velocity 50',
    ]);
  });

  it('keeps a held note for the next pass, and what it writes parses back', () => {
    const take = createTake(timing);
    take.press('a', { midi: 60, pitch: 'c4', on: 1.26, velocity: 70 });
    take.press('b', { midi: 64, pitch: 'e4', on: 1.5, velocity: 70 });
    take.release('a', 1.5);
    expect(take.take(2.9)).toEqual(['note c4 at 2 late 0.04 for 0.96 velocity 70']);
    const rest = take.take(3.2, true);
    expect(rest).toEqual(['note e4 at 3 for 6.8 velocity 70']);
    const parsed = new Parser(schemas, new InstanceStore()).parse('loop t\n  length 8\n  ' + rest[0]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.loop.events[0]).toMatchObject({ start: 2, duration: 6.8, velocity: 70, placed: true });
  });
});
