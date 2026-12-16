import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo, undoDepth } from '@codemirror/commands';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import {
  addPhrase, addSong, appendSteps, changeStep, changeTrackInstrument, changeTrackVolume,
} from '../src/editor/loop-edits.js';

schemas.initializeChordValues();
const parser = new Parser(schemas, new InstanceStore());
function parse(text) {
  const result = parser.parse(text);
  expect(result.errors).toEqual([]);
  return result.loop;
}

// Use the strip's cursor convention and check the entire edit undoes as one.
function edit(text, gesture) {
  const state = EditorState.create({ doc: text, extensions: [history()] });
  const score = parse(text);
  const changes = gesture(state.doc, score.tracks[0], score.song);
  const first = Array.isArray(changes) ? changes[0] : changes;
  const next = state.update({ changes, selection: { anchor: first.from + first.insert.length } }).state;
  expect(undoDepth(next)).toBe(1);
  undo({ state: next, dispatch: tr => expect(tr.newDoc.eq(state.doc)).toBe(true) });
  const updated = next.doc.toString();
  const loop = parse(updated);
  return { text: updated, loop, track: loop.tracks[0], line: next.doc.lineAt(next.selection.main.head).number };
}

describe('Writing named phrases', () => {
  it('promotes a track with settings between notes and preserves its comments, chords and rest', () => {
    const head = 'loop mist\n\ttrack keys # lower\n\t\tvolume 40';
    const notes = '\n\t\t# start here\n\t\tnote G#3\n\t\t\tchord sus4\n\t\t\tchord dominant7 # resolve';
    const step = '\n\t\t# pulse\n\t\tstep 1/4';
    const tail = '\n\ttrack air\n\t\tnote g4\nmaster\n  tempo 100';
    const result = edit(head + notes + step + '\n\n\t\trest' + tail, addPhrase);
    expect(result.text).toBe(head + step + '\n\t\tphrase verse' + notes.replaceAll('\n', '\n\t') +
      '\n\n\t\t\trest\n\t\tphrase chorus' + tail);
    expect(result.track.phrases.map(p => [p.name, p.length, p.step])).toEqual([
      ['verse', 3, 1/4], ['chorus', 0, 1/4],
    ]);
    expect(result.line).toBe(result.track.phrases[1].line);
  });

  it.each([true, false])('leaves labelled arrangements sounding the same with the song first = %s', songFirst => {
    const song = 'song\n  1 bar verse: keys air\n  2 bars chorus: air  keys\t # keys\n  1 beat break: keys\n  1 bar keys\n  2 bars far: air';
    const loop = 'loop dawn\n  track keys\n    note a3\n  track air\n    note g4';
    const text = songFirst ? song + '\n\n' + loop : loop + '\n\n' + song;
    const result = edit(text, addPhrase);
    expect(result.text).toBe(text
      .replace('air  keys', 'air  keys.verse').replace('break: keys', 'break: keys.verse')
      .replace('    note a3', '    phrase verse\n      note a3\n    phrase chorus'));
    expect(result.loop.song.sections.map(s => s.phrases?.keys)).toEqual(['verse', 'verse', 'verse', 'verse', undefined]);
    expect(result.line).toBe(result.track.phrases[1].line);
  });

  it('starts an empty track with one verse and avoids reusing a name', () => {
    const start = edit('loop dawn\n  track bells\n    step 1/4', addPhrase);
    expect(start.text).toBe('loop dawn\n  track bells\n    step 1/4\n    phrase verse');
    const two = edit(start.text, addPhrase);
    const three = edit(two.text, addPhrase);
    const four = edit(three.text + '\n    phrase part5', addPhrase);
    expect(four.track.phrases.map(p => p.name)).toEqual(['verse', 'chorus', 'bridge', 'part5', 'part6']);
    expect(four.line).toBe(four.track.phrases.at(-1).line);
  });

  it('writes into the chosen phrase using the surrounding indentation without disturbing siblings', () => {
    const head = 'loop dawn\n  track air\n     phrase verse\n         note f4\n     phrase chorus';
    const tail = '\n     phrase bridge\n         rest\n  track lower';
    const chords = ['note g3', '  chord sus4', '  chord major'];
    const result = edit(head + tail, (doc, t) => appendSteps(doc, t, chords, 'chorus'));
    expect(result.text).toBe(head + '\n         note g3\n           chord sus4\n           chord major' + tail);
    expect(result.track.phrases.map(p => p.length)).toEqual([1, 2, 1]);
    const first = edit(result.text, (doc, t) => appendSteps(doc, t, ['note g4']));
    expect(first.text).toBe(result.text.replace('note f4', 'note f4\n         note g4'));
    expect(appendSteps(null, first.track, ['rest'], 'missing')).toBeNull();
  });

  it('keeps new settings at track depth even with nested chord changes', () => {
    const head = 'loop dusk\n\ttrack bell';
    const tail = '\n\t\tphrase verse\n\t\t\tnote d3\n\t\t\t\tchord major\n\t\tphrase chorus';
    const step = edit(head + tail, (doc, t) => changeStep(doc, t, '1/4'));
    expect(step.text).toBe(head + '\n\t\tstep 1/4' + tail);
    const vol = edit(head + tail, (doc, t) => changeTrackVolume(doc, t, '55'));
    expect(vol.text).toBe(head + '\n\t\tvolume 55' + tail);
    const patch = 'instrument glass\n  oscillator soft';
    const sound = edit(head + tail, (doc, t) => changeTrackInstrument(doc, t, 'glass', patch));
    expect(sound.text).toBe(head + '\n\t\tinstrument glass' + tail + '\n\n' + patch);
  });

  it('addresses the first audible phrase explicitly if the default one is empty', () => {
    const loop = 'loop high\n  track upper\n    phrase draft\n    phrase lift\n      note c5\n  track low\n    note d3';
    const { doc } = EditorState.create({ doc: loop });
    const song = addSong(doc, parse(loop));
    expect(song.insert).toBe('\n\nsong\n  2 bars upper.lift\n  2 bars upper.lift low');
    expect(parse(loop + song.insert).song.sections.map(s => s.phrases.upper)).toEqual(['lift', 'lift']);
  });
});
