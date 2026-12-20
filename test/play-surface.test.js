import { describe, it, expect } from 'vitest';
import { barMarks } from '../src/ui/play-surface.js';
import { padName } from '../src/ui/fourths.js';

describe('playing surface', () => {
  it('uses one ruler for the same four bars at different step sizes', () => {
    const marks = barMarks({ length: 64, step: 1/16 });
    expect(marks).toEqual(barMarks({ length: 16, step: 1/4 }));
    expect(marks).toHaveLength(16);
    expect(marks.filter(x => x.label).map(x => [x.at, x.label])).toEqual([
      [0, 1], [.25, 2], [.5, 3], [.75, 4],
    ]);
  });

  it('labels only real bar starts and thins long and partial phrases', () => {
    expect(barMarks(null)).toEqual([]);
    expect(barMarks({ length: 0, step: .5 })).toEqual([]);
    const short = barMarks({ length: 5, step: 1/4 });
    expect(short.at(-1)).toEqual({ at: .8, label: 2 });
    const long = barMarks({ length: 512, step: 1/4 });
    expect(long.length).toBeLessThanOrEqual(24);
    expect(long.every(m => m.at < 1)).toBe(true);
  });

  it('keeps octave and accidental spellings identical between the pads and held pitches', () => {
    expect([48, 49, 51, 56, 58, 60].map(padName)).toEqual(['C3', 'C♯3', 'E♭3', 'A♭3', 'B♭3', 'C4']);
  });
});
