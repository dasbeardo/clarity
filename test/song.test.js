import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { MAX_SONG_BARS } from '../src/dsl/song.js';

schemas.initializeChordValues();
const store = new InstanceStore();
const parser = new Parser(schemas, store);
const loop = `loop dawn
  track keys
    step 1/16
    note a3 chord minor
  track high-G
    step 1/1
    note g4 for 4
  track bass
    note f2`;

describe('Song score', () => {
  it('reads sections before the loop in quarter beats independent of the track steps', () => {
    const score = `song  # dawn
  2 bars keys high-G

  # add the low end
  1 bar keys high-G bass
\t3 beats high-G # held
  1 beat keys
`;
    const result = parser.parse(score + loop);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.loop.song).toEqual({
      line: 1, endLine: 7, beats: 16,
      sections: [
        { line: 2, start: 0, beats: 8, tracks: ['keys', 'high-G'] },
        { line: 5, start: 8, beats: 4, tracks: ['keys', 'high-G', 'bass'] },
        { line: 6, start: 12, beats: 3, tracks: ['high-G'] },
        { line: 7, start: 15, beats: 1, tracks: ['keys'] },
      ],
    });
    const { sourceMap } = result;
    expect(sourceMap.nodeToLine({ kind: 'song' })).toBe(1);
    expect(sourceMap.nodeToLine({ kind: 'song', attribute: 'section' })).toBe(2);
    expect(sourceMap.lineToNode(4)).toBeNull();
    for (const line of [1, 2, 5, 6, 7]) {
      const node = sourceMap.lineToNode(line);
      expect(node).toMatchObject({ kind: 'song', line });
      expect(sourceMap.nodeToLine(node)).toBe(line);
    }
    expect(sourceMap.lineToNode(8).kind).toBe('loop');
    expect(store.getTriggersByType('note')).toEqual([]);
  });

  it('accepts a song after the tracks, closes instrument scope and resets when removed', () => {
    const result = parser.parse(loop + `
instrument reed
  oscillator wind
song
  1 bars bass
  2 beat keys
master
  tempo 90
oscillator body
  volume 40`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.loop.song.beats).toBe(6);
    expect(result.loopTempo).toBe(90);
    expect(store.nameRegistry.get('body').scope).toBe('global');
    expect(store.nameRegistry.get('wind').scopeKey).toBe('instrument_reed');
    expect(parser.parse(loop).loop).not.toHaveProperty('song');
  });

  it('treats every name literally and lets tracks sit out the entire song', () => {
    const result = parser.parse('song\n  1 beat all song\nloop part\n  track all\n  track song\n  track unused');
    expect(result.errors).toEqual([]);
    expect(result.loop.song.sections[0].tracks).toEqual(['all', 'song']);
  });

  it('limits combined lengths without expanding long sections', () => {
    const full = `song\n  ${MAX_SONG_BARS - 1} bars keys\n  4 beats bass\n`;
    const { loop: { song }, errors } = parser.parse(full + loop);
    expect(errors).toEqual([]);
    expect(song.beats).toBe(MAX_SONG_BARS * 4);
    expect(song.sections).toHaveLength(2);
    expect(parser.parse(full + '  1 beat keys\n' + loop).errors[0]).toMatchObject({ line: 4, message: expect.stringMatching(/Shorten/) });
  });

  it.each([
    ['song', 1, /Add a section/],
    ['song dawn\n  1 bar keys', 1, /own line/],
    ['  song\n    1 bar keys', 1, /left margin/],
    ['song\n1 bar keys', 2, /Indent/],
    ['song\n  1 beat keys\n    2 beats bass', 3, /Align/],
    ['song\n  1 bar keys\nsong\n  2 beats bass', 3, /one song/],
    ['song\n  0 bars keys', 2, /positive/],
    ['song\n  -1 beat keys', 2, /positive/],
    ['song\n  1.5 bars keys', 2, /whole number/],
    ['song\n  9007199254740993 beats bass', 2, /Shorten/],
    ['song\n  1', 2, /bars or beats/],
    ['song\n  1 step keys', 2, /bars or beats/],
    ['song\n  2 beats # missing', 2, /Name the tracks/],
    ['song\n  2 beats keys keys', 2, /"keys" only once/],
    ['song\n  1 bar Keys', 2, /Unknown track "Keys".*keys/],
    ['song\n  1 bar keys all', 2, /Unknown track "all"/],
    ['song\n  1 bar keys\n  2 beats bas', 3, /Unknown track "bas".*bass/],
  ])('points to the invalid section in %s', (song, line, message) => {
    const result = parser.parse(song + '\n' + loop);
    expect(result.success).toBe(false);
    expect(result.errors[0]).toEqual({ line, message: expect.stringMatching(message) });
    expect(result.sourceMap.lineToNode(line)?.kind).toBe('song');
  });

  it.each(['', 'loop flat\n  note c4\n'])('requires named tracks in a loop', suffix => {
    const result = parser.parse('song\n  1 bar keys\n' + suffix);
    expect(result.errors).toEqual([{ line: 1, message: expect.stringMatching(/loop with named tracks/) }]);
  });

  it('rejects a stray section instead of accepting a numeric trigger setting', () => {
    const result = parser.parse('master\n1 bar keys\n' + loop);
    expect(result.errors).toEqual([{ line: 2, message: expect.stringMatching(/under "song"/) }]);
  });
});
