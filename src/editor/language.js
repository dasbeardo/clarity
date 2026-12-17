/**
 * CodeMirror language support for the Clarity DSL.
 *
 * The grammar is strictly line-shaped (indentation defines scope), so a
 * StreamLanguage is enough: the first word of a line decides its role,
 * everything after is values/references. Keyword sets derive from the
 * schemas, so new component/trigger types highlight without grammar work.
 */
import { StreamLanguage, HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { SchemaUtils } from '../dsl/schemas.js';

const ENUM_VALUES = new Set(['sine', 'square', 'sawtooth', 'triangle']);

function matchWord(stream, word) {
  return stream.match(new RegExp(`^${word}(?=\\s|$)`));
}

export const clarityLanguage = StreamLanguage.define({
  // `#` comments: lets Mod-/ (toggleComment) comment a line in and out
  languageData: { commentTokens: { line: '#' } },
  startState: () => ({ role: null }),
  token(stream, state) {
    if (stream.sol()) state.role = null;
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return 'comment';

    if (state.role === null) {
      // First word on the line decides its role
      if (matchWord(stream, 'variable')) {
        state.role = 'decl';
        return 'keyword';
      }
      // Sections start at the left edge; an indented trigger word (an
      // oscillator's `play sparkle`) is an attribute
      for (const w of stream.indentation() === 0 ? SchemaUtils.getAllTriggerTypes() : []) {
        if (matchWord(stream, w)) {
          state.role = 'decl';
          return 'keyword';
        }
      }
      for (const w of SchemaUtils.getAllComponentTypes()) {
        if (matchWord(stream, w)) {
          state.role = 'decl';
          return 'keyword';
        }
      }
      // `modulation` is a setting of the attribute above it, not a section,
      // so it falls through and is styled like any attribute word
      state.role = 'value';
      if (stream.match(/^[a-zA-Z_][\w]*/)) return 'propertyName';
    }

    if (stream.match(/^-?\d+\.?\d*/)) return 'number';
    if (stream.match(/^[+\-*/()=\[\],]/)) return 'operator';
    if (stream.match(/^[a-zA-Z_][\w]*/)) {
      if (state.role === 'decl') return 'variableName';
      return ENUM_VALUES.has(stream.current()) ? 'string' : 'variableName';
    }
    stream.next();
    return null;
  },
});

// Colors come from the design tokens in style.css (CSS variables resolve
// live inside CodeMirror's generated rules, so theme changes apply
// without re-configuring the editor)
export const clarityHighlightStyle = HighlightStyle.define([
  // Riso themes set --kw-weight (bold); --kw-line can underline in spot ink
  {
    tag: t.keyword,
    color: 'var(--syntax-keyword)',
    fontWeight: 'var(--kw-weight, inherit)',
    textDecorationLine: 'var(--kw-line, none)',
    textDecorationColor: 'var(--spot, transparent)',
    textDecorationThickness: '3px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  { tag: t.propertyName, color: 'var(--syntax-keyword)' },
  { tag: t.number, color: 'var(--syntax-number)', fontWeight: 'var(--num-weight, inherit)' },
  { tag: t.string, color: 'var(--syntax-string)' },
  { tag: t.variableName, color: 'var(--syntax-name)' },
  { tag: t.comment, color: 'var(--syntax-comment)' },
  { tag: t.operator, color: 'var(--text)' },
]);
