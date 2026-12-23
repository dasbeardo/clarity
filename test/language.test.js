import { describe, it, expect, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { SEED_DOCUMENT } from '../src/seed-document.js';
import { PRESETS } from '../src/presets.js';
import { syntaxMarkdown } from '../src/ui/cheatsheet.js';

initializeChordValues();

let store;
let parser;
beforeEach(() => {
  store = new InstanceStore();
  parser = new Parser(
    { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils },
    store
  );
});

const parse = (lines) => parser.parse(lines.join('\n'));
const value = (attr) => (attr && typeof attr === 'object' && 'modulation' in attr ? attr.value : attr);
const lines = (list) => list.map(d => d.line);

describe('Shipped documents parse clean', () => {
  it('the default document has no errors or warnings', () => {
    const result = parser.parse(SEED_DOCUMENT);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('all 10 starter instruments have no errors or warnings', () => {
    expect(PRESETS).toHaveLength(10);
    for (const preset of PRESETS) {
      const result = parser.parse(preset.doc);
      expect({ name: preset.name, errors: result.errors, warnings: result.warnings })
        .toEqual({ name: preset.name, errors: [], warnings: [] });
    }
  });
});

describe('CL-5: trailing comments', () => {
  it('ignores " # ..." after a value', () => {
    const result = parse([
      'oscillator lead',
      '  wave sine # soft',
      '  volume 30 # half-loud',
    ]);
    expect(result.errors).toEqual([]);
    expect(value(store.getComponent('lead').attributes.wave)).toBe('sine');
    expect(value(store.getComponent('lead').attributes.volume)).toBe(30);
  });

  it('keeps a # inside a value (a CSS colour)', () => {
    const result = parse(['oscillator lead', '  color #ff0000 # red']);
    expect(result.errors).toEqual([]);
    expect(value(store.getComponent('lead').attributes.color)).toBe('#ff0000');
  });

  it('a bare "chord # ..." under a key is an error, not a custom chord', () => {
    const result = parse(['key f', '  chord # the chord to play']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 2, message: expect.stringMatching(/requires a value/) });
    expect(store.getTriggerAttribute('key_f', 'chord')).toBeNull();
  });

  it('every block of the syntax reference parses clean', () => {
    const md = syntaxMarkdown();
    const blocks = [...md.matchAll(/```\n([\s\S]*?)```/g)].map(m => m[1]);
    expect(blocks.length).toBeGreaterThan(20);
    for (const block of blocks) {
      const result = parser.parse(block);
      expect({ block, errors: result.errors, warnings: result.warnings })
        .toEqual({ block, errors: [], warnings: [] });
    }
  });

  it('the syntax reference gives every attribute a value and no trailing descriptions', () => {
    const md = syntaxMarkdown();
    const code = [...md.matchAll(/```\n([\s\S]*?)```/g)].flatMap(m => m[1].split('\n'));
    for (const line of code) {
      // (a loop's bare "rest" is a whole step, and a section's bare
      // "first" turns it on: the lines with no value)
      if (/^\s+[a-z]/.test(line) && !line.trim().startsWith('#') && !['rest', 'first'].includes(line.trim())) {
        expect(line.trim().split(/\s+/).length, line).toBeGreaterThan(1);
      }
    }
    expect(code.filter(l => /\S\s+#\s/.test(l) && !l.trim().startsWith('#'))).toEqual(['  volume 50   # or after a value']);
  });
});

describe('CL-3: master filter, effect and compressor', () => {
  it('resolves a filter and effect declared below master', () => {
    const result = parse([
      'master',
      '  filter lp',
      '  effect echo',
      '',
      'lowpass lp',
      '  frequency 800',
      'delay echo',
      '  time 200',
    ]);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(store.getTriggerAttribute('master', 'filter')).toMatchObject({ type: 'component_ref', value: 'lp', componentType: 'lowpass' });
    expect(store.getTriggerAttribute('master', 'effect')).toMatchObject({ type: 'component_ref', value: 'echo', componentType: 'delay' });
  });

  it('errors on a reference to nothing, on its own line', () => {
    const result = parse(['master', '  filter nowhere', '', 'oscillator lead', '  wave sine']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 2, message: expect.stringMatching(/Nothing is named "nowhere"/) });
    expect(store.getTriggerAttribute('master', 'filter')).toBeNull();
  });

  it('errors on a reference to the wrong kind of component', () => {
    const result = parse(['master', '  effect lead', 'oscillator lead']);
    expect(result.errors[0]).toMatchObject({ line: 2, message: expect.stringMatching(/"lead" is an oscillator/) });
  });

  it('master can use a compressor (an attribute word, not a new component)', () => {
    const result = parse(['master', '  compressor squash', '', 'compressor squash', '  ratio 4']);
    expect(result.errors).toEqual([]);
    expect(store.getTriggerAttribute('master', 'compressor')).toMatchObject({ type: 'component_ref', value: 'squash' });
  });

  it('warns on a filter or effect nothing uses, pointing at master', () => {
    const result = parse(['oscillator lead', '', 'delay d', '  time 100', 'lowpass f']);
    expect(result.warnings.map(w => [w.line, w.message])).toEqual([
      [3, expect.stringMatching(/delay "d" isn't used.*"effect d" under master/)],
      [5, expect.stringMatching(/lowpass "f" isn't used.*"filter f" under master/)],
    ]);
  });

  it('does not warn about processors inside a note or key (they apply per voice)', () => {
    const result = parse(['note c4', '  lowpass damp', '    frequency 300']);
    expect(result.warnings).toEqual([]);
  });

  it('resolves variables declared below where they are used', () => {
    const result = parse(['oscillator lead', '  volume vol', '', 'variable vol = 60']);
    expect(result.errors).toEqual([]);
    expect(value(store.getComponent('lead').attributes.volume)).toEqual({ type: 'variable_ref', value: 'vol' });
  });

  it('resolves the old "pitch vibrato" syntax with the lfo declared later', () => {
    const result = parse(['oscillator lead', '  pitch vibrato', 'lfo vibrato']);
    expect(result.errors).toEqual([]);
    expect(result.warnings[0].message).toMatch(/Deprecated/);
    expect(store.getComponent('lead').attributes.pitch.modulation).toMatchObject({ value: 'vibrato', componentType: 'lfo' });
  });

  it('master envelope and note detune are no longer in the schema', () => {
    expect(SchemaUtils.getTriggerAttributeSchema('master', 'envelope')).toBeNull();
    expect(SchemaUtils.getTriggerAttributeSchema('note', 'detune')).toBeNull();
  });
});

describe('CL-4: mistakes the language now reports', () => {
  it('unknown names and bad numbers are errors on their lines', () => {
    const result = parse([
      'oscillator lead',   // 1
      '  volume loud',     // 2
      '  detune foo + 2',  // 3
      '  attack 1 parsec', // 4
      '  release 5 0',     // 5
      '  sustain 50 hz',   // 6
      'lowpass f',         // 7
      '  frequency 2 bars', // 8
      'master',            // 9
      '  filter f',        // 10
    ]);
    expect(lines(result.errors)).toEqual([2, 3, 4, 5, 6, 8]);
    expect(result.errors[0].message).toMatch(/Unknown name "loud"/);
    expect(result.errors[1].message).toMatch(/Unknown variable "foo"/);
    expect(result.errors[2].message).toMatch(/not a number/);
    expect(result.errors[3].message).toMatch(/one number per line/);
    expect(result.errors[4].message).toMatch(/takes a percentage \(%\), not hz/);
    // A wrong value leaves the attribute at its default, not the bad text
    expect(value(store.getComponent('lead').attributes.volume)).toBeUndefined();
  });

  it('a misspelled component is an error that closes the block above', () => {
    const result = parse([
      'master',
      '  volume 80',
      'oscilator lead',
      '  volume 10',
      'volume 10',
    ]);
    expect(result.errors.map(e => [e.line, e.message])).toEqual([
      [3, expect.stringMatching(/Unknown component or section "oscilator"/)],
      [5, expect.stringMatching(/must be indented/)],
    ]);
    expect(store.getTriggerAttribute('master', 'volume')).toBe(80);
  });

  it('master and bass take no name', () => {
    const result = parse(['master loud', '  volume 3', 'bass low']);
    expect(result.errors.map(e => e.line)).toEqual([1, 3]);
    expect(result.errors[0].message).toMatch(/"master" takes no name/);
  });

  it('a section word indented under a key is an error and does not steal lines', () => {
    const result = parse(['key f', '  play', '    mode arp', '  pitch 100']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 2, message: expect.stringMatching(/left margin/) });
    expect(store.getTriggerAttribute('key_f', 'pitch')).toBe(100);
    expect(store.components.triggers.play).toBeUndefined();
  });

  it('section names that can never fire are errors', () => {
    const result = parse([
      'variable x = 1',
      'key Q', 'key 11', 'pad 99', 'note C4', 'note db4', 'cc 999', 'cc abc',
      'cc 1', '  controls nothing',
      'master', '  register banana',
    ]);
    expect(lines(result.errors)).toEqual([2, 3, 4, 5, 6, 7, 8, 10, 12]);
  });

  it('accepts valid section names', () => {
    const result = parse(['key ;', '  pitch 100', 'pad 16', '  chord major', 'note c#4', '  chord minor', 'note f', '  chord minor', 'cc 0', '  controls x', 'variable x = 1 [0, 2]']);
    expect(result.errors).toEqual([]);
  });

  it('component and variable names follow one identifier rule', () => {
    const result = parse(['oscillator my lead', 'lfo 5', 'variable 7 = 3']);
    expect(lines(result.errors)).toEqual([1, 2, 3]);
  });

  it('names like constructor and toString are ordinary names', () => {
    const result = parse(['oscillator constructor', '  wave sine', 'lfo toString', '  rate 1', 'oscillator hasOwnProperty']);
    expect(result.errors).toEqual([]);
    expect(store.getComponent('toString').type).toBe('lfo');
  });

  it('chords on keys and pads are checked', () => {
    const result = parse(['key a', '  chord majr', 'pad 2', '  chord 0 4 7', 'key s', '  chord minor7']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 2, message: expect.stringMatching(/Invalid chord "majr"/) });
    expect(store.getTriggerAttribute('pad_2', 'chord')).toBe('0 4 7');
  });

  it('modulation errors point at their own line, under components and sections', () => {
    const result = parse([
      'oscillator o',        // 1
      '  volume 50',         // 2
      '    modulation nope', // 3
      'master',              // 4
      '  volume 50',         // 5
      '    modulation o',    // 6
      'key a',               // 7
      '  pitch 0',           // 8
      '    modulation gone', // 9
      'lfo l',               // 10
      '  rate 5',            // 11
    ]);
    expect(lines(result.errors)).toEqual([3, 6, 9]);
  });

  it('modulation on an attribute that cannot take it is an error, saying why', () => {
    const result = parse([
      'reverb r', '  decay 1500', '    modulation l', // 1-3
      'oscillator o', '  wave sine', '    modulation l', // 4-6
      'master', '  bend 2', '    modulation l', '  effect r', // 7-10
      'lfo l', '  rate 5',
    ]);
    expect(result.errors.map(e => e.line)).toEqual([3, 6, 9]);
    expect(result.errors[0].message).toMatch(/^"decay" can't be modulated: a new decay builds a new reverb/);
    expect(result.errors[1].message).toBe('"wave" can\'t be modulated: it isn\'t a number');
    expect(result.errors[2].message).toMatch(/^"bend" can't be modulated: .*modulation bend/);
  });

  it('play and bass sections cannot contain components', () => {
    const result = parse(['play', '  oscillator x', 'bass', '  lowpass y']);
    expect(lines(result.errors)).toEqual([2, 4]);
    expect(result.errors[1].message).toMatch(/part bass/);
  });

  it('an unknown attribute on bass points at "part bass"', () => {
    const result = parse(['bass', '  volume 3']);
    expect(result.warnings[0].message).toMatch(/part bass/);
  });

  it('a tab between a word and its value works', () => {
    const result = parse(['oscillator o', '\twave\tsine', '  volume\t40']);
    expect(result.errors).toEqual([]);
    expect(value(store.getComponent('o').attributes.volume)).toBe(40);
  });

  it('warns on duplicates', () => {
    const result = parse([
      'variable x = 1',     // 1
      'variable x = 2',     // 2
      'oscillator o',       // 3
      '  volume 2',         // 4
      '  volume 3',         // 5
      '  pitch 0',          // 6
      '    modulation l',   // 7
      '    modulation m',   // 8
      'lfo l',              // 9
      'lfo m',              // 10
      'master',             // 11
      '  tempo 90',         // 12
      'master',             // 13
      '  bend 3',           // 14
    ]);
    expect(result.errors).toEqual([]);
    // (two modulation lines under one number are both heard: no warning)
    expect(lines(result.warnings)).toEqual([2, 5, 13]);
    expect(store.getVariable('x')).toBe(2);
    expect(store.getTriggerAttribute('master', 'tempo')).toBe(90);
    expect(store.getTriggerAttribute('master', 'bend')).toBe(3);
  });

  it('clamps out-of-range numbers, with a warning', () => {
    const result = parse([
      'oscillator o', '  volume 500', '  octave 99',
      'delay d', '  feedback 120',
      'master', '  effect d',
    ]);
    expect(result.errors).toEqual([]);
    // The text may go past the slider (octave runs -6 to 6 when written);
    // feedback past 95 needs master's limiter
    expect(lines(result.warnings)).toEqual([2, 3, 5, 5]);
    expect(result.warnings[0].message).toMatch(/playing 100/);
    expect(result.warnings[3].message).toMatch(/limiter on/);
    expect(value(store.getComponent('o').attributes.volume)).toBe(100);
    expect(value(store.getComponent('o').attributes.octave)).toBe(6);
    expect(value(store.getComponent('d').attributes.feedback)).toBe(95);
  });

  it('warns when a variable puts a value out of range', () => {
    const result = parse(['variable loud = 500', 'oscillator o', '  volume loud']);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({ line: 3, message: expect.stringMatching(/outside the range 0 to 100/) });
  });

  it('a variable needs a number', () => {
    const result = parse(['variable x = loud', 'variable y = 1/4']);
    expect(lines(result.errors)).toEqual([1]);
    expect(store.getVariable('y')).toBe(0.25);
  });
});

describe('Typed chords on a note', () => {
  it('note c4 takes a chord written as semitones, like key, pad and master', () => {
    const r = parse(['oscillator a', '  wave sine', '', 'note c4', '  chord 0 3 7']);
    expect(r.errors).toEqual([]);
  });
  it('a nonsense chord on a note is still an error', () => {
    const r = parse(['oscillator a', '  wave sine', '', 'note c4', '  chord banana']);
    expect(r.errors.length).toBe(1);
  });
});
