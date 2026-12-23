// Key mode (CL-55): master `key d minor`, the number keys play the key's chords
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { fakeContext } from './helpers/fake-audio.js';
import { parseKey, stepChord, snapToKey, keyModeNote, currentKey, rootName } from '../src/dsl/scales.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function parse(doc) {
  const store = new InstanceStore();
  const result = new Parser(SCHEMAS, store).parse(doc);
  return { store, result };
}

const chordsOf = (text) => {
  const key = parseKey(text);
  return [1, 2, 3, 4, 5, 6, 7].map(d => {
    const s = stepChord(key, d);
    return s && `${rootName(key, s.offset)} ${s.chord} ${s.numeral}`;
  });
};

describe('the chords of a key', () => {
  it('d minor: Dm, E°, F, Gm, Am, Bb, C', () => {
    expect(chordsOf('d minor')).toEqual([
      'd minor i', 'e diminished ii°', 'f major III', 'g minor iv',
      'a minor v', 'a# major VI', 'c major VII',
    ]);
  });
  it('c major: I ii iii IV V vi vii°', () => {
    expect(chordsOf('c major').map(c => c.split(' ').at(-1)))
      .toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']);
  });
  it('each mode stacks thirds from its own tones', () => {
    expect(chordsOf('d dorian')[3]).toBe('g major IV');
    expect(chordsOf('e phrygian')[1]).toBe('f major II');
    expect(chordsOf('f lydian')[1]).toBe('g major II');
    expect(chordsOf('g mixolydian')[6]).toBe('f major VII');
    expect(chordsOf('b locrian')[0]).toBe('b diminished i°');
  });
  it('harmonic minor has a major V and an augmented III', () => {
    const c = chordsOf('a harmonic minor');
    expect(c[4]).toBe('e major V');
    expect(c[2]).toBe('c augmented III+');
  });
  it('a pentatonic has five steps, with its parent scale chords', () => {
    expect(chordsOf('c major pentatonic')).toEqual([
      'c major I', 'd minor ii', 'e minor iii', 'g major V', 'a minor vi', null, null,
    ]);
    expect(chordsOf('a minor pentatonic').slice(0, 5)).toEqual([
      'a minor i', 'c major III', 'd minor iv', 'e minor v', 'g major VII',
    ]);
  });
  it('key 8 is V7', () => {
    const n = keyModeNote(parseKey('d minor'), 8);
    expect(n).toMatchObject({ chord: 'dominant7', numeral: 'V7', label: 'a dominant7' });
  });
  it('flats are understood; nonsense is not a key', () => {
    expect(parseKey('bb major')).toMatchObject({ tonic: 10, name: 'a# major' });
    expect(parseKey('h minor')).toBeNull();
    expect(parseKey('d')).toBeNull();
  });
  it('a number key sounds its root at the tonic octave, moved by the octave keys', () => {
    const key = parseKey('d minor');
    expect(keyModeNote(key, 1).midi).toBe(50); // d3
    expect(keyModeNote(key, 7).midi).toBe(60); // c4, above the tonic
    expect(keyModeNote(key, 1, 1).midi).toBe(62);
  });
});

describe('snap', () => {
  it('moves notes outside the key to the nearest one in it', () => {
    const key = parseKey('c major');
    expect(snapToKey(61, key)).toBe(60); // c# -> c (a tie goes down)
    expect(snapToKey(66, key)).toBe(65); // f# -> f
    expect(snapToKey(64, key)).toBe(64);
    expect(snapToKey(63, parseKey('d minor'))).toBe(62); // d# -> d
  });
});

describe('the key in the document', () => {
  const doc = [
    'master', '  key d minor', '  snap on',
    'key 9', '  key g major',
    'key 1', '  chord minor7',
  ].join('\n');

  it('master key and snap parse cleanly', () => {
    const { store, result } = parse(doc);
    expect(result.errors ?? []).toEqual([]);
    expect(store.getTriggerAttribute('master', 'key')).toBe('d minor');
    expect(store.getTriggerAttribute('master', 'snap')).toBe('on');
    expect(store.getTriggerAttribute('key_9', 'key')).toBe('g major');
  });

  it('a held section that sets a key changes the key; letting go goes back', () => {
    const { store } = parse(doc);
    const get = (s, a) => store.getTriggerAttribute(s, a);
    expect(currentKey(get, []).name).toBe('d minor');
    expect(currentKey(get, ['key_9']).name).toBe('g major');
    expect(currentKey(get, ['key_9', 'key_1']).name).toBe('g major');
  });

  it('no key: nothing changes', () => {
    const { store } = parse('master\n  chord major');
    expect(currentKey((s, a) => store.getTriggerAttribute(s, a), [])).toBeNull();
  });

  it('a key that is not a key is an error', () => {
    const { result } = parse('master\n  key q minor');
    expect(JSON.stringify(result.errors ?? result)).toMatch(/a note and a scale/);
  });
});

describe('a number key in a key sounds its chord', () => {
  const doc = ['oscillator keys', '  wave triangle', 'master', '  key d minor', '  chord major',
    'key 3', '  mode arp'].join('\n');

  it('the step chord wins over the master chord, through the usual voicing', () => {
    const { store } = parse(doc);
    const engine = new AudioEngine(fakeContext(), store);
    const step = keyModeNote(parseKey('d minor'), 2); // E diminished
    const { notes, label } = engine.chordNotes(step.midi, null, null, step.chord);
    expect(notes.map(n => n - step.midi)).toEqual([0, 3, 6]);
    expect(label).toBe('e diminished');
    // Without its own chord, a note keeps the master chord
    expect(engine.chordNotes(62).label).toBe('d major');
  });

  it('noteOn takes the chord with the key section\'s other lines', () => {
    const { store } = parse(doc);
    const engine = new AudioEngine(fakeContext(), store);
    const step = keyModeNote(parseKey('d minor'), 3); // F major, key 3's mode arp
    const handle = engine.noteOn(step.midi, { keyScope: 'key_3', chord: step.chord });
    expect(handle.label).toBe('f major');
    expect(handle.notes.map(n => n - step.midi)).toEqual([0, 4, 7]);
    handle.off();
  });
});
