import { describe, expect, it } from 'vitest';
import { PRESETS } from '../../src/presets.js';
import {
  asLink,
  beats,
  candidates,
  fromLink,
  fromPart,
  fromTrack,
  initial,
  initialChoices,
  key,
  lift,
  material,
  names,
  parse,
  scoreFor,
  validPair,
} from './score.js';

// Line numbers and pitch spelling are editorial. Everything here affects playback.
function music(track) {
  const { name, instrument, volume, step, length, events } = track;
  return {
    name,
    instrument,
    volume,
    step,
    length,
    events: events.map(({ midi, chord, start, duration, groupLine }) => [
      midi,
      chord,
      start,
      duration,
      groupLine,
    ]),
  };
}
describe('Parts study', () => {
  it('starts from Daybreak, with a stable catalogue for existing links', () => {
    expect(names).toEqual(['tines', 'round', 'reed', 'haze', 'lantern', 'mist']);
    expect(candidates.map((t) => beats(t) / 4)).toEqual([4, 4, 4, 16, 8, 8]);
    const written = PRESETS.find((p) => p.name === 'Daybreak').doc;
    expect(scoreFor(initialChoices()).trim()).toEqual(written.trim());
  });
  it('borrows only the requested material and keeps the receiving mix and role', () => {
    const into = initialChoices()[1];
    const part = { sound: 2, notes: 3, level: 22 };
    expect(lift(into, part, 'sound')).toEqual({ ...into, sound: 2 });
    expect(lift(into, part, 'notes')).toEqual({ ...into, notes: 3 });
    const both = lift(into, part, 'both');
    expect(both).toEqual({ sound: 2, notes: 3, level: 42 });
    expect(material(both, 1)).toMatchObject({
      name: 'chords',
      volume: 42,
      instrument: 'reed',
      length: 16,
      step: 1,
    });
    expect(into).toEqual(fromTrack(5));
  });
  it('keeps just the voices in use, one shared dawn if needed and the destination room', () => {
    const used = scoreFor([fromTrack(4), fromTrack(4)]);
    expect(used.match(/^instrument lantern$/gm)).toHaveLength(1);
    expect(used.match(/^variable dawn/gm)).toHaveLength(1);
    expect(used).not.toMatch(/instrument mist/);
    const native = scoreFor([fromTrack(0), fromTrack(1)]);
    expect(native).not.toMatch(/dawn|kalimba|aurora/);
    expect(native).toContain('modulation strike');
    expect(native).toContain('tempo 92');
    expect(native).toContain('effect room');
    expect(native).toContain('reverb room');
  });
  it('rejects incomplete, out-of-range and ambiguous shares', () => {
    const valid = '0-4-79_5-5-42';
    expect(fromLink(valid)).toEqual([{ sound: 0, notes: 4, level: 79 }, fromTrack(5)]);
    expect(fromPart(key(fromTrack(3)))).toEqual(fromTrack(3));
    for (const bad of [null, '', '0-1-0', '0-6-1', '8-1-1', '0-1-101', '0-1-1.5', '0-1-1+', '0-1-1\n']) {
      expect(fromPart(bad)).toBeNull();
      expect(fromLink(bad + '_5-5-42')).toBeNull();
    }
    expect(fromLink(valid + '_1-1-1')).toBeNull();
    expect(validPair([fromTrack(0)])).toBe(false);
    expect(validPair([{ ...fromTrack(0), notes: '2' }, fromTrack(1)])).toBe(false);
  });
  it('round-trips all 1,296 two-track arrangements through the Clarity parser and share links', () => {
    const combinations = candidates.flatMap((_, sound) => candidates.map((_, notes) => ({ sound, notes })));
    const seen = new Set();
    for (const one of combinations)
      for (const two of combinations) {
        const pair = [
          { ...one, level: 1 },
          { ...two, level: 100 },
        ];
        const fragment = asLink(pair);
        seen.add(fragment);
        expect(fromLink(fragment)).toEqual(pair);
        const text = scoreFor(pair);
        const tracks = parse(text).loop.tracks;
        expect(tracks.map(music)).toEqual(
          pair.map((c, i) =>
            music({
              ...candidates[c.notes],
              name: initial[i].name,
              instrument: names[c.sound],
              volume: c.level,
            }),
          ),
        );
      }
    expect(seen.size).toBe(1296);
  }, 30000);
});
