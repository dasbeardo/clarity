/**
 * Section colours: every section (oscillator, lfo, key, pad...) has a
 * colour that follows it around the app: its heading in the editor, its
 * card in the panel, the keys it defines on the keyboard strip.
 *
 * A section sets one with `color <name>` (a palette name, or any CSS
 * colour). Sections without one are coloured automatically, in document
 * order, each taking the palette colour used least so far.
 *
 * The palette's values live in style.css (--spray-*), sampled from
 * spray paint; JS hands out var() references so CSS stays the one source.
 */

import { SECTION_COLORS } from '../dsl/schemas.js';

export const PALETTE = SECTION_COLORS;

export function colorValue(name) {
  if (!name) return null;
  const value = String(name).trim();
  return PALETTE.includes(value) ? `var(--spray-${value})` : value;
}

/** A loop's tracks take the palette in order, so each keeps its ink as others are added. */
export const sectionInk = i => colorValue(PALETTE[i % PALETTE.length]);

// Section key: 'component:lead' | 'trigger:key_q'
export function sectionKey(node) {
  // An instrument and its voice share one card, one ink and one editor dot.
  if (!node || node.type === 'voice') return null;
  if (node.kind === 'component') return `component:${node.name}`;
  if (node.kind === 'trigger') return `trigger:${node.scopeKey}`;
  return null;
}

function explicitColor(store, node) {
  const raw = node.kind === 'component'
    ? store.getComponent(node.name)?.attributes?.color
    : store.getTriggerAttribute(node.scopeKey, 'color');
  const name = raw && typeof raw === 'object' ? raw.value : raw;
  return name || null;
}

/**
 * Colour of every section in the document, in document order.
 * Returns Map(sectionKey -> { name, css, explicit }).
 */
export function sectionColors(store, sourceMap, tracks = []) {
  const sections = [];
  const seen = new Set();
  const lines = sourceMap && sourceMap.lines ? [...sourceMap.lines.entries()] : [];
  lines.sort((a, b) => a[0] - b[0]);
  for (const [, node] of lines) {
    const key = sectionKey(node);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    sections.push({ key, node });
  }

  const uses = new Map(PALETTE.map(c => [c, 0]));
  const result = new Map();
  for (const { key, node } of sections) {
    const name = explicitColor(store, node);
    if (name) {
      result.set(key, { name, css: colorValue(name), explicit: true });
      if (uses.has(name)) uses.set(name, uses.get(name) + 1);
    }
  }
  // Reserve the part's ink before assigning unused sections. Several
  // tracks may share one instrument. Its first assignment wins unless
  // the document supplies a colour of its own.
  for (const [index, track] of tracks.entries()) {
    if (!track.instrument) continue;
    const key = 'trigger:instrument_' + track.instrument;
    if (!seen.has(key) || result.has(key)) continue;
    const name = PALETTE[index % PALETTE.length];
    result.set(key, { name, css: sectionInk(index), explicit: false });
    uses.set(name, uses.get(name) + 1);
  }
  for (const { key } of sections) {
    if (result.has(key)) continue;
    const name = leastUsed(uses);
    uses.set(name, uses.get(name) + 1);
    result.set(key, { name, css: colorValue(name), explicit: false });
  }
  return result;
}

function leastUsed(uses) {
  let best = PALETTE[0];
  for (const c of PALETTE) if (uses.get(c) < uses.get(best)) best = c;
  return best;
}

/** The colour a new section should take: the one used least so far */
export function nextColor(colors) {
  const uses = new Map(PALETTE.map(c => [c, 0]));
  for (const { name } of colors.values()) {
    if (uses.has(name)) uses.set(name, uses.get(name) + 1);
  }
  return leastUsed(uses);
}

/** Follow the actual assignment, even after swapping a sound during play. */
export function trackInk(track, index, colors) {
  const instrument = track?.instrument;
  const ink = instrument && colors?.get('trigger:instrument_' + instrument)?.css;
  return ink || sectionInk(index);
}
