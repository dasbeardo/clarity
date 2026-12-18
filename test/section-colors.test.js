import { describe, it, expect, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { sectionColors, trackInk, nextColor, PALETTE } from '../src/ui/section-colors.js';

initializeChordValues();

let store;
let parser;
beforeEach(() => {
  store = new InstanceStore();
  parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
});
const colorsOf = (lines) => {
  const result = parser.parse(lines.join('\n'));
  return { result, colors: sectionColors(store, result.sourceMap) };
};

describe('Section colours', () => {
  it('parses a color line on components and sections without warnings', () => {
    const { result, colors } = colorsOf([
      'oscillator lead', '  color pink',
      'key q', '  chord minor', '  color #123456',
    ]);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(colors.get('component:lead')).toMatchObject({ name: 'pink', css: 'var(--spray-pink)', explicit: true });
    expect(colors.get('trigger:key_q')).toMatchObject({ css: '#123456', explicit: true });
  });

  it('colours the rest automatically, avoiding colours already taken', () => {
    const { colors } = colorsOf([
      'oscillator a', '  color yellow',
      'oscillator b',
      'lfo c',
      'pad 1', '  chord major',
    ]);
    const names = ['component:b', 'component:c', 'trigger:pad_1'].map(k => colors.get(k).name);
    expect(names).not.toContain('yellow');
    expect(new Set(names).size).toBe(3);
    expect(names.every(n => PALETTE.includes(n))).toBe(true);
  });

  it('offers the least used colour for a new section', () => {
    const { colors } = colorsOf(['oscillator a', '  color yellow', 'oscillator b', '  color blue']);
    expect(['yellow', 'blue']).not.toContain(nextColor(colors));
  });
});

describe('Part ink', () => {
  it('keeps the colour of the first assignment, including shared instruments and explicit ink', () => {
    const { result } = colorsOf(['oscillator old', 'instrument sky', '  voice aurora', 'instrument toy',
      '  voice kalimba', 'instrument other', '  color #26c', '  voice kalimba']);
    const tracks = ['toy', 'sky', 'sky', 'other'].map(instrument => ({ instrument }));
    const colors = sectionColors(store, result.sourceMap, tracks);
    expect(tracks.map((t, i) => trackInk(t, i, colors))).toEqual([
      'var(--spray-yellow)', 'var(--spray-blue)', 'var(--spray-blue)', '#26c',
    ]);
    expect(colors.get('trigger:instrument_sky').name).toBe('blue');
    expect(trackInk({}, 1, colors)).toBe('var(--spray-blue)');
  });
});
