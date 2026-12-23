// The component palette follows the cursor (Nick, Dec 20): kinds outside
// a block; a block's settings, links and sources inside it; what can go
// in a value after a setting's name
import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { initializeChordValues } from '../src/dsl/schemas.js';
import {
  paletteContext, actChange, dropPlace, ownerAt, acceptsOn, documentNames,
} from '../src/editor/palette-context.js';

initializeChordValues();

const DOC = [
  'variable bright = 3200 [300, 9000]',   // 0
  '',                                     // 1
  'oscillator lead',                      // 2
  '  wave triangle',                      // 3
  '  volume 50',                          // 4
  '    modulation wob',                   // 5
  '  filter tone',                        // 6
  '',                                     // 7
  'lfo wob',                              // 8
  '  rate 5',                             // 9
  '',                                     // 10
  'lowpass tone',                         // 11
  '  frequency 900',                      // 12
  '',                                     // 13
  'reverb room',                          // 14
  '  mix 20',                             // 15
  '',                                     // 16
  'delay echo',                           // 17
  '  time 300',                           // 18
  '',                                     // 19
  'master',                               // 20
  '  volume 80',                          // 21
  '  effect room',                        // 22
  '',                                     // 23
].join('\n');

const lines = DOC.split('\n');
// Offset of (line, column)
const at = (line, col = lines[line].length) => lines.slice(0, line).join('\n').length + (line ? 1 : 0) + col;
const labels = (ctx, group) => ctx.groups.find(g => g.name === group)?.items.map(i => i.label) ?? [];
const item = (ctx, label) => ctx.groups.flatMap(g => g.items).find(i => i.label === label);
const apply = (text, change) => EditorState.create({ doc: text }).update({ changes: change.changes }).state.doc.toString();

describe('Palette context: where the cursor is', () => {
  it('outside every block: top', () => {
    expect(paletteContext(DOC, at(1)).kind).toBe('top');
    expect(paletteContext(DOC, at(23)).kind).toBe('top');
  });

  it('on a header: the block, named', () => {
    const ctx = paletteContext(DOC, at(2, 3));
    expect(ctx.kind).toBe('block');
    expect(ctx.heading).toBe('lead · oscillator');
  });

  it('on a body line, and on an indented blank line under a block', () => {
    expect(paletteContext(DOC, at(3, 2)).heading).toBe('lead · oscillator');
    const text = DOC.replace('  mix 20\n', '  mix 20\n  \n');
    const l = text.split('\n');
    const ctx = paletteContext(text, l.slice(0, 16).join('\n').length + 1 + 2);
    expect(ctx.kind).toBe('block');
    expect(ctx.heading).toBe('room · reverb');
  });

  it('settings: what the block has not written, in schema order', () => {
    const ctx = paletteContext(DOC, at(3, 0));
    const settings = labels(ctx, 'settings');
    expect(settings).not.toContain('wave');
    expect(settings).not.toContain('volume');
    expect(settings).toContain('octave');
  });

  it('links: the document components the block can name', () => {
    const master = paletteContext(DOC, at(21, 0));
    // room is already an effect and is still offered (a second pass);
    // echo is not there yet; tone is a filter
    expect(labels(master, 'link')).toEqual(expect.arrayContaining(['filter tone', 'effect echo', 'effect room']));
  });

  it('on a number: the sources that could move it, less the ones already there', () => {
    const ctx = paletteContext(DOC, at(4, 1));
    const move = labels(ctx, 'move volume');
    expect(move).toContain('velocity');
    expect(move).not.toContain('wob');
  });

  it('on master, and on what master uses, velocity and key are not offered', () => {
    const vol = labels(paletteContext(DOC, at(21, 1)), 'move volume');
    expect(vol).toContain('wob');
    expect(vol).not.toContain('velocity');
    expect(vol).not.toContain('key');
    const mix = labels(paletteContext(DOC, at(15, 1)), 'move mix');
    expect(mix).not.toContain('velocity');
  });

  it('after `wave `: its choices', () => {
    const ctx = paletteContext(DOC, at(3));
    expect(ctx.kind).toBe('value');
    expect(labels(ctx, 'choices')).toEqual(['sine', 'square', 'sawtooth', 'triangle', 'pulse']);
  });

  it('after `volume `: the variables', () => {
    const ctx = paletteContext(DOC, at(21));
    expect(ctx.kind).toBe('value');
    expect(labels(ctx, 'variables')).toEqual(['bright']);
  });

  it('after `filter `: the components it takes', () => {
    const ctx = paletteContext(DOC, at(6));
    expect(labels(ctx, 'components')).toEqual(['tone']);
  });

  it('a value with nothing to offer falls back to the block', () => {
    const text = 'oscillator a\n  octave 0\n';
    expect(paletteContext(text, 'oscillator a\n  octave 0'.length).kind).toBe('block');
  });

  it('a component in an instrument is its own block', () => {
    const text = 'instrument felt\n  attack 5\n  oscillator body\n    wave sine\n';
    expect(ownerAt(text.split('\n'), 3).type).toBe('oscillator');
    expect(ownerAt(text.split('\n'), 1).type).toBe('instrument');
  });

  it('reads the document names', () => {
    expect(documentNames(lines).variables).toEqual(['bright']);
    expect(documentNames(lines).components.map(c => c.name)).toEqual(['lead', 'wob', 'tone', 'room', 'echo']);
  });
});

describe('Palette context: the changes', () => {
  it('a setting goes after the cursor line and what is nested under it', () => {
    const ctx = paletteContext(DOC, at(4, 2));
    const out = apply(DOC, actChange(DOC, item(ctx, 'octave').act));
    expect(out.split('\n').slice(4, 7)).toEqual(['  volume 50', '    modulation wob', '  octave 0']);
  });

  it('a setting with no default leaves the caret after its name', () => {
    const text = 'master\n  volume 80\n';
    const ctx = paletteContext(text, 3);
    const c = actChange(text, item(ctx, 'filter').act);
    const out = apply(text, c);
    expect(out).toBe('master\n  filter \n  volume 80\n');
    expect(out.slice(0, c.caret)).toBe('master\n  filter ');
  });

  it('a setting on an indented blank line takes that line', () => {
    const text = 'lfo wob\n  rate 5\n  \n';
    const ctx = paletteContext(text, 'lfo wob\n  rate 5\n  '.length);
    expect(apply(text, actChange(text, item(ctx, 'depth').act))).toMatch(/^lfo wob\n {2}rate 5\n {2}depth \d+\n$/);
  });

  it('a link to a list adds a line; to a single reference, replaces it', () => {
    const master = paletteContext(DOC, at(21, 0));
    expect(apply(DOC, actChange(DOC, item(master, 'effect echo').act))).toContain('  volume 80\n  effect echo\n  effect room');
    const text = DOC.replace('lowpass tone\n  frequency 900', 'lowpass tone\n  frequency 900\n\nhighpass thin\n  frequency 200');
    const lead = paletteContext(text, at(3, 0));
    expect(apply(text, actChange(text, item(lead, 'filter thin').act))).toContain('  filter thin\n');
  });

  it('a value replaces what was there, keeping a comment', () => {
    const text = 'oscillator a\n  wave sine # soft\n';
    const ctx = paletteContext(text, 'oscillator a\n  wave '.length);
    expect(apply(text, actChange(text, item(ctx, 'square').act))).toBe('oscillator a\n  wave square # soft\n');
  });

  it('a modulation goes under its number, after what is already there', () => {
    const ctx = paletteContext(DOC, at(4, 1));
    const out = apply(DOC, actChange(DOC, item(ctx, 'velocity').act));
    expect(out.split('\n').slice(4, 7)).toEqual(['  volume 50', '    modulation wob', '    modulation velocity']);
  });

  it('a drop lands between lines, never inside a setting\'s nesting or outside the block', () => {
    const owner = ownerAt(lines, 3);
    expect(dropPlace(lines, owner, 4)).toEqual({ after: 5 });
    expect(dropPlace(lines, owner, 3)).toEqual({ after: 3 });
    expect(dropPlace(lines, owner, 9)).toBe(null);
    const ctx = paletteContext(DOC, at(3, 0));
    const out = apply(DOC, actChange(DOC, item(ctx, 'octave').act, { place: { after: 2 } }));
    expect(out.split('\n')[3]).toBe('  octave 0');
  });

  it('a value dropped on a line goes only where that setting takes it', () => {
    const replace = (value) => ({ type: 'replace', value });
    expect(acceptsOn(DOC, replace('bright'), 21)).toBe(true);
    expect(acceptsOn(DOC, replace('square'), 21)).toBe(false);
    expect(acceptsOn(DOC, replace('square'), 3)).toBe(true);
    expect(acceptsOn(DOC, { type: 'modulate', source: 'wob' }, 21)).toBe(true);
    expect(acceptsOn(DOC, { type: 'modulate', source: 'wob' }, 3)).toBe(false);
  });
});

// The sequencer's score and instruments (Nick, Dec 20: "the sequencer uses
// an instrument block I don't see in our sidebar")
describe('Palette in a loop, a song and an instrument', () => {
  const SCORE = [
    'instrument felt',      // 0
    '  oscillator tone',    // 1
    '    wave sine',        // 2
    '',                     // 3
    'loop glow',            // 4
    '  track air',          // 5
    '    instrument felt',  // 6
    '    note g4 for 16',   // 7
    '',                     // 8
    'song',                 // 9
    '  2 bars air',         // 10
  ].join('\n');
  const L = SCORE.split('\n');
  const endOf = (i) => L.slice(0, i + 1).join('\n').length;
  const labels = (c) => Object.fromEntries(c.groups.map(g => [g.name, g.items.map(i => i.label)]));

  it('offers the document\'s instruments after "instrument" in a track', () => {
    const c = paletteContext(SCORE, endOf(6));
    expect(c.kind).toBe('value');
    expect(labels(c).instruments).toEqual(['felt']);
    expect(acceptsOn(SCORE, { type: 'replace', value: 'felt' }, 6)).toBe(true);
  });

  it('offers notes, rests and settings in a track', () => {
    const c = paletteContext(SCORE, endOf(7));
    expect(c.heading).toBe('air · track');
    expect(labels(c).notes).toContain('rest');
    expect(labels(c).settings).toEqual(['volume', 'step']);
    const { changes } = actChange(SCORE, c.groups.find(g => g.name === 'notes').items[2].act);
    expect(changes.insert).toBe('\n    rest');
  });

  it('offers a new track in a loop, nested whole', () => {
    const c = paletteContext(SCORE, endOf(4));
    expect(c.heading).toBe('glow · loop');
    const track = c.groups[0].items.find(i => i.label === 'track');
    const { changes } = actChange(SCORE, track.act);
    expect(changes.insert).toMatch(/^\n  track \w+\n    instrument felt\n    note c4$/);
  });

  it('offers rows naming the tracks in a song', () => {
    const c = paletteContext(SCORE, endOf(10));
    expect(labels(c).tracks).toEqual(['2 bars air']);
  });

  it('offers components to put inside an instrument', () => {
    const c = paletteContext(SCORE, endOf(0));
    expect(labels(c).components).toContain('lfo');
    expect(documentNames(L).instruments).toEqual(['felt']);
  });
});
