import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { clarityLanguage } from '../src/editor/language.js';

function typed(doc, text) {
  let state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [clarityLanguage, indentUnit.of('  ')] });
  for (const c of text) {
    if (c === '\n') insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
    else state = state.update(state.replaceSelection(c), { userEvent: 'input.type' }).state;
  }
  return state.doc.toString();
}

describe('Enter after a section header', () => {
  it('indents the first line of the section', () => {
    expect(typed('oscillator lead', '\nwave sine')).toBe('oscillator lead\n  wave sine');
    expect(typed('master', '\nvolume 80')).toBe('master\n  volume 80');
    expect(typed('key f', '\nchord minor')).toBe('key f\n  chord minor');
  });
  it('keeps the section\'s indent for the lines after', () => {
    expect(typed('lfo wobble', '\nrate 3\ndepth 10')).toBe('lfo wobble\n  rate 3\n  depth 10');
  });
  it('leaves a variable, a comment and an attribute named like a section alone', () => {
    expect(typed('variable x = 1', '\nvariable y = 2')).toBe('variable x = 1\nvariable y = 2');
    expect(typed('# notes', '\nmaster')).toBe('# notes\nmaster');
    expect(typed('oscillator a\n  play sparkle', '\nwave sine')).toBe('oscillator a\n  play sparkle\n  wave sine');
  });
});
