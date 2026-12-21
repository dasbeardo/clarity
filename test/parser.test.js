import { describe, it, expect, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';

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

describe('Parser element types', () => {
  it('parses components with attributes', () => {
    const result = parse(['oscillator lead', '  wave square', '  volume 70']);
    expect(result.success).toBe(true);
    const osc = store.getComponent('lead');
    expect(osc.type).toBe('oscillator');
    expect(osc.attributes.wave).toBeDefined();
  });

  it('parses variables with ranges', () => {
    const result = parse(['variable cutoff = 2000 [200, 8000]']);
    expect(result.success).toBe(true);
    expect(store.getVariableMetadata('cutoff')).toMatchObject({ value: 2000, min: 200, max: 8000 });
  });

  it('parses triggers and scopes their contents', () => {
    const result = parse([
      'variable depth = 10',
      'key a',
      '  variable depth = 99',
    ]);
    expect(result.success).toBe(true);
    expect(store.resolveVariable('depth', 'key_a')).toBe(99);
    expect(store.resolveVariable('depth')).toBe(10);
  });

  it('parses modulation nested under an attribute', () => {
    const result = parse([
      'oscillator lead',
      '  wave sine',
      '  pitch 0',
      '    modulation wobble',
      '',
      'lfo wobble',
      '  rate 5',
    ]);
    expect(result.success).toBe(true);
    const pitch = store.getComponent('lead').attributes.pitch;
    expect(pitch.modulation).toMatchObject({ type: 'component_ref', value: 'wobble' });
  });

  it('parses components nested inside trigger scopes', () => {
    const result = parse([
      'oscillator lead',
      '  wave sawtooth',
      '',
      'note c4',
      '  lowpass damp',
      '    frequency 300',
      '    resonance 1',
      '  chord major',
    ]);
    expect(result.success).toBe(true);
    const scoped = store.getTriggerScopedComponents('note_c4');
    expect(Object.keys(scoped.filters || {})).toEqual(['damp']);
    const damp = store.getComponent('damp');
    expect(damp.attributes.frequency).toBeDefined();
    // The dedented 'chord major' attaches to the note trigger, not the filter
    expect(store.getTriggerAttribute('note_c4', 'chord')).toBe('major');
  });

  it('parses note-level chords (per-note chord overrides)', () => {
    const result = parse(['note c', '  chord minor']);
    expect(result.success).toBe(true);
    expect(store.getTriggerAttribute('note_c', 'chord')).toBe('minor');
  });

  it('parses modulation amounts (modulation vibrato * 0.5)', () => {
    const result = parse([
      'oscillator lead',
      '  pitch 0',
      '    modulation vibrato * 0.5',
      '',
      'lfo vibrato',
      '  rate 5',
    ]);
    expect(result.success).toBe(true);
    const pitch = store.getComponent('lead').attributes.pitch;
    expect(pitch.modulation).toMatchObject({ value: 'vibrato', amount: 0.5 });
  });

  it('defaults modulation amount to 1', () => {
    parse(['oscillator lead', '  pitch 0', '    modulation wob', '', 'lfo wob', '  rate 1']);
    expect(store.getComponent('lead').attributes.pitch.modulation.amount).toBe(1);
  });

  it('parses cc triggers mapping controllers to variables', () => {
    const result = parse([
      'variable cutoff = 2000 [200, 8000]',
      '',
      'cc 74',
      '  controls cutoff',
    ]);
    expect(result.success).toBe(true);
    const target = store.getTriggerAttribute('cc_74', 'controls');
    expect(target).toMatchObject({ type: 'variable_ref', value: 'cutoff' });
  });

  it('parses effect components (delay/reverb/distortion/pan) and master effect ref', () => {
    const result = parse([
      'oscillator lead',
      '  wave sine',
      '',
      'delay echo',
      '  time 250',
      '  feedback 40',
      '  mix 35',
      '',
      'master',
      '  effect echo',
    ]);
    expect(result.success).toBe(true);
    expect(store.getComponent('echo').type).toBe('delay');
    expect(store.getTriggerAttribute('master', 'effect')).toMatchObject({
      type: 'component_ref', value: 'echo',
    });
  });

  it('supports forward references', () => {
    const result = parse([
      'oscillator lead',
      '  pitch 0',
      '    modulation later',
      '',
      'lfo later',
      '  rate 1',
    ]);
    expect(result.success).toBe(true);
  });
});

describe('Parser errors', () => {
  it('reports unknown component types with line numbers', () => {
    const result = parse(['oscillatr lead', '  wave sine']);
    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(1);
    expect(result.errors[0].message).toMatch(/Unknown component or section "oscillatr".*did you mean "oscillator"/);
  });

  it('reports attributes outside any scope', () => {
    const result = parse(['volume 50']);
    expect(result.success).toBe(false);
    expect(result.errors[0].line).toBe(1);
    expect(result.errors[0].message).toMatch(/must be indented inside a component or section/);
  });

  it('reports duplicate names', () => {
    const result = parse(['oscillator lead', '', 'lfo lead']);
    expect(result.success).toBe(false);
    expect(result.errors[0].line).toBe(3);
  });
});

describe('Parser sourceMap', () => {
  const DOC = [
    'variable depth = 20',      // 1
    '',                         // 2
    'oscillator lead',          // 3
    '  wave sine',              // 4
    '  pitch 0',                // 5
    '    modulation wobble',    // 6
    '',                         // 7
    'lfo wobble',               // 8
    '  rate 5',                 // 9
    '',                         // 10
    'master',                   // 11
    '  volume 80',              // 12
  ];

  it('maps lines to nodes', () => {
    const { sourceMap } = parse(DOC);
    expect(sourceMap.lineToNode(1)).toMatchObject({ kind: 'variable', name: 'depth' });
    expect(sourceMap.lineToNode(2)).toBeNull();
    expect(sourceMap.lineToNode(3)).toMatchObject({ kind: 'component', type: 'oscillator', name: 'lead' });
    expect(sourceMap.lineToNode(4)).toMatchObject({
      kind: 'attribute', attribute: 'wave', owner: { kind: 'component', name: 'lead' },
    });
    expect(sourceMap.lineToNode(6)).toMatchObject({ kind: 'modulation', attribute: 'modulation' });
    expect(sourceMap.lineToNode(11)).toMatchObject({ kind: 'trigger', type: 'master', scopeKey: 'master' });
    expect(sourceMap.lineToNode(12)).toMatchObject({
      kind: 'attribute', attribute: 'volume', owner: { kind: 'trigger', scopeKey: 'master' },
    });
  });

  it('maps nodes back to lines (round trip)', () => {
    const { sourceMap } = parse(DOC);
    for (const line of [1, 3, 4, 8, 9, 11, 12]) {
      const node = sourceMap.lineToNode(line);
      expect(sourceMap.nodeToLine(node)).toBe(line);
    }
  });

  it('finds nodes from minimal queries', () => {
    const { sourceMap } = parse(DOC);
    expect(sourceMap.nodeToLine({ kind: 'component', name: 'wobble' })).toBe(8);
    expect(sourceMap.nodeToLine({
      kind: 'attribute', attribute: 'rate', owner: { kind: 'component', name: 'wobble' },
    })).toBe(9);
    expect(sourceMap.nodeToLine({ kind: 'component', name: 'ghost' })).toBeNull();
  });
});

describe('Pad scopes', () => {
  it('parses pad sections like key sections', () => {
    const result = parse(['pad 3', '  chord minor7', '  mode strum']);
    expect(result.success).toBe(true);
    expect(store.getTriggersByType('pad')).toEqual(['pad_3']);
    expect(store.getTriggerAttribute('pad_3', 'chord')).toBe('minor7');
  });

  it('accepts a bend range on master', () => {
    const result = parse(['master', '  bend 7']);
    expect(result.success).toBe(true);
    expect(result.warnings || []).toEqual([]);
  });

  it('takes a bend range past the slider, and still none below zero', () => {
    const result = parse(['master', '  bend 120']);
    expect(result.success).toBe(true);
    expect(result.warnings || []).toEqual([]);
    expect(store.getTriggerAttribute('master', 'bend')).toBe(120);
    const below = parse(['master', '  bend -3']);
    expect(JSON.stringify(below.warnings)).toMatch(/below the range/);
  });

  it('takes envelope times past the slider: the slider ends at 2 or 5 s, a time may be longer', () => {
    const result = parse(['master', '  attack 3000', '  release 12000']);
    expect(result.warnings || []).toEqual([]);
    expect(store.getTriggerAttribute('master', 'attack')).toBe(3000);
    expect(store.getTriggerAttribute('master', 'release')).toBe(12000);
  });
});

describe('Named play sections', () => {
  const doc = [
    'oscillator hold',
    '  wave sine',
    'oscillator pluck',
    '  wave triangle',
    '  play sparkle',
    '',
    'play sparkle',
    '  mode arp',
    '  rate 1/16',
  ];

  it('parses a named play and an oscillator that follows it', () => {
    const result = parse(doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(store.getTriggerAttribute('play_sparkle', 'mode')).toBe('arp');
    const pluck = store.getComponent('pluck');
    const play = pluck.attributes.play;
    expect(typeof play === 'object' ? play.value : play).toBe('sparkle');
    // the oscillator's `play` line did not open a new section
    expect(store.getTriggersByType('play')).toEqual(['play_sparkle']);
  });

  it('warns on the line of an oscillator naming a missing play', () => {
    const result = parse(['oscillator pluck', '  play nowhere']);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].line).toBe(2);
    expect(result.warnings[0].message).toMatch(/play nowhere/);
  });
});

describe('The one-bit easter egg', () => {
  it('"clarity classic" at the margin asks for the classic look, without an error', () => {
    const result = parse(['clarity classic', '', 'oscillator lead', '  wave sine']);
    expect(result.errors).toEqual([]);
    expect(result.look).toBe('classic');
    expect(store.getComponent('lead')).toBeTruthy();
  });

  it('"hot mix classic" asks for it too', () => {
    const result = parse(['hot mix classic', '', 'oscillator lead', '  wave sine']);
    expect(result.errors).toEqual([]);
    expect(result.look).toBe('classic');
  });

  it('is off without the line, and other words are not the egg', () => {
    expect(parse(['oscillator lead']).look).toBe(null);
    const other = parse(['clarity modern']);
    expect(other.look).toBe(null);
    expect(other.errors.length).toBeGreaterThan(0);
  });
});
