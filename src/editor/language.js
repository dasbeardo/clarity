/**
 * CodeMirror language support for the HOT MIX DSL.
 *
 * The grammar is strictly line-shaped (indentation defines scope), so a
 * StreamLanguage is enough: the first word of a line decides its role,
 * everything after is values/references. Keyword sets derive from the
 * schemas, so new component/trigger types highlight without grammar work.
 */
import { StreamLanguage, HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { SchemaUtils } from '../dsl/schemas.js';

const ENUM_VALUES = new Set(['sine', 'square', 'sawtooth', 'triangle', 'pulse', 'harmonics', 'shape']);
const components = SchemaUtils.getAllComponentTypes();
const sections = ['loop', 'variable', ...SchemaUtils.getAllTriggerTypes(), ...components];
const indentWords = ['track', 'phrase', 'step', 'volume', 'chord', ...sections];

function matchWord(stream, word) {
  return stream.match(new RegExp(`^${word}(?=\\s|$)`));
}

export const hotmixLanguage = StreamLanguage.define({
  startState: () => ({
    role: null, inLoop: false, loopIndent: 0, inTrack: false, trackBody: 0,
    inPhrase: false, phraseBody: 0,
    inSong: false, inInstrument: false, headerIndent: null, header: false,
  }),
  // `#` comments: lets Mod-/ (toggleComment) comment a line in and out
  languageData: {
    commentTokens: { line: '#' },
    indentOnInput: new RegExp('^ +(?:(?:' + indentWords.join('|') + ') |rest|song|master|play|bass)$'),
  },
  indent(state, text, context) {
    if (/^(loop|song)(?:\s|$)/.test(text)) return 0;
    if (state.inSong) {
      if (context.simulatedBreak !== null) return state.role === 'decl' ? context.unit : null;
      if (/^\d/.test(text)) return context.unit;
      // A song row always starts with a duration, so a section name
      // typed at the start of the next line can return to the margin.
      if (sections.includes(text.split(/\s+/, 1)[0])) return 0;
    }
    if (state.inInstrument) {
      if (context.simulatedBreak !== null) return state.headerIndent == null ? null : state.headerIndent + context.unit;
      if (/^instrument(?:\s|$)/.test(text)) return 0;
      if (context.lineIndent(context.pos) && components.includes(text.split(/\s+/, 1)[0])) return context.unit;
    }
    // Enter after a section's header (oscillator lead, master, key f…)
    // starts its first line, indented
    if (context.simulatedBreak !== null && state.header) return context.unit;
    if (!state.inLoop) return null;
    // Enter opens a loop, track or phrase. Each declaration returns to
    // its own level, even after a deeply nested chord change.
    const outer = state.loopIndent || context.unit;
    const track = state.inTrack ? state.trackBody || outer + context.unit : outer;
    const level = state.inPhrase ? state.phraseBody || track + context.unit : track;
    if (context.simulatedBreak !== null) return state.role === 'decl' ? level : null;
    if (/^track(?:\s|$)/.test(text)) return outer;
    if (/^chord(?:\s|$)/.test(text)) return level + context.unit;
    if (/^(step|volume|instrument|phrase)(?:\s|$)/.test(text) && context.lineIndent(context.pos)) return track;
    if (/^(note|rest)(?:\s|$)/.test(text) && context.lineIndent(context.pos)) return level;
    return null;
  },
  token(stream, state) {
    if (stream.sol()) {
      state.role = null;
      state.headerIndent = null;
      state.header = false;
    }
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return 'comment';

    if (state.role === null) {
      if (stream.indentation() === 0) {
        state.inInstrument = false;
        state.inLoop = !!matchWord(stream, 'loop');
        state.inSong = !state.inLoop && !!matchWord(stream, 'song');
        state.loopIndent = 0;
        state.inTrack = false;
        state.inPhrase = false;
        if (state.inLoop || state.inSong) {
          state.role = 'decl';
          return 'keyword';
        }
      } else if (state.inSong && stream.match(/^\d+/)) {
        state.role = 'duration';
        return 'number';
      } else if (state.inLoop) {
        state.loopIndent ||= stream.indentation();
        if (matchWord(stream, 'track')) {
          state.inTrack = true;
          state.trackBody = 0;
          state.inPhrase = false;
          state.role = 'decl';
          return 'keyword';
        }
        if (state.inTrack) state.trackBody ||= stream.indentation();
        if (state.inTrack && matchWord(stream, 'phrase')) {
          state.inPhrase = true;
          state.phraseBody = 0;
          state.role = 'decl';
          return 'keyword';
        }
        if (state.inPhrase && stream.indentation() > state.trackBody) state.phraseBody ||= stream.indentation();
        if (matchWord(stream, 'instrument')) {
          state.role = 'reference';
          return 'propertyName';
        }
        state.role = 'event';
        if (stream.match(/^[a-zA-Z_][\w]*/)) return 'propertyName';
      }
      // First word on the line decides its role
      if (matchWord(stream, 'variable')) {
        state.role = 'decl';
        return 'keyword';
      }
      // Sections start at the left edge; an indented trigger word (an
      // oscillator's `play sparkle`) is an attribute
      for (const w of stream.indentation() === 0 ? SchemaUtils.getAllTriggerTypes() : []) {
        if (matchWord(stream, w)) {
          if (w === 'instrument') {
            state.inInstrument = true;
            state.headerIndent = 0;
          }
          state.header = true;
          state.role = 'decl';
          return 'keyword';
        }
      }
      for (const w of components) {
        if (matchWord(stream, w)) {
          if (state.inInstrument) state.headerIndent = stream.indentation();
          state.header = stream.indentation() === 0;
          state.role = 'decl';
          return 'keyword';
        }
      }
      // `modulation` is a setting of the attribute above it, not a section,
      // so it falls through and is styled like any attribute word; the
      // modulators it names are links (the ruled look prints them magenta)
      if (matchWord(stream, 'modulation')) {
        state.role = 'modref';
        return 'propertyName';
      }
      state.role = 'value';
      if (stream.match(/^[a-zA-Z_][\w]*/)) return 'propertyName';
    }

    if (state.role === 'duration' && stream.match(/^(?:bars?|beats?)(?=\s|$)/)) {
      state.role = 'reference';
      return 'propertyName';
    }
    if (state.inSong && state.role === 'reference') {
      if (stream.match(/^[a-zA-Z_][\w-]*:/)) return 'keyword';
      if (stream.eat('.')) return 'operator';
    }
    if ((state.role === 'reference' || ((state.inLoop || state.inInstrument) && state.role === 'decl')) &&
        stream.match(/^[a-zA-Z_][\w-]*/)) return 'variableName';
    // Consume accidentals as part of the pitch before '#' starts a comment.
    if ((state.role === 'event' || state.role === 'decl') &&
        stream.match(/^[a-g][#b]?-?\d(?=\s|$)/i)) return 'variableName';
    if (state.role === 'event' && stream.match(/^(?:chord|for)(?=\s|$)/)) return 'propertyName';
    if (stream.match(/^-?\d+\.?\d*/)) return 'number';
    if (stream.match(/^[+\-*/()=\[\],]/)) return 'operator';
    if (stream.match(/^[a-zA-Z_][\w]*/)) {
      if (state.role === 'modref') return 'link';
      if (state.role === 'decl') return 'variableName';
      if (state.role === 'event') return 'string';
      return ENUM_VALUES.has(stream.current()) ? 'string' : 'variableName';
    }
    stream.next();
    return null;
  },
});

// Colors come from the design tokens in style.css (CSS variables resolve
// live inside CodeMirror's generated rules, so theme changes apply
// without re-configuring the editor)
export const hotmixHighlightStyle = HighlightStyle.define([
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
  { tag: t.propertyName, color: 'var(--syntax-attr, var(--syntax-keyword))' },
  { tag: t.link, color: 'var(--syntax-link, var(--syntax-name))' },
  { tag: t.number, color: 'var(--syntax-number)', fontWeight: 'var(--num-weight, inherit)' },
  { tag: t.string, color: 'var(--syntax-string)' },
  { tag: t.variableName, color: 'var(--syntax-name)' },
  { tag: t.comment, color: 'var(--syntax-comment)' },
  { tag: t.operator, color: 'var(--text)' },
]);
