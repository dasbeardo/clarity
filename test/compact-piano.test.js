import { describe, expect, it } from 'vitest';
import { pianoPages } from '../src/ui/compact.js';
import { keyToNote } from '../src/ui/key-layout.js';

describe('Touch piano', () => {
  const pages = pianoPages();
  const pitches = notes => notes.map(note => keyToNote[note.key]);

  it('places the sharps between the correct naturals in each full octave', () => {
    for (const [i, start] of [48, 60, 72].entries()) {
      const notes = pages[i];
      expect(pitches(notes)).toEqual(Array.from({ length: 13 }, (_, j) => start + j));
      expect(notes.filter(n => n.shape === 'natural').map(n => n.column)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(notes.filter(n => n.shape === 'sharp').map(n => n.column)).toEqual([1, 2, 4, 5, 6]);
    }
  });

  it('keeps all forty original inputs, including every number key in order on the last page', () => {
    const keys = pages.flat().map(n => n.key);
    expect(new Set(keys)).toEqual(new Set(Object.keys(keyToNote)));
    expect(new Set(keys).size).toBe(40);
    const top = pages.at(-1);
    expect(top.map(n => n.key).join('')).toBe('op1234567890');
    expect(top.at(-1)).toMatchObject({ key: '0', shape: 'edge', column: 7 });
  });
});
