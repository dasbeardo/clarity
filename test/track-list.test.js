import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { PRESETS } from '../src/presets.js';
import { trackContour } from '../src/ui/track-list.js';

schemas.initializeChordValues();

function preset(name) {
  const parser = new Parser(schemas, new InstanceStore());
  const result = parser.parse(PRESETS.find(p => p.name === name).doc);
  expect(result.errors).toEqual([]);
  return result.loop;
}

describe('Track miniatures', () => {
  it('keeps the single G in First Light centered and unbroken over sixteen bars', () => {
    const horizon = preset('First Light').tracks.find(t => t.name === 'horizon');
    const { notes, attacks, bars } = trackContour(horizon);
    expect(notes).toBe('M0 16h16');
    expect(attacks).toBe('');
    expect(bars.match(/M\d+/g)).toEqual(['M2', 'M4', 'M6', 'M8', 'M10', 'M12', 'M14']);
  });

  it('preserves both rests and the descending then rising roots of Daybreak’s chords', () => {
    const sky = preset('Daybreak').tracks.find(t => t.name === 'chords');
    const { notes, strokes } = trackContour(sky);
    const segments = [...notes.matchAll(/M(\d+) (\d+)h(\d+)/g)];
    expect(sky.length).toBe(32);
    expect(strokes.has(sky.events[0])).toBe(false);
    expect(strokes.get(sky.events[1])).toBe(segments[0][0]);
    expect(segments.map(([, start, , width]) => [+start, +width])).toEqual([[2, 6], [8, 8], [16, 8], [24, 7]]);
    const [d, b, g, a] = segments.map(([, , y]) => +y);
    expect(d).toBeLessThan(b);
    expect(b).toBeLessThan(a);
    expect(a).toBeLessThan(g);
  });

  it('separates repeated attacks while joining changes under one held root', () => {
    const { notes, attacks } = trackContour({
      length: 6, step: 1 / 4,
      events: [
        { start: 0, duration: 2, midi: 55, groupLine: 3 },
        { start: 2, duration: 1, midi: 55, groupLine: 3 },
        { start: 3, duration: 1, midi: 55 },
        { start: 4, duration: 1, midi: null },
        { start: 5, duration: 1, midi: 55 },
      ],
    });
    expect(notes).toBe('M0 16h2M2 16h1M3 16h1M5 16h1');
    expect(attacks.match(/M\d+/g)).toEqual(['M3']);
  });

  it('draws no notes for silence and keeps the grid sparse for a long loop', () => {
    const { notes, attacks, bars } = trackContour({
      length: 256, step: 1 / 8, events: [{ start: 0, duration: 256, midi: null }],
    });
    expect(notes).toBe('');
    expect(attacks).toBe('');
    expect(bars.match(/M/g)).toHaveLength(7);
  });

  it('keeps very high and low pitches inside the miniature and treats MIDI 0 as a note', () => {
    const { notes } = trackContour({
      length: 2, step: 1 / 8,
      events: [{ start: 0, duration: 1, midi: 0 }, { start: 1, duration: 1, midi: 127 }],
    });
    expect(notes).toBe('M0 27h1M1 5h1');
  });
});
