import { describe, it, expect } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import {
  valueSpan, writeBackChange, writeBackLine, writeBackQuery,
  formatWriteBackValue, variableSliderRange,
} from '../src/ui/write-back.js';

initializeChordValues();

// Apply a panel write-back to a document the way the app does: parse,
// find the winning line, replace the value
function writeBack(lines, ownerType, name, attribute, value) {
  const doc = lines.join('\n');
  const store = new InstanceStore();
  const parser = new Parser(
    { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
  const { sourceMap } = parser.parse(doc);
  const n = writeBackLine(sourceMap.lines, writeBackQuery(ownerType, name, attribute, Object.keys(TRIGGER_SCHEMAS)));
  if (n === null) return null;
  const docLines = doc.split('\n');
  const from = docLines.slice(0, n - 1).reduce((sum, l) => sum + l.length + 1, 0);
  const line = { number: n, from, to: from + docLines[n - 1].length, text: docLines[n - 1] };
  const kind = ownerType === 'variable' ? 'variable' : 'attribute';
  const change = writeBackChange(line, kind, value, doc.length);
  if (!change) return null;
  return (doc.slice(0, change.from) + change.insert + doc.slice(change.to)).split('\n');
}

describe('valueSpan', () => {
  it('finds an attribute value before a comment', () => {
    const text = '  octave 0 # keep me';
    const span = valueSpan(text, 'attribute');
    expect(text.slice(span.from, span.to)).toBe('0');
  });

  it('keeps a sharp in a note name', () => {
    const text = '  register c#4';
    const span = valueSpan(text, 'attribute');
    expect(text.slice(span.from, span.to)).toBe('c#4');
  });

  it('finds a variable value before its range and comment', () => {
    const text = '  variable depth = 20 [0, 60] # wobble';
    const span = valueSpan(text, 'variable');
    expect(text.slice(span.from, span.to)).toBe('20');
  });

  it('inserts after a name with no value', () => {
    expect(valueSpan('  filter', 'attribute')).toEqual({ from: 8, to: 8, pad: ' ' });
  });
});

describe('formatWriteBackValue', () => {
  it('writes a component reference by name, never [object Object]', () => {
    expect(formatWriteBackValue({ type: 'component_ref', value: 'warm' })).toBe('warm');
    expect(formatWriteBackValue({ value: { type: 'component_ref', value: 'warm' }, modulation: null })).toBe('warm');
  });
  it('drops float noise from slider steps', () => {
    expect(formatWriteBackValue(0.1 + 0.2)).toBe('0.3');
  });
});

describe('panel write-back into the text', () => {
  it('moving a slider keeps a trailing comment and the indent', () => {
    const out = writeBack(['oscillator lead', '  octave 0 # keep me'], 'oscillator', 'lead', 'octave', 2);
    expect(out).toEqual(['oscillator lead', '  octave 2 # keep me']);
  });

  it('choosing a master filter writes its name', () => {
    const doc = ['lowpass warm', '  frequency 800', 'master', '  volume 70', '  filter old'];
    const out = writeBack(doc, 'master', '', 'filter', { type: 'component_ref', value: 'warm' });
    expect(out[4]).toBe('  filter warm');
  });

  it('choosing none removes the line', () => {
    const doc = ['lowpass warm', 'master', '  filter warm', '  volume 70'];
    expect(writeBack(doc, 'master', '', 'filter', null)).toEqual(['lowpass warm', 'master', '  volume 70']);
  });

  it('none on the last line removes it cleanly', () => {
    const doc = ['lowpass warm', 'master', '  volume 70', '  filter warm'];
    expect(writeBack(doc, 'master', '', 'filter', null)).toEqual(['lowpass warm', 'master', '  volume 70']);
  });

  it('a variable keeps its range, comment and indent inside a section', () => {
    const doc = ['note c4', '  variable w = 3 [0, 10] # per note', '  oscillator o', '    volume w'];
    const out = writeBack(doc, 'variable', 'w', '', 7.5);
    expect(out[1]).toBe('  variable w = 7.5 [0, 10] # per note');
  });

  it('a rangeless variable gets no range written', () => {
    expect(writeBack(['variable v = 5'], 'variable', 'v', '', 0)).toEqual(['variable v = 0']);
  });

  it('with duplicate lines, edits the one that wins (the last)', () => {
    const doc = ['master', '  volume 10', '  volume 20', 'master', '  volume 30'];
    expect(writeBack(doc, 'master', '', 'volume', 55)).toEqual(
      ['master', '  volume 10', '  volume 20', 'master', '  volume 55']);
    const vars = ['variable x = 1', 'variable x = 2'];
    expect(writeBack(vars, 'variable', 'x', '', 9)).toEqual(['variable x = 1', 'variable x = 9']);
  });

  it('a named trigger attribute is found by its scope', () => {
    const doc = ['key 1', '  chord major', 'key 2', '  chord minor'];
    expect(writeBack(doc, 'key', '2', 'chord', 'minor7')[3]).toBe('  chord minor7');
  });
});

describe('variable slider range', () => {
  it('uses the text range when there is one', () => {
    expect(variableSliderRange(5, 0, 60)).toMatchObject({ min: 0, max: 60, explicit: true });
  });

  it('keeps its first guess when dragged to 0', () => {
    const first = variableSliderRange(5, null, null);
    expect(first).toMatchObject({ min: 0, max: 20 });
    expect(variableSliderRange(0, null, null, first)).toEqual(first);
  });

  it('widens, never narrows, when the value moves past it', () => {
    const first = variableSliderRange(5, null, null);
    const wider = variableSliderRange(150, null, null, first);
    expect(wider.max).toBeGreaterThanOrEqual(150);
    expect(wider.min).toBe(0);
  });
});
