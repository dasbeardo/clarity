import { describe, it, expect } from 'vitest';
import { initializeChordValues } from '../src/dsl/schemas.js';
import { findNumberAt, nudgeLine } from '../src/editor/increment.js';
import { sectionInsertion, insertionLine, findSection } from '../src/editor/palette.js';
import { changeBetween, mergeUpdate, applyChanges } from '../src/editor/doc-merge.js';

initializeChordValues();

const osc = (attribute, kind = 'attribute') => ({ kind, attribute, owner: { kind: 'component', type: 'oscillator', name: 'a' } });

// Nudge the number at the `|` in `line`
function nudge(line, node = null, direction = 1, coarse = false) {
  const pos = line.indexOf('|');
  const text = line.replace('|', '');
  const edit = nudgeLine(text, pos, node, direction, coarse);
  return edit ? text.slice(0, edit.from) + edit.insert + text.slice(edit.to) : null;
}

describe('Cmd+Up/Down nudging', () => {
  it('leaves digits inside a name alone', () => {
    expect(nudge('  volume osc|2_vol', osc('volume'))).toBe(null);
    expect(nudge('oscillator osc|1')).toBe(null);
    expect(nudge('note c|4')).toBe(null);
  });

  it('steps one side of a subtraction, not the sum', () => {
    expect(nudge('  rate |5-3')).toBe('  rate 6-3');
    expect(nudge('  rate 5-|3')).toBe('  rate 5-4');
    expect(nudge('  pitch |-3')).toBe('  pitch -2');
    expect(nudge('  pitch (-|3)')).toBe('  pitch (-2)');
  });

  it('snaps an attribute value to its step grid', () => {
    // oscillator attack steps by 100
    expect(nudge('  attack |10', osc('attack'))).toBe('  attack 100');
    expect(nudge('  attack |10', osc('attack'), -1)).toBe('  attack 0');
    expect(nudge('  attack |100', osc('attack'))).toBe('  attack 200');
    expect(nudge('  attack |1950', osc('attack'))).toBe('  attack 2000'); // max
  });

  it('steps a modulation amount by its own last digit', () => {
    expect(nudge('    modulation vib * |0.5', osc('pitch', 'modulation'))).toBe('    modulation vib * 0.6');
    expect(nudge('    modulation vib * |0.5', osc('pitch', 'modulation'), 1, true)).toBe('    modulation vib * 1.5');
  });

  it('steps a number inside an expression by its own digit, not the schema', () => {
    expect(nudge('  attack v * |2', osc('attack'))).toBe('  attack v * 3');
  });

  it('keeps a variable inside its range; the bounds move freely', () => {
    expect(nudge('variable v = |100 [0, 100]')).toBe('variable v = 100 [0, 100]');
    expect(nudge('variable v = |99 [0, 100]')).toBe('variable v = 100 [0, 100]');
    expect(nudge('variable v = |0 [0, 100]', null, -1)).toBe('variable v = 0 [0, 100]');
    expect(nudge('variable v = 50 [0, |100]')).toBe('variable v = 50 [0, 101]');
  });

  it('finds a number with the caret just after it', () => {
    expect(findNumberAt('rate 5', 6)).toMatchObject({ start: 5, end: 6, value: 5 });
    expect(findNumberAt('1.2.3', 1)).toBe(null);
  });
});

// `|` marks the caret; returns the document after New <something>
function insertAt(doc, lines) {
  const head = doc.indexOf('|');
  const text = doc.replace('|', '');
  const { from, insert } = sectionInsertion(text, head, lines);
  return text.slice(0, from) + insert + text.slice(from);
}

describe('palette "New ..." insertion point', () => {
  const doc = 'oscillator lead\n  wave sine\n  volume 50\n\nlowpass f\n  frequency 900\n';
  const NEW = ['lfo wob', '  rate 5'];

  it('goes after the block the caret is in, from its header', () => {
    expect(insertAt(doc.replace('oscillator lead', 'oscillator| lead'), NEW)).toBe(
      'oscillator lead\n  wave sine\n  volume 50\n\nlfo wob\n  rate 5\n\nlowpass f\n  frequency 900\n');
  });

  it('goes after the block from an attribute line', () => {
    expect(insertAt(doc.replace('wave sine', 'wave| sine'), NEW)).toBe(
      'oscillator lead\n  wave sine\n  volume 50\n\nlfo wob\n  rate 5\n\nlowpass f\n  frequency 900\n');
  });

  it('goes after the last block at the end of the document', () => {
    expect(insertAt(doc.replace('frequency 900', 'frequency 900|'), NEW)).toBe(
      doc + '\nlfo wob\n  rate 5\n');
  });

  it('goes on a blank line between sections', () => {
    expect(insertAt(doc.replace('\n\nlowpass', '\n|\nlowpass'), NEW)).toBe(
      'oscillator lead\n  wave sine\n  volume 50\n\nlfo wob\n  rate 5\n\nlowpass f\n  frequency 900\n');
  });

  it('finishes the block from a blank line inside it', () => {
    const gappy = 'oscillator lead\n  wave sine\n|\n  volume 50\nlowpass f\n';
    expect(insertAt(gappy, NEW)).toBe(
      'oscillator lead\n  wave sine\n\n  volume 50\n\nlfo wob\n  rate 5\nlowpass f\n'.replace('rate 5\nlowpass', 'rate 5\n\nlowpass'));
  });

  it('keeps a comment with the section below it', () => {
    const lines = '# lead\noscillator lead\n  wave sine\nlowpass f\n'.split('\n');
    expect(insertionLine(lines, 0)).toEqual({ after: 2, blank: false });
  });

  it('finds an existing singleton section', () => {
    expect(findSection(['oscillator a', '  master 1', 'master', '  volume 80'], 'master')).toBe(2);
    expect(findSection(['oscillator a'], 'master')).toBe(-1);
  });
});

describe('applying outside edits as a diff', () => {
  it('changeBetween is the one differing span', () => {
    expect(changeBetween('abcdef', 'abXYef')).toEqual({ from: 2, to: 4, insert: 'XY' });
    expect(changeBetween('same', 'same')).toBe(null);
  });

  it('keeps typing elsewhere while applying the outside edit', () => {
    const base = 'oscillator a\n  volume 10\n\nlfo v\n  rate 5\n';
    const next = base.replace('rate 5', 'rate 7');        // Claude's edit
    const current = base.replace('volume 10', 'volume 12'); // typed meanwhile
    const merged = applyChanges(current, mergeUpdate(current, base, next));
    expect(merged).toBe('oscillator a\n  volume 12\n\nlfo v\n  rate 7\n');
  });

  it('keeps typing between two outside edits', () => {
    const base = 'a\nb\nc\nd\ne';
    const next = 'A\nb\nc\nd\nE';
    const current = 'a\nb\nc!\nd\ne';
    expect(applyChanges(current, mergeUpdate(current, base, next))).toBe('A\nb\nc!\nd\nE');
  });

  it('lets the outside edit win where both changed the same line', () => {
    const base = 'a\nb\nc';
    expect(applyChanges('a\nB\nc', mergeUpdate('a\nB\nc', base, 'a\nbee\nc'))).toBe('a\nbee\nc');
  });

  it('rebuilds the outside text exactly when nothing was typed', () => {
    const cases = [['x\ny', 'x'], ['x', 'x\ny'], ['', 'a\nb'], ['a\nb\n', 'a\nc\n'], ['a\nb', 'z\na\nb'], ['a\nb\nc', 'a\nc']];
    for (const [a, b] of cases) {
      expect(applyChanges(a, mergeUpdate(a, a, b))).toBe(b);
      // and via line hunks, with an unrelated edit in front
      const typed = '#\n' + a;
      expect(applyChanges(typed, mergeUpdate(typed, a, b)).endsWith(b)).toBe(true);
    }
  });
});
