/**
 * Phones and narrow windows (src/ui/layout.js), the octave shift
 * (src/ui/octave.js), the readout that no longer slides over the scope,
 * and the folded inherited rows' line.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { layoutFor, markStarter, showStarters, TABS_BELOW, PLAYER_BELOW } from '../src/ui/layout.js';
import { stepOctave, shiftedNote, octaveLabel, OCTAVE_RANGE, OCTAVE_KEYS } from '../src/ui/octave.js';
import { foldLabel } from '../src/ui/panel-layout.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

describe('layout by window width', () => {
  it('is a player under 600, tabs under 900, wide from 900', () => {
    expect(layoutFor(390)).toBe('player');
    expect(layoutFor(599)).toBe('player');
    expect(layoutFor(600)).toBe('tabs');
    expect(layoutFor(768)).toBe('tabs');
    expect(layoutFor(899)).toBe('tabs');
    expect(layoutFor(900)).toBe('wide');
    expect(layoutFor(1600)).toBe('wide');
  });

  it("index.html's first-paint guess uses the same widths", () => {
    const line = html.match(/dataset\.layout = (.*);<\/script>/)[1];
    expect(line).toContain(`innerWidth < ${PLAYER_BELOW} ? 'player'`);
    expect(line).toContain(`innerWidth < ${TABS_BELOW} ? 'tabs'`);
  });

  it('has a tab for each pane and a place for the starters', () => {
    for (const pane of ['text', 'panel', 'scope']) expect(html).toContain(`data-pane="${pane}"`);
    expect(html).toContain('id="player-starters"');
  });

  it('folds the phone list on a switch and restores the normal starter action at tablet width', () => {
    const element = () => ({
      attrs: {},
      setAttribute(key, value) { this.attrs[key] = value; },
      removeAttribute(key) { delete this.attrs[key]; },
    });
    const toggle = element(), wire = { ...element(), textContent: 'Wire' };
    const row = { id: 'player-starters', children: [wire], hidden: true };
    const root = { dataset: { layout: 'player' }, hasAttribute: () => false };
    vi.stubGlobal('document', { documentElement: root, getElementById: () => row, querySelector: () => toggle });
    try {
      showStarters(true);
      expect(row.hidden).toBe(false);
      expect(toggle.attrs).toEqual({ 'aria-controls': row.id, 'aria-expanded': 'true' });
      markStarter('Wire');
      expect(wire.attrs['aria-current']).toBe('true');
      expect(row.hidden).toBe(true);
      expect(toggle.attrs['aria-expanded']).toBe('false');
      root.dataset.topbar = 'off';
      showStarters(true);
      expect(row.hidden).toBe(true);
      root.dataset.layout = 'tabs';
      showStarters(false);
      expect(toggle.attrs).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sizes the page to the visible viewport, not 100vh alone', () => {
    expect(css).toMatch(/height: 100dvh/);
  });

  it('keeps the readout out of the scope: it no longer sticks', () => {
    const readout = css.match(/\.note-display \{[^}]*position: (\w+)/g).at(-1);
    expect(readout).toMatch(/position: relative/);
  });
});

describe('octave shift', () => {
  it('moves every key by twelve semitones', () => {
    expect(shiftedNote(60, 0)).toBe(60);
    expect(shiftedNote(60, 1)).toBe(72);
    expect(shiftedNote(60, -2)).toBe(36);
    expect(shiftedNote(undefined, 1)).toBeUndefined();
  });

  it('stops three octaves each way, so every key stays a MIDI note', () => {
    expect(stepOctave(OCTAVE_RANGE.max, 1)).toBe(OCTAVE_RANGE.max);
    expect(stepOctave(OCTAVE_RANGE.min, -1)).toBe(OCTAVE_RANGE.min);
    expect(shiftedNote(48, OCTAVE_RANGE.min)).toBeGreaterThanOrEqual(0);
    expect(shiftedNote(87, OCTAVE_RANGE.max)).toBeLessThanOrEqual(127);
  });

  it('is on - and =, keys that play no note', () => {
    expect(OCTAVE_KEYS).toEqual({ '-': -1, '=': 1 });
  });

  it('shows the shift signed', () => {
    expect(octaveLabel(0)).toBe('oct 0');
    expect(octaveLabel(2)).toBe('oct +2');
    expect(octaveLabel(-1)).toBe('oct -1');
  });

  it('has its ‹ › on the strip', () => {
    expect(html).toContain('id="octave-down"');
    expect(html).toContain('id="octave-up"');
  });
});

describe('folded inherited rows', () => {
  it('name the attributes and where they come from', () => {
    expect(foldLabel(['attack', 'decay', 'sustain', 'release'], Array(4).fill('from master')))
      .toBe('attack, decay, sustain, release from master');
  });
  it('say "inherited" when the sources differ', () => {
    expect(foldLabel(['attack', 'volume'], ['from master', 'not set'])).toBe('attack, volume inherited');
  });
});
