import { describe, it, expect } from 'vitest';
import { Text } from '@codemirror/state';
import { findDefinitions, findUses } from '../src/editor/variable-links.js';

const doc = Text.of([
  'variable depth = 20',
  'variable rate = depth / 2   # depth halved',
  '',
  'oscillator lead',
  '  volume depth',
  '  detune rate + depth',
  '  wave sine',
  'lfo depth_lfo',
  '  rate rate',
]);

describe('variable links', () => {
  it('finds each definition and its name position', () => {
    const defs = findDefinitions(doc);
    expect([...defs.keys()]).toEqual(['depth', 'rate']);
    const d = defs.get('rate');
    expect(d.line).toBe(2);
    expect(doc.sliceString(d.from, d.to)).toBe('rate');
  });

  it('finds uses in values, not first words, definition names or comments', () => {
    const uses = findUses(doc).map((u) => [doc.lineAt(u.from).number, u.name]);
    expect(uses).toEqual([
      [2, 'depth'],
      [5, 'depth'],
      [6, 'rate'], [6, 'depth'],
      [9, 'rate'],
    ]);
  });
});
