import { describe, it, expect } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import { indentLines, outdentLines } from '../src/editor/editor.js';

// Only state and dispatch are used, so a stand-in view will do
function viewOf(doc, selection) {
  return {
    state: EditorState.create({ doc, selection }),
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };
}

describe('Tab indents', () => {
  it('a fresh empty line, with the cursor after the indent', () => {
    const view = viewOf('oscillator lead\n', { anchor: 16 });
    indentLines(view);
    expect(view.state.doc.toString()).toBe('oscillator lead\n  ');
    expect(view.state.selection.main.head).toBe(18);
  });

  it('a line already started, keeping the cursor where it was in the text', () => {
    const view = viewOf('master\nvolume 80', { anchor: 13 });
    indentLines(view);
    expect(view.state.doc.toString()).toBe('master\n  volume 80');
    expect(view.state.selection.main.head).toBe(15);
  });

  it('every line of a selection, and Shift-Tab takes it back', () => {
    const view = viewOf('a\nb\nc', EditorSelection.single(0, 3));
    indentLines(view);
    expect(view.state.doc.toString()).toBe('  a\n  b\nc');
    outdentLines(view);
    expect(view.state.doc.toString()).toBe('a\nb\nc');
  });
});
