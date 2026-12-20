/**
 * CodeMirror 6 editor for the Clarity document.
 *
 * Replaces the hand-rolled block/contenteditable editor: undo/redo, IME,
 * multi-line selection, paste, and caret behavior are native here.
 */
import { EditorView, keymap, drawSelection, Decoration } from '@codemirror/view';
import { EditorState, Annotation, Compartment, StateEffect, StateField, Transaction } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting, indentUnit, indentOnInput } from '@codemirror/language';
import { clarityLanguage, clarityHighlightStyle } from './language.js';
import { appearanceExtension } from './appearance.js';

// Marks transactions that originate from the instrument panel, so the sync
// pipeline can skip panel regeneration (replaces the isUpdatingFromText flag)
export const uiEditAnnotation = Annotation.define();

const setLoopLine = StateEffect.define();
const playing = Decoration.mark({ class: 'cm-loop-playing' });

// Source lines belong to one parsed document. Clear the marker on edits
// until the sequencer can supply a line from the new score.
export const loopLineExtension = StateField.define({
  create: () => null,
  update(lines, tr) {
    if (tr.docChanged) return null;
    for (const effect of tr.effects) if (effect.is(setLoopLine)) return effect.value;
    return lines;
  },
  provide: field => EditorView.outerDecorations.compute([field], state => {
    const lines = state.field(field);
    if (!lines) return Decoration.none;
    const marks = [];
    for (const line of lines) {
      if (!line) continue;
      const { from, text } = state.doc.line(line);
      const code = text.replace(/(?:^|\s)#.*/, '').trimEnd();
      if (code) marks.push(playing.range(from + code.search(/\S/), from + code.length));
    }
    return Decoration.set(marks, true);
  }),
});

/** Mark the current note and song section without moving the caret. */
export function markLoopLine(view, line, section = null) {
  const safe = n => Number.isInteger(n) && n > 0 && n <= view.state.doc.lines ? n : null;
  line = safe(line);
  section = safe(section);
  const current = view.state.field(loopLineExtension);
  if ((current?.[0] ?? null) === line && (current?.[1] ?? null) === section) return;
  view.dispatch({
    effects: setLoopLine.of(line || section ? [line, section] : null),
    annotations: Transaction.addToHistory.of(false),
  });
}

const clarityTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--text)',
  },
  '.cm-content': {
    caretColor: 'var(--accent)',
    padding: '20px',
    fontFamily: 'var(--font-mono)',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
  '.cm-loop-playing': {
    textDecorationLine: 'underline',
    textDecorationColor: 'var(--spot, var(--accent))',
    textDecorationThickness: '2px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--accent-soft)',
  },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--text-faint)',
  },
});

// Whether the editor sits on a dark ground, told to the browser (scrollbars,
// native controls); follows the theme through setEditorDark
const darkCompartment = new Compartment();
const darkFlag = (dark) => EditorView.darkTheme.of(!!dark);

/** Tell the editor whether the current theme is dark */
export function setEditorDark(view, dark) {
  view.dispatch({ effects: darkCompartment.reconfigure(darkFlag(dark)) });
}

// Tab indents the current line(s) by two spaces; Shift-Tab outdents.
// (Line-based like the old editor, not insert-at-cursor.)
export function indentLines(view) {
  const { state } = view;
  const lines = new Set();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; ; ) {
      const line = state.doc.lineAt(pos);
      lines.add(line.number);
      if (line.to >= range.to) break;
      pos = line.to + 1;
    }
  }
  const changes = state.changes([...lines].map(n => ({ from: state.doc.line(n).from, insert: '  ' })));
  // A cursor at the start of a line (a fresh empty one, above all) goes
  // after the new indent, so what is typed next is indented
  view.dispatch({ changes, selection: state.selection.map(changes, 1), userEvent: 'input.indent' });
  return true;
}

export function outdentLines(view) {
  const { state } = view;
  const changes = [];
  const seen = new Set();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; ; ) {
      const line = state.doc.lineAt(pos);
      if (!seen.has(line.number)) {
        seen.add(line.number);
        const m = /^ {1,2}/.exec(line.text);
        if (m) changes.push({ from: line.from, to: line.from + m[0].length });
      }
      if (line.to >= range.to) break;
      pos = line.to + 1;
    }
  }
  if (changes.length) view.dispatch({ changes, userEvent: 'delete.dedent' });
  return true;
}

/**
 * @param {object} opts
 * @param {Element} opts.parent - Mount point
 * @param {string} opts.doc - Initial document text
 * @param {Array} opts.extraKeymap - App keybindings (take precedence)
 * @param {Array} opts.extensions - Additional extensions (e.g. linter)
 * @param {function} opts.onDocChanged - (update) after any doc change
 * @param {function} opts.onCursorLine - (lineNumber, update) on selection moves
 * @param {boolean} opts.dark - The theme is dark (see setEditorDark)
 */
export function createEditor({ parent, doc, extraKeymap = [], extensions = [], onDocChanged, onCursorLine, dark = false }) {
  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && onDocChanged) {
      onDocChanged(update);
    }
    if ((update.selectionSet || update.docChanged) && onCursorLine) {
      const line = update.state.doc.lineAt(update.state.selection.main.head).number;
      onCursorLine(line, update);
    }
  });

  const state = EditorState.create({
    doc,
    extensions: [
      clarityLanguage,
      syntaxHighlighting(clarityHighlightStyle),
      history(),
      drawSelection(),
      indentUnit.of('  '),
      indentOnInput(),
      loopLineExtension,
      clarityTheme,
      // Long lines (mostly comments) wrap instead of running off the pane
      EditorView.lineWrapping,
      darkCompartment.of(darkFlag(dark)),
      appearanceExtension,
      keymap.of([
        ...extraKeymap,
        { key: 'Tab', run: indentLines, shift: outdentLines },
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      updateListener,
      ...extensions,
    ],
  });

  return new EditorView({ state, parent });
}
