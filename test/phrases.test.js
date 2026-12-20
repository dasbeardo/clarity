import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentOnInput, indentUnit, syntaxTree } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { MAX_LOOP_STEPS } from '../src/dsl/loop.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { formatDocument } from '../src/editor/format.js';
import { clarityLanguage } from '../src/editor/language.js';

schemas.initializeChordValues();
const parser = new Parser(schemas, new InstanceStore());
const parts = `loop dawn
  step 1/16
  track keys
    volume 60
    phrase verse
      note c#4 for 2
      rest
    phrase lift-2
      note g3
        chord sus4 for 3
        chord dominant7
    step 1/4
  track bass
    phrase verse
      note f2
    phrase walk
      note a1
      note e2
  track air
    note g4 for 64`;

describe('Named phrases', () => {
  it('shares track settings and starts the events in each phrase at step zero', () => {
    const { loop, errors, warnings, sourceMap } = parser.parse(parts);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    const [keys, bass, air] = loop.tracks;
    expect(keys).toMatchObject({ line: 3, endLine: 12, step: 1/4, stepLine: 12, volume: 60, length: 3 });
    expect(keys.events).toBe(keys.phrases[0].events);
    expect(keys.phrases).toMatchObject([
      { name: 'verse', line: 5, endLine: 7, step: 1/4, length: 3,
        events: [{ pitch: 'c#4', start: 0, duration: 2 }, { pitch: null, start: 2 }] },
      { name: 'lift-2', line: 8, endLine: 11, step: 1/4, length: 4,
        events: [{ chord: 'sus4', groupLine: 9, start: 0 }, { chord: 'dominant7', groupLine: 9, start: 3 }] },
    ]);
    expect(bass.phrases.map(p => p.step)).toEqual([1/16, 1/16]);
    expect(air).not.toHaveProperty('phrases');
    const query = { kind: 'loop', track: 'keys', phrase: 'lift-2' };
    expect(sourceMap.nodeToLine(query)).toBe(8);
    for (const line of [8, 9, 10, 11]) {
      const node = sourceMap.lineToNode(line);
      expect(node).toMatchObject(query);
      expect(sourceMap.nodeToLine(node)).toBe(line);
    }
    expect(sourceMap.lineToNode(12)).not.toHaveProperty('phrase');
    expect(sourceMap.nodeToLine({ ...query, track: 'bass', phrase: 'verse' })).toBe(14);
  });

  it('applies labels only to tracks with phrases and permits individual choices', () => {
    const intro = `song
  1 bar intro: air
  2 bars verse: keys bass air # all in
  2 bars lift-2: keys bass.walk air
  3 beats bass keys.verse
  1 beat keys bass
`;
    const { loop, errors, sourceMap } = parser.parse(intro + parts);
    expect(errors).toEqual([]);
    expect(loop.song.sections).toEqual([
      { line: 2, label: 'intro', start: 0, beats: 4, tracks: ['air'] },
      { line: 3, label: 'verse', start: 4, beats: 8, tracks: ['keys', 'bass', 'air'], phrases: { keys: 'verse', bass: 'verse' } },
      { line: 4, label: 'lift-2', start: 12, beats: 8, tracks: ['keys', 'bass', 'air'], phrases: { keys: 'lift-2', bass: 'walk' } },
      { line: 5, start: 20, beats: 3, tracks: ['bass', 'keys'], phrases: { bass: 'verse', keys: 'verse' } },
      { line: 6, start: 23, beats: 1, tracks: ['keys', 'bass'], phrases: { keys: 'verse', bass: 'verse' } },
    ]);
    expect(sourceMap.nodeToLine({ kind: 'song', label: 'lift-2' })).toBe(4);
    expect(sourceMap.lineToNode(3)).toMatchObject({ kind: 'song', label: 'verse', line: 3 });
    expect(parser.parse(parts + '\n' + intro).errors).toEqual([]);
  });

  it('handles prototype names literally, even beside tracks without phrases', () => {
    const { loop, errors } = parser.parse('song\n  1 beat __proto__.constructor toString\nloop names\n  track __proto__\n    phrase constructor\n      rest\n  track toString');
    expect(errors).toEqual([]);
    const { phrases } = loop.song.sections[0];
    expect(phrases.__proto__).toBe('constructor');
    expect(phrases.toString).toBeUndefined();
  });

  it('allows empty phrases and applies the step limit per phrase', () => {
    const full = 'loop night\n  track air\n    phrase draft\n    phrase long\n      rest for ' + MAX_LOOP_STEPS +
      '\n    phrase last\n      note g4 for ' + MAX_LOOP_STEPS;
    const { loop, errors } = parser.parse(full);
    expect(errors).toEqual([]);
    expect(loop.tracks[0].phrases.map(p => p.length)).toEqual([0, MAX_LOOP_STEPS, MAX_LOOP_STEPS]);
    expect(parser.parse(full + '\n      rest').errors[0].message).toMatch(/phrase to at most/);
  });

  it.each([
    ['1 bar missing: keys', /Unknown phrase "missing".*keys.*verse.*lift-2/],
    ['1 bar verse: keys.bad', /Unknown phrase "bad"/],
    ['1 bar air.verse', /no named phrases/],
    ['1 bar unknown.verse', /Unknown track "unknown"/],
    ['1 bar keys.verse keys.lift-2', /only once/],
    ['1 bar keys keys.verse', /only once/],
    ['1 bar keys.', /track.phrase/],
    ['1 bar .verse', /track.phrase/],
    ['1 bar keys.verse.bad', /track.phrase/],
    ['1 bar 4bits: bass', /section a name/],
    ['1 bar : bass', /section a name/],
    ['1 bar verse:', /Name the tracks/],
  ])('pinpoints incorrect references in %s', (row, message) => {
    const { errors } = parser.parse('song\n  ' + row + '\n' + parts);
    expect(errors[0]).toEqual({ line: 2, message: expect.stringMatching(message) });
  });

  it.each([
    ['phrase verse', 1, /under a track/],
    ['loop dawn\n  phrase verse', 2, /under a track/],
    ['loop dawn\n  track part\n  phrase verse', 3, /inside a track/],
    ['loop dawn\n  track part\n    phrase', 3, /name/],
    ['loop dawn\n  track part\n    phrase a.b', 3, /name/],
    ['loop dawn\n  track part\n    phrase a\n    phrase a', 4, /already has/],
    ['loop dawn\n  track part\n    note a3\n    phrase verse', 3, /inside a phrase/],
    ['loop dawn\n  track part\n    phrase verse\n    rest', 4, /inside a phrase/],
    ['loop dawn\n  track part\n    phrase verse\n      phrase lift', 4, /directly under a track/],
    ['loop dawn\n  track part\n    phrase verse\n      step 1/4', 4, /on the track/],
    ['loop dawn\n  track part\n    phrase verse\n      volume 60', 4, /on the track/],
    ['loop dawn\n  track part\n    phrase verse\n      instrument felt', 4, /on the track/],
  ])('rejects invalid phrase declarations in %s', (doc, line, message) => {
    expect(parser.parse(doc).errors[0]).toEqual({ line, message: expect.stringMatching(message) });
  });
});

describe('Named phrases in CodeMirror', () => {
  it('keeps names intact, opens phrases, and aligns sibling phrases after chords', () => {
    const text = `song
  1 bar lift-2: keys.verse-a bass
loop dawn
  track keys
    step 1/4
    phrase verse-a
      note g3
        chord sus4
        chord dominant7
    phrase lift-2
      note f#4
      rest
  track bass
    note c2`;
    let state = EditorState.create({ extensions: [clarityLanguage, indentUnit.of('  '), indentOnInput()] });
    for (const char of text.replace(/^ +/gm, '')) {
      if (char === '\n') insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
      else state = state.update(state.replaceSelection(char), { userEvent: 'input.type' }).state;
    }
    expect(state.doc.toString()).toBe(text);
    const tokens = [];
    highlightTree(syntaxTree(state), classHighlighter, (from, to, cls) => {
      tokens.push([state.sliceDoc(from, to), cls]);
    });
    expect(tokens).toContainEqual(['phrase', 'tok-keyword']);
    expect(tokens).toContainEqual(['lift-2:', 'tok-keyword']);
    expect(tokens.filter(([word]) => word === 'verse-a')).toEqual([
      ['verse-a', 'tok-variableName'], ['verse-a', 'tok-variableName'],
    ]);
    const tidy = text.replace('\nloop', '\n\nloop') + '\n';
    // Tabs come out as two spaces a level; a ragged mix of tabs and
    // spaces is aligned by what each row is
    expect(formatDocument(text.replace(/^ +/gm, m => '\t'.repeat(m.length / 2)))).toBe(tidy);
    expect(formatDocument(text.replace(/^ +/gm, m => '\t' + ' '.repeat(Math.max(0, m.length - 3))))).toBe(tidy);
    expect(formatDocument(tidy)).toBe(tidy);
    expect(parser.parse(tidy).errors).toEqual([]);
  });
});
