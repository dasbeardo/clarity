import { describe, it, expect } from 'vitest';
import { sectionTitle, isCompactKeySection, compactControlLabel, compactCardTitle, groupVariables } from '../src/ui/panel-layout.js';
import { readoutHTML, noteName } from '../src/ui/readout.js';
import { nextFocus } from '../src/ui/dialog.js';
import { themeIsDark, findTheme } from '../src/ui/themes.js';

describe('panel titles and cards', () => {
  it('prints section names as the document writes them', () => {
    expect(sectionTitle('key_1')).toBe('key 1');
    expect(sectionTitle('pad_10')).toBe('pad 10');
    expect(sectionTitle('play_sparkle')).toBe('play sparkle');
    expect(sectionTitle('play_big_pad')).toBe('play big_pad');
    expect(sectionTitle('master')).toBe('master');
  });

  it('puts value-only key sections in one card', () => {
    expect(isCompactKeySection({ attributes: { chord: 'major' }, components: {} })).toBe(true);
    expect(isCompactKeySection({ attributes: { chord: 'major' }, components: { oscillator: {} } })).toBe(true);
    expect(isCompactKeySection({ attributes: { chord: 'major' }, components: { oscillator: { a: {} } } })).toBe(false);
    expect(isCompactKeySection({ attributes: {}, components: {} })).toBe(false);
    expect(isCompactKeySection(undefined)).toBe(false);
  });

  it('labels a shared-card row by its key', () => {
    expect(compactControlLabel('key_1', 'chord')).toBe('1');
    expect(compactControlLabel('pad_9', 'mode')).toBe('9 mode');
    expect(compactCardTitle('key')).toBe('chord keys');
    expect(compactCardTitle('pad')).toBe('chord pads');
  });

  it('groups variables by runs of lines', () => {
    const v = (name, lineNumber) => ({ name, lineNumber });
    const groups = groupVariables([v('d', 7), v('a', 3), v('b', 4), v('c', 6), v('x', null)]);
    expect(groups.map(g => g.map(x => x.name))).toEqual([['a', 'b'], ['c', 'd'], ['x']]);
  });
});

describe('playing readout', () => {
  const c4 = 261.63;
  it('names notes', () => {
    expect(noteName(440)).toBe('a4');
    expect(noteName(c4)).toBe('c4');
  });

  it('shows the chord and notes, and -- when nothing is held or sounding', () => {
    const html = readoutHTML({ voices: [{ frequency: c4, isSynthetic: false }], labels: ['c major'], holding: true });
    expect(html).toContain('<span class="chord-root">C</span> <span class="chord-quality">maj</span>');
    expect(html).toContain('c4');
    expect(readoutHTML({ voices: [], labels: [], holding: false, previous: html })).toBe('--');
  });

  it('keeps the held chord between arpeggio steps', () => {
    const playing = readoutHTML({ voices: [{ frequency: c4, isSynthetic: false }], labels: ['c major'], holding: true });
    expect(readoutHTML({ voices: [], labels: ['c major'], holding: true, previous: playing })).toBe(playing);
    // before the first step sounds: the chord alone
    const first = readoutHTML({ voices: [], labels: ['c major'], holding: true, previous: '--' });
    expect(first).toContain('chord-quality">maj<');
    expect(first).not.toBe('--');
  });

  it('is the same text for the same state, so the live region is left alone', () => {
    const o = { voices: [{ frequency: c4, isSynthetic: true }], labels: ['c4'], holding: true };
    expect(readoutHTML(o)).toBe(readoutHTML(o));
    expect(readoutHTML(o)).not.toContain('note-chord'); // a single note's label isn't a chord
  });
});

describe('dialogs and theme', () => {
  it('Tab wraps inside a dialog', () => {
    const items = ['a', 'b', 'c'];
    expect(nextFocus(items, 'c', false)).toBe('a');
    expect(nextFocus(items, 'a', true)).toBe('c');
    expect(nextFocus(items, 'a', false)).toBe('b');
    expect(nextFocus(items, 'dialog', false)).toBe('a');
    expect(nextFocus(items, 'dialog', true)).toBe('c');
    expect(nextFocus([], 'x', false)).toBe(null);
  });

  it('tells the editor whether the theme is dark', () => {
    expect(themeIsDark(findTheme('spray'))).toBe(false);
    expect(themeIsDark(findTheme('riso-night'))).toBe(true);
    expect(themeIsDark(findTheme('dark'))).toBe(true);
    expect(themeIsDark(findTheme('light'))).toBe(false);
  });
});
