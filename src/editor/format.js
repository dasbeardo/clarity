/**
 * Format Document: tidy indentation, spacing and blank lines without
 * changing what the document means.
 *
 *  - Indentation is rebuilt at two spaces per level from the indents as
 *    typed, so the parser reads the result exactly as it read the input,
 *    broken lines included: format tidies, it never repairs. Tabs and
 *    four-space indents come out even; a block that mixes tabs and spaces
 *    is aligned by what each row is.
 *  - A margin line is indented only when its first word is a known setting
 *    of the section above; anything unknown stays put, error and all.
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

  // 1. Levels from relative indentation, like the parser's scope stack.
  //    Each stack entry keeps the line's raw indent and the level it was
  //    given, so a line nested under a line that moved moves with it.
  const entries = []; // { kind: 'blank' | 'comment' | 'code', raw, content }
  for (const line of lines) {
    const content = line.trim();
    if (content === '') { entries.push({ kind: 'blank' }); continue; }
    const raw = rawIndent(line);
    if (content.startsWith('#')) entries.push({ kind: 'comment', raw, content });
    else entries.push({ kind: 'code', raw, pad: line.match(/^[ \t]*/)[0], content: tidyCode(content) });
  }

  // Format only tidies; it never repairs. A line keeps the nesting its
  // indentation gives it, as the parser reads it, with two exceptions:
  //  - a line at the left margin that can't start a section is indented
  //    under the section above only when its first word is a known
  //    attribute there (`chord minor` under `pad 2`, `modulation vib`
  //    under `pitch 0`). Anything else stays exactly where it is, so a
  //    misspelled `oscilator b` keeps its error and its own lines.
  //  - in a ragged block (tabs mixed with spaces, or an odd number of
  //    spaces) rows are placed by what they
  //    are: tracks and notes in a loop, sections in a song, settings one
  //    level in, a component's settings two.
  const headers = new Set([
    'variable', 'loop', 'song',
    ...SchemaUtils.getAllComponentTypes(),
    ...SchemaUtils.getAllTriggerTypes(),
  ]);
  const componentTypes = new Set(['voice', ...SchemaUtils.getAllComponentTypes()]);
  const isAttributeOf = (type, word, model) => (componentTypes.has(type)
    ? !!SchemaUtils.getAttributeSchema(type, word, model)
    : !!SchemaUtils.getTriggerAttributeSchema(type, word));

  // Mark the code lines of each ragged block
  {
    let block = [];
    const close = () => {
      const pads = block.map(e => e.pad).filter(Boolean);
      const gcd = (a, b) => (b ? gcd(b, a % b) : a);
      const unit = pads.reduce((u, p) => gcd(u, rawIndent(p)), 0);
      const ragged = new Set(pads.join('')).size > 1 || unit % 2 === 1;
      // In an even block each distinct indent becomes one level, so every
      // line stays shallower, level with or deeper than every other line
      // exactly as it was: the parser reads it the same
      const ranks = [...new Set([0, ...block.map(e => e.raw)])].sort((a, b) => a - b);
      for (const e of block) { e.ragged = ragged; e.rank = ranks.indexOf(e.raw); }
      block = [];
    };
    for (const e of entries) {
      if (e.kind !== 'code') continue;
      if (e.raw === 0) close();
      block.push(e);
    }
    close();
  }

  let section = null;   // the level-0 header above: { kind }, or null
  let component = null; // a component inside a section: { type, pad }
  let eventLevel = 0;   // inside a loop: where event rows sit
  let stack = [];       // open lines: { raw, level }
  let prevCode = null;
  let base = 0;         // level of the margin line that opened this block

  for (const e of entries) {
    if (e.kind !== 'code') continue;
    const kind = kindOf(e.content);
    if (e.raw === 0) stack = [];
    while (stack.length && stack.at(-1).raw >= e.raw) stack.pop();
    // (an indented line with nothing above it to belong to stays indented)
    let level = stack.length ? stack.at(-1).level + 1 : Math.min(e.raw, 1);
    e.role = 'attribute';

    if (e.raw === 0) {
      if (headers.has(kind)) {
        section = { kind };
        component = null;
        eventLevel = kind === 'loop' ? 1 : 0;
        if (kind !== 'variable') e.role = 'header';
      } else {
        // (not one with lines of its own below it, other than modulation:
        // that is a section with a word the parser doesn't know)
        const ownLines = entries.slice(entries.indexOf(e) + 1)
          .filter(x => x.kind === 'code');
        const end = ownLines.findIndex(x => x.raw === 0);
        const hasBody = ownLines.slice(0, end < 0 ? undefined : end)
          .some(x => kindOf(x.content) !== 'modulation');
        const tucked = section && !hasBody && tuck(kind);
        if (tucked) level = tucked;
        else { section = null; component = null; eventLevel = 0; e.role = 'stray'; }
      }
    } else {
      // Where the row goes by what it is (applied in a ragged block only)
      let guess = null;
      if (section?.kind === 'song' && /^\d+$/.test(kind)) {
        guess = 1;
      } else if (eventLevel) {
        guess = loopLevel(kind);
      } else if (section && kind === 'modulation') {
        if (prevCode.role === 'attribute') {
          guess = kindOf(prevCode.content) === 'modulation' ? prevCode.level : prevCode.level + 1;
        }
      } else if (section && kind !== 'variable' && section.kind !== 'variable') {
        const holder = SchemaUtils.getTriggerSchema(section.kind)?.canContainComponents;
        if (holder && componentTypes.has(kind) && !isAttributeOf(section.kind, kind)) {
          // A modeled voice has its own controls, identified by the second word.
          const model = kind === 'voice' ? e.content.split(' ')[1] : undefined;
          component = { type: kind, pad: e.pad, model };
          e.role = 'header';
          guess = 1;
        } else if (component && e.ragged) {
          // Typed with the same (or less) indentation as the component
          // header, only the component's own setting stays under it
          const own = isAttributeOf(component.type, kind, component.model) && !isAttributeOf(section.kind, kind);
          guess = component.pad.startsWith(e.pad) && !own ? 1 : 2;
        } else {
          guess = 1;
        }
      }
      if (!e.ragged) level = base + e.rank;
      else if (guess != null) level = guess;
      if (component && e.role !== 'header' && level <= 1) component = null;
    }
    e.level = level;
    if (e.raw === 0) base = level;
    // (a tucked margin line opens for every indented line below it, as
    // the next run will read them once it is indented)
    stack.push({ raw: e.raw === 0 && level > 0 ? -1 : e.raw, level });
    prevCode = e;

    // Where a margin line goes, or null to leave it at the margin
    function tuck(word) {
      if (section.kind === 'song') return /^\d+$/.test(word) ? 1 : null;
      if (eventLevel) return loopLevel(word);
      if (word === 'modulation') {
        // Under the setting or variable directly above, unless that
        // already has a modulation (which this one would replace)
        return prevCode && prevCode.role === 'attribute' && kindOf(prevCode.content) !== 'modulation'
          ? prevCode.level + 1 : null;
      }
      if (isAttributeOf(section.kind, word)) { component = null; return 1; }
      if (component && isAttributeOf(component.type, word, component.model)) return 2;
      return null;
    }
    function loopLevel(word) {
      if (word === 'track') { eventLevel = 2; return 1; }
      if (word === 'phrase') {
        if (eventLevel < 2) return null;
        eventLevel = 3;
        return 2;
      }
      if (['step', 'volume', 'instrument'].includes(word)) return Math.min(eventLevel, 2);
      if (word === 'note' || word === 'rest') return eventLevel;
      if (word === 'chord') return eventLevel + 1;
      return null;
    }
  }

  // Deepest level an indented comment can keep: inside the block above
  {
    const open = [];
    let prev = null;
    for (const e of entries) {
      if (e.kind === 'code') {
        while (open.length && open.at(-1).raw >= e.raw) open.pop();
        open.push(e);
        prev = e;
      } else if (e.kind === 'comment') {
        // The level its own indentation gives it, without opening a scope
        const inside = open.filter(o => o.raw < e.raw);
        e.own = e.raw === 0 ? 0 : (inside.length ? inside.at(-1).level + 1 : 0);
        e.maxOwn = prev ? prev.level + 1 : 0;
      }
    }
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
