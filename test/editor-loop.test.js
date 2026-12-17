import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, insertNewlineAndIndent, undoDepth } from '@codemirror/commands';
import { indentOnInput, indentUnit, syntaxTree } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { clarityLanguage } from '../src/editor/language.js';
import { loopLineExtension, markLoopLine } from '../src/editor/editor.js';
import { formatDocument } from '../src/editor/format.js';

function editor(doc) {
  let state = EditorState.create({
    doc, selection: { anchor: doc.length },
    extensions: [clarityLanguage, indentUnit.of('  '), indentOnInput(), history(), loopLineExtension],
  });
  return {
    get state() { return state; },
    dispatch(spec) { state = state.update(spec).state; },
    type(text) {
      for (const c of text) {
        if (c === '\n') insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
        else state = state.update(state.replaceSelection(c), { userEvent: 'input.type' }).state;
      }
    },
  };
}

describe('Loop notation in CodeMirror', () => {
  it('separates the track instrument choice from the named instrument declaration', () => {
    const view = editor('loop glow');
    view.type('\ntrack keys\ninstrument Soft-2\nnote c4');
    const phrase = 'loop glow\n  track keys\n    instrument Soft-2\n    note c4';
    expect(view.state.doc.toString()).toBe(phrase);
    const sound = editor(phrase + '\ninstrument Soft-2');
    sound.type('\nattack 5\noscillator body\nwave sine\noscillator chime\nvolume 10\ninstrument reed\noscillator flute');
    expect(sound.state.doc.toString()).toBe([
      phrase, 'instrument Soft-2', '  attack 5', '  oscillator body', '    wave sine',
      '  oscillator chime', '    volume 10', 'instrument reed', '  oscillator flute',
    ].join('\n'));
    const tokens = [];
    highlightTree(syntaxTree(sound.state), classHighlighter, (from, to, cls) => {
      tokens.push([sound.state.sliceDoc(from, to), cls]);
    });
    expect(tokens).toContainEqual(['instrument', 'tok-keyword']);
    expect(tokens).toContainEqual(['instrument', 'tok-propertyName']);
    expect(tokens.filter(([name]) => name === 'Soft-2')).toEqual([
      ['Soft-2', 'tok-variableName'], ['Soft-2', 'tok-variableName'],
    ]);
  });

  it('formats nested components while keeping a dedented release on the instrument', () => {
    const messy = 'loop a\n   track keys\n   instrument  felt\n  note c4\ninstrument felt\n\toscillator  body\n\t\tattack 12\n\trelease 350';
    const expected = 'loop a\n  track keys\n    instrument felt\n    note c4\n\ninstrument felt\n  oscillator body\n    attack 12\n  release 350\n';
    expect(formatDocument(messy)).toBe(expected);
    expect(formatDocument(expected)).toBe(expected);
  });

  it('indents a typed loop, its chord changes and subsequent events', () => {
    const view = editor('master\n  tempo 96\n  ');
    view.type('loop dusk\nstep 1/8\nnote c4 chord major7 for 4\nnote g3\nchord sus4 for 2\nchord dominant7 for 2\nrest for 2\nnote f4');
    expect(view.state.doc.toString()).toBe([
      'master', '  tempo 96', 'loop dusk', '  step 1/8', '  note c4 chord major7 for 4',
      '  note g3', '    chord sus4 for 2', '    chord dominant7 for 2', '  rest for 2', '  note f4',
    ].join('\n'));
  });

  it('steps into tracks, aligns siblings and returns from nested chords while typing', () => {
    const view = editor('loop crossing');
    view.type('\nstep 1/16\ntrack high-light\nvolume 65\nnote g4\nchord sus4 for 2\nchord dominant7\ntrack keys\nstep 1/8\nnote f#4\nrest');
    const expected = [
      'loop crossing', '  step 1/16', '  track high-light', '    volume 65', '    note g4',
      '      chord sus4 for 2', '      chord dominant7', '  track keys', '    step 1/8', '    note f#4', '    rest',
    ].join('\n');
    expect(view.state.doc.toString()).toBe(expected);
    const tokens = [];
    highlightTree(syntaxTree(view.state), classHighlighter, (from, to, cls) => {
      tokens.push([view.state.sliceDoc(from, to), cls]);
    });
    expect(tokens).toContainEqual(['track', 'tok-keyword']);
    expect(tokens).toContainEqual(['high-light', 'tok-variableName']);
    expect(tokens).toContainEqual(['f#4', 'tok-variableName']);
    expect(tokens).toContainEqual(['volume', 'tok-propertyName']);
  });

  it('formats track settings and events without carrying their depth into the next section', () => {
    const messy = [
      'loop crossing', '\tstep   1/16', '   track  high-light', '\tvolume 65', '  note g4',
      '  chord sus4 for 2', '     chord dominant7', '  # keyboard', '     track keys', '\tstep 1/8',
      '   note f#4', '     rest', 'note f#4', '  chord minor',
    ].join('\n');
    const expected = [
      'loop crossing', '  step 1/16', '  track high-light', '    volume 65', '    note g4',
      '      chord sus4 for 2', '      chord dominant7', '  # keyboard', '  track keys', '    step 1/8',
      '    note f#4', '    rest', '', 'note f#4', '  chord minor', '',
    ].join('\n');
    expect(formatDocument(messy)).toBe(expected);
    expect(formatDocument(expected)).toBe(expected);
  });

  it('formats ragged steps without absorbing a following note trigger', () => {
    const messy = 'master\n  tempo 96\nloop dusk\n\tstep   1/8\n   note   g3\n\tchord sus4   for 2\n    chord dominant7 for 2\n    rest\nnote c4\n  chord major\n';
    const clean = [
      'master', '  tempo 96', '', 'loop dusk', '  step 1/8', '  note g3',
      '    chord sus4 for 2', '    chord dominant7 for 2', '  rest', '', 'note c4', '  chord major', '',
    ].join('\n');
    expect(formatDocument(messy)).toBe(clean);
    expect(formatDocument(clean)).toBe(clean);
  });

  it('distinguishes pitches with sharps, inline comments and ordinary note triggers', () => {
    const { state } = editor('loop first-take\n  note f#3 chord minor7 for 2 # ring\nnote c#4\n  chord minor');
    const tokens = [];
    highlightTree(syntaxTree(state), classHighlighter, (from, to, cls) => {
      tokens.push([state.sliceDoc(from, to), cls]);
    });
    expect(tokens).toEqual([
      ['loop', 'tok-keyword'], ['first-take', 'tok-variableName'],
      ['note', 'tok-propertyName'], ['f#3', 'tok-variableName'], ['chord', 'tok-propertyName'],
      ['minor7', 'tok-string'], ['for', 'tok-propertyName'], ['2', 'tok-number'], ['# ring', 'tok-comment'],
      ['note', 'tok-keyword'], ['c#4', 'tok-variableName'], ['chord', 'tok-propertyName'], ['minor', 'tok-variableName'],
    ]);
  });

  it('marks the section and its sounding note together in document order', () => {
    const view = editor('song\n  1 bar high # intro\nloop rain\n  track high\n    note d5');
    markLoopLine(view, 5, 2);
    const iter = view.state.facet(EditorView.outerDecorations)[0].iter();
    expect(view.state.sliceDoc(iter.from, iter.to)).toBe('1 bar high');
    iter.next();
    expect(view.state.sliceDoc(iter.from, iter.to)).toBe('note d5');
    markLoopLine(view, null, 2);
    expect(view.state.facet(EditorView.outerDecorations)[0].size).toBe(1);
    expect(undoDepth(view.state)).toBe(0);
  });

  it('underlines only event text without disturbing selection or undo history', () => {
    const view = editor('loop dusk\n  note f#3 for 2  # ring\n  rest');
    const { selection } = view.state;
    const mark = () => view.state.facet(EditorView.outerDecorations)[0].iter();
    markLoopLine(view, 2);
    const marked = view.state;
    expect(marked.sliceDoc(mark().from, mark().to)).toBe('note f#3 for 2');
    markLoopLine(view, 2);
    expect(view.state).toBe(marked);
    markLoopLine(view, 3);
    expect(view.state.sliceDoc(mark().from, mark().to)).toBe('rest');
    markLoopLine(view, null);
    expect(mark().value).toBeNull();
    expect(view.state.selection.eq(selection)).toBe(true);
    expect(undoDepth(view.state)).toBe(0);
    markLoopLine(view, 3);
    view.type(' for 2');
    expect(mark().value).toBeNull();
    markLoopLine(view, 20);
    expect(mark().value).toBeNull();
    expect(undoDepth(view.state)).toBe(1);
  });
});
