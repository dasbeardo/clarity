/**
 * Format Document: tidy indentation, spacing and blank lines without
 * changing what the document means.
 *
 *  - Indentation is rebuilt from the nesting the parser sees (a line is a
 *    child of the nearest less-indented line above it), at two spaces per
 *    level. Tabs, three-space indents and ragged dedents all come out even.
 *  - Runs of spaces inside a line become one; variable ranges read [a, b].
 *  - Blank lines: none inside a section; at most one between sections; one
 *    added between sections of different kinds (and between components),
 *    while same-kind one-liners like `pad` or `cc` groups stay as written.
 *  - Comments keep their text and move with the section they sit above.
 */
import { SchemaUtils } from '../dsl/schemas.js';
import { changeBetween } from './doc-merge.js';

const INDENT = '  ';

function rawIndent(line) {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 2; // the parser counts a tab as two spaces
    else break;
  }
  return n;
}

function tidyCode(content) {
  let out = content.replace(/\s+/g, ' ');
  if (out.startsWith('variable ')) {
    out = out
      .replace(/\s*=\s*/, ' = ')
      .replace(/\[\s*([^,\]]*?)\s*,\s*([^\]]*?)\s*\]/, '[$1, $2]');
  }
  return out;
}

function kindOf(content) {
  return content.split(' ')[0];
}

export function formatDocument(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  // 1. Levels from relative indentation, like the parser's scope stack
  const stack = [0];
  const entries = []; // { kind: 'blank' | 'comment' | 'code', level, content }
  for (const line of lines) {
    const content = line.trim();
    if (content === '') { entries.push({ kind: 'blank' }); continue; }
    const r = rawIndent(line);
    if (content.startsWith('#')) {
      // The level its own indentation gives it, without opening a scope
      let depth = stack.length;
      while (depth > 1 && stack[depth - 1] > r) depth--;
      const own = r > stack[depth - 1] ? depth : depth - 1;
      entries.push({ kind: 'comment', content, own });
      continue;
    }
    while (stack.length > 1 && stack.at(-1) > r) stack.pop();
    if (r > stack.at(-1)) stack.push(r);
    entries.push({ kind: 'code', level: stack.length - 1, pad: line.match(/^[ \t]*/)[0], content: tidyCode(content) });
  }

  // A line at the left edge that can't start a section (an attribute like
  // `chord minor`, or a `modulation` line) was meant to be indented: put
  // it under the section above, and a modulation under its attribute
  const headers = new Set([
    'variable', 'loop', 'song',
    ...SchemaUtils.getAllComponentTypes(),
    ...SchemaUtils.getAllTriggerTypes(),
  ]);
  // (one level below the line above, so a second run reads it the same way)
  const componentTypes = new Set(['voice', ...SchemaUtils.getAllComponentTypes()]);
  let inSong = false, inInstrument = false, componentPad = null;
  // Event rows sit inside the loop, a track, or a phrase within a track.
  let eventLevel = 0;
  let prevCode = null;
  for (const e of entries) {
    if (e.kind === 'comment') {
      // Deepest level an indented comment can keep: inside the block above
      e.maxOwn = prevCode ? prevCode.level + 1 : 0;
      continue;
    }
    if (e.kind !== 'code') continue;
    const kind = kindOf(e.content);
    if (e.level === 0 && headers.has(kind)) {
      // Only an indented instrument or note can belong to a track.
      eventLevel = kind === 'loop' ? 1 : 0;
      inSong = kind === 'song';
      inInstrument = kind === 'instrument';
      componentPad = null;
    } else if (inSong && /^\d+$/.test(kind)) {
      e.level = 1;
    } else if (inInstrument) {
      // Component headers are siblings. A dedented envelope setting
      // belongs to the whole instrument, even after an oscillator.
      if (componentTypes.has(kind)) {
        componentPad = e.pad || INDENT;
        e.level = 1;
      } else if (kind === 'modulation') {
        e.level = componentPad ? 3 : 2;
      } else {
        if (kind === 'variable' ||
            (componentPad?.startsWith(e.pad) && SchemaUtils.getTriggerAttributeSchema('instrument', kind))) {
          componentPad = null;
        }
        e.level = componentPad ? 2 : 1;
      }
    } else if (eventLevel && kind === 'track') {
      e.level = 1;
      eventLevel = 2;
    } else if (eventLevel >= 2 && kind === 'phrase') {
      e.level = 2;
      eventLevel = 3;
    } else if (eventLevel && ['step', 'volume', 'instrument'].includes(kind)) {
      e.level = Math.min(eventLevel, 2);
    } else if (eventLevel && ['note', 'rest', 'chord'].includes(kind)) {
      // Only chord changes nest inside a note, even after ragged typing.
      e.level = kind === 'chord' ? eventLevel + 1 : eventLevel;
    } else if (e.level === 0 && prevCode) {
      e.level = kind === 'modulation' ? prevCode.level + 1 : 1;
    }
    prevCode = e;
  }

  // A comment takes the level of the code line below it (or 0 at the end),
  // except a comment at the end of a block, before a dedent: it keeps its
  // own indentation, so it stays inside the block it was written in
  let nextLevel = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'code') nextLevel = e.level;
    else if (e.kind === 'comment') {
      const own = Math.min(e.own, e.maxOwn);
      e.level = own > nextLevel ? own : nextLevel;
    }
  }

  // 2. Group into sections: a level-0 code line, the comments directly
  //    above it, and everything nested below it. Blank lines inside a
  //    section are dropped; a blank before a section is remembered.
  const sections = []; // { lines, kind, blankBefore, multiline }
  let current = null;
  let pending = [];        // level-0 comments waiting for their section
  let pendingBlank = false; // was there a blank before the pending comments
  let gap = false;          // blank seen since the last non-blank line

  const flushComments = () => {
    if (!pending.length) return;
    current = { lines: pending, kind: '#', blankBefore: pendingBlank, multiline: false };
    sections.push(current);
    pending = [];
  };

  for (const e of entries) {
    if (e.kind === 'blank') { gap = true; continue; }

    if (e.level === 0 && e.kind === 'comment') {
      if (pending.length && gap) flushComments();
      if (!pending.length) pendingBlank = gap;
      pending.push(e);
    } else if (e.level === 0) {
      if (pending.length && gap) flushComments();
      const blankBefore = pending.length ? pendingBlank : gap;
      current = { lines: [...pending, e], kind: kindOf(e.content), blankBefore, multiline: false };
      sections.push(current);
      pending = [];
    } else if (!current) {
      // Indented text before any section: keep it as its own section
      current = { lines: [e], kind: '', blankBefore: gap, multiline: true };
      sections.push(current);
    } else {
      current.lines.push(e);
      current.multiline = true;
    }
    gap = false;
  }
  flushComments();

  // 3. Blank lines between sections
  const out = [];
  sections.forEach((section, i) => {
    if (i > 0) {
      const prev = sections[i - 1];
      const needsBlank = section.blankBefore
        || prev.kind !== section.kind
        || (componentTypes.has(section.kind) && (prev.multiline || section.multiline));
      if (needsBlank) out.push('');
    }
    for (const line of section.lines) out.push(INDENT.repeat(line.level) + line.content);
  });

  return out.length ? out.join('\n') + '\n' : '';
}

/**
 * Editor command: format in place as one undoable change, touching only
 * the span that differs so the cursor stays where it was.
 */
export function formatDocumentCommand(view) {
  const before = view.state.doc.toString();
  const after = formatDocument(before);
  if (after === before) return true;

  view.dispatch({
    changes: changeBetween(before, after),
    userEvent: 'input.format',
  });
  return true;
}
