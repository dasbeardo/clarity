import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentOnInput, indentUnit, syntaxTree } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { clarityLanguage } from '../src/editor/language.js';
import { formatDocument } from '../src/editor/format.js';

function typed(text) {
  let state = EditorState.create({ extensions: [clarityLanguage, indentUnit.of('  '), indentOnInput()] });
  for (const char of text) {
    if (char === '\n') insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
    else state = state.update(state.replaceSelection(char), { userEvent: 'input.type' }).state;
  }
  return state.doc.toString();
}

describe('Song notation in CodeMirror', () => {
  it('keeps the count, unit and track references separate, even for a track named beat', () => {
    const doc = 'song # intro\n  2 bars high-light beat\n  1 bar keys\n\n  3 beats high-light # break\n  1 beat beat';
    const state = EditorState.create({ doc, extensions: [clarityLanguage] });
    const tokens = [];
    highlightTree(syntaxTree(state), classHighlighter, (from, to, cls) => {
      tokens.push([state.sliceDoc(from, to), cls]);
    });
    expect(tokens).toEqual([
      ['song', 'tok-keyword'], ['# intro', 'tok-comment'],
      ['2', 'tok-number'], ['bars', 'tok-propertyName'], ['high-light', 'tok-variableName'], ['beat', 'tok-variableName'],
      ['1', 'tok-number'], ['bar', 'tok-propertyName'], ['keys', 'tok-variableName'],
      ['3', 'tok-number'], ['beats', 'tok-propertyName'], ['high-light', 'tok-variableName'], ['# break', 'tok-comment'],
      ['1', 'tok-number'], ['beat', 'tok-propertyName'], ['beat', 'tok-variableName'],
    ]);
  });

  it('opens the song at the left edge after a nested chord and aligns the rows', () => {
    const input = 'loop sky\ntrack keys\nnote g3\nchord major\nsong\n1 bar keys\n# lift\n2 beats keys';
    expect(typed(input)).toBe('loop sky\n  track keys\n    note g3\n      chord major\nsong\n  1 bar keys\n  # lift\n  2 beats keys');
  });

  it('opens the next section at the left edge after a song', () => {
    expect(typed('song\n1 bar keys\nloop sky\ntrack keys\nnote c4'))
      .toBe('song\n  1 bar keys\nloop sky\n  track keys\n    note c4');
    expect(typed('song\n1 bar keys\ninstrument soft\nattack 5'))
      .toBe('song\n  1 bar keys\ninstrument soft\n  attack 5');
    expect(typed('song\n1 bar keys\nmaster')).toBe('song\n  1 bar keys\nmaster');
    expect(typed('song\n1 bar keys\noscillator bell')).toBe('song\n  1 bar keys\noscillator bell');
  });

  it('formats every duration row as a sibling and preserves section boundaries', () => {
    const messy = 'loop sky\n\ttrack high-light\n\t\tnote c4\nsong\n\t2   bars  high-light\n\n# hold\n      1 bar high-light # end\n1 beat high-light\nmaster\n  tempo 96';
    const expected = [
      'loop sky', '  track high-light', '    note c4', '',
      'song', '  2 bars high-light', '  # hold', '  1 bar high-light # end', '  1 beat high-light', '',
      'master', '  tempo 96', '',
    ].join('\n');
    expect(formatDocument(messy)).toBe(expected);
    expect(formatDocument(expected)).toBe(expected);
  });
});
