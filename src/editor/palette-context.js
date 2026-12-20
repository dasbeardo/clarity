/**
 * What the component palette (src/ui/tray.js) offers at the cursor, and
 * the change each offer makes. Pure functions of the text, so they can be
 * tested without an editor.
 *
 * Three places the cursor can be:
 * - top: outside every block. Every kind of component, to start a block.
 * - block: in a section or component. The settings it hasn't written yet,
 *   the document's components it could name (filter tone, effect room)
 *   and, on a number, the sources that could move it (modulation wob).
 * - value: after a setting's name. What can go there: the document's
 *   variables, the setting's choices, or the components it takes.
 */
import {
  COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, AttributeType, MODULATOR_TYPES, BUILT_IN_SOURCES,
} from '../dsl/schemas.js';
import { topBlocks } from './component-drop.js';

const isBlank = (line) => line.trim() === '';
const indentOf = (line) => line.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length;
const firstWord = (line) => line.trim().split(/\s+/, 1)[0] || '';
const isComment = (line) => line.trim().startsWith('#');

/** The document's top-level components and variables, read from the text */
export function documentNames(lines) {
  const components = [];
  const variables = [];
  const masterUses = new Set(); // names written in master's settings
  for (const b of topBlocks(lines)) {
    const text = lines[b.header].trim();
    const [type, name] = text.split(/\s+/);
    if (type === 'master') {
      for (let i = b.header + 1; i <= b.end; i++) {
        for (const w of lines[i].replace(/(^|\s)#.*$/, "").trim().split(/[\s,]+/).slice(1)) masterUses.add(w);
      }
    }
    if (type === 'variable') {
      const m = /^variable\s+([A-Za-z_]\w*)/.exec(text);
      if (m) variables.push(m[1]);
    } else if (COMPONENT_SCHEMAS[type] && name) {
      components.push({ type, name });
    }
  }
  return { components, variables, masterUses };
}

const schemaOf = (type) => COMPONENT_SCHEMAS[type] || TRIGGER_SCHEMAS[type] || null;

// The last line of `line`'s subtree: the lines after it indented deeper
function subtreeEnd(lines, line, limit) {
  const indent = indentOf(lines[line]);
  let end = line;
  for (let i = line + 1; i <= limit; i++) {
    if (isBlank(lines[i])) continue;
    if (indentOf(lines[i]) <= indent) break;
    end = i;
  }
  return end;
}

/**
 * The section or component the line belongs to: { line, indent, type,
 * name, schema, end, bodyIndent } or null. A component nested in an
 * instrument is its own owner. `end` is its last line.
 */
export function ownerAt(lines, i) {
  const blocks = topBlocks(lines);
  let block = blocks.find(b => i >= b.header && i <= b.end);
  // A blank but indented line just after a block (Enter at its end) is in it
  if (!block && isBlank(lines[i]) && /^[ \t]+$/.test(lines[i])) {
    block = [...blocks].reverse().find(b => b.end < i);
    if (block && blocks.some(b => b.start > block.end && b.start <= i)) block = null;
  }
  if (!block) return null;
  const header = lines[block.header].trim().split(/\s+/);
  let owner = { line: block.header, indent: 0, type: header[0], name: header[1] || null };

  // In an instrument, the oscillator (or any component) the line is under
  if (owner.type === 'instrument' && i > block.header) {
    for (let k = Math.min(i, block.end); k > block.header; k--) {
      if (isBlank(lines[k])) continue;
      const word = firstWord(lines[k]);
      const kIndent = indentOf(lines[k]);
      if (COMPONENT_SCHEMAS[word] && kIndent > 0 && (k === i || isBlank(lines[i]) || indentOf(lines[i]) > kIndent)) {
        owner = { line: k, indent: kIndent, type: word, name: lines[k].trim().split(/\s+/)[1] || null };
        break;
      }
    }
  }
  const schema = schemaOf(owner.type);
  if (!schema) return null;
  const end = Math.max(owner.line === block.header ? block.end : subtreeEnd(lines, owner.line, block.end), owner.line);
  let bodyIndent = owner.indent + 2;
  for (let k = owner.line + 1; k <= end; k++) {
    if (!isBlank(lines[k]) && !isComment(lines[k])) { bodyIndent = indentOf(lines[k]); break; }
  }
  return { ...owner, schema, end, bodyIndent };
}

// Where a setting's value starts on its line: after the name and a space
const VALUE_AT = /^([ \t]*)([A-Za-z_]\w*)([ \t]+)/;

/** The value's span on a line: { from, to } as columns, or null */
export function valueSpan(lineText) {
  const m = VALUE_AT.exec(lineText);
  if (!m) return null;
  const from = m[0].length;
  const hash = lineText.slice(from).search(/(^|\s)#/);
  let to = hash < 0 ? lineText.length : from + hash;
  while (to > from && /\s/.test(lineText[to - 1])) to--;
  return { from, to };
}

// The setting a line names, in its owner (modulation lines name their source)
function attributeOf(owner, word) {
  return word === 'modulation' ? null : owner.schema.attributes?.[word] || null;
}

const isNumeric = (attr) => !!attr?.acceptsModulation;

// velocity and key describe a note. Master, and what master uses, work on
// every note at once, so a live setting there has no note to read them
// from (the parser warns the same)
const NOTE_SOURCES = ['velocity', 'key'];
const noteless = (names, owner, attr) =>
  (owner.type === 'master' || names.masterUses.has(owner.name)) &&
  (!attr || attr.modulationTiming === 'live');

// Sources that can move a number: the document's modulators and the built-ins
function sourcesFor(names, owner, attr) {
  const accepts = new Set(attr?.acceptsModulation || [...MODULATOR_TYPES, ...Object.keys(BUILT_IN_SOURCES)]);
  const skip = noteless(names, owner, attr) ? NOTE_SOURCES : [];
  return [
    ...names.components.filter(c => accepts.has(c.type)).map(c => c.name),
    ...Object.keys(BUILT_IN_SOURCES).filter(s => accepts.has(s) && !skip.includes(s)),
  ];
}

/** What can be written as this setting's value: { group, values }[] */
function valueOptions(names, owner, word, attr) {
  if (word === 'modulation') {
    return [{ group: 'sources', values: sourcesFor(names, owner, null) }];
  }
  if (!attr) return [];
  const out = [];
  if (attr.type === AttributeType.COMPONENT_REF) {
    const accepts = new Set(attr.acceptsComponents || []);
    out.push({ group: 'components', values: names.components.filter(c => accepts.has(c.type) && c.name !== owner.name).map(c => c.name) });
  }
  if (attr.type === AttributeType.ENUM) {
    out.push({ group: 'choices', values: (attr.values || []).map(String) });
  }
  if (attr.canReference?.includes(AttributeType.VARIABLE_REF)) {
    out.push({ group: 'variables', values: names.variables });
  }
  return out.filter(g => g.values.length);
}

function ownerLabel(owner) {
  return owner.name ? `${owner.name} · ${owner.type}` : owner.type;
}

/**
 * What the palette offers with the cursor at `head` (an offset into
 * `text`): { kind: 'top' } or { kind: 'block' | 'value', heading, owner,
 * line, groups: [{ name, items }] }. Each item: { label, act }, where act
 * is { type: 'kind', kind } | { type: 'line', content, indent, at?, after? }
 * | { type: 'replace', line, value } | { type: 'modulate', source, line }.
 */
export function paletteContext(text, head) {
  const lines = text.split('\n');
  const line = text.slice(0, head).split('\n').length - 1;
  const col = head - (text.lastIndexOf('\n', head - 1) + 1);
  const owner = ownerAt(lines, line);
  if (!owner) return { kind: 'top' };
  const names = documentNames(lines);
  const lineText = lines[line];

  // After a setting's name: what goes there
  if (line !== owner.line && !isBlank(lineText) && !isComment(lineText)) {
    const m = VALUE_AT.exec(lineText);
    if (m && col >= m[0].length) {
      const word = m[2];
      const options = valueOptions(names, owner, word, attributeOf(owner, word));
      if (options.length) {
        return {
          kind: 'value',
          heading: `${word} · ${owner.name || owner.type}`,
          owner,
          line,
          groups: options.map(o => ({ name: o.group, items: o.values.map(v => ({ label: v, act: { type: 'replace', line, value: v } })) })),
        };
      }
    }
  }

  // In the block: settings to add, components to name, sources to move it
  const written = new Map(); // setting -> [line]
  for (let k = owner.line + 1; k <= owner.end; k++) {
    if (isBlank(lines[k]) || isComment(lines[k]) || indentOf(lines[k]) !== owner.bodyIndent) continue;
    const w = firstWord(lines[k]);
    if (!written.has(w)) written.set(w, []);
    written.get(w).push(k);
  }
  const place = blockPlace(lines, owner, line);
  const lineAct = (content) => ({ type: 'line', content, indent: owner.bodyIndent, ...place });

  const settings = [];
  const links = [];
  for (const [attrName, attr] of Object.entries(owner.schema.attributes || {})) {
    if (attr.type === AttributeType.COMPONENT_REF) {
      const accepts = new Set(attr.acceptsComponents || []);
      const named = new Set((written.get(attrName) || []).flatMap(k => {
        const span = valueSpan(lines[k]);
        return span ? lines[k].slice(span.from, span.to).split(/[\s,]+/).filter(Boolean) : [];
      }));
      for (const c of names.components) {
        if (!accepts.has(c.type) || c.name === owner.name) continue;
        if (attr.list && named.has(c.name)) continue;
        // A single reference already written is replaced; a list grows
        const existing = attr.list ? undefined : written.get(attrName)?.[0];
        links.push({
          label: `${attrName} ${c.name}`,
          act: existing !== undefined
            ? { type: 'replace', line: existing, value: c.name }
            : lineAct(`${attrName} ${c.name}`),
        });
      }
    }
    if (written.has(attrName) && !attr.list) continue;
    const value = attr.default === undefined || attr.default === null ? '' : String(attr.default);
    settings.push({ label: attrName, act: lineAct(value === '' ? `${attrName} ` : `${attrName} ${value}`) });
  }

  const groups = [{ name: 'settings', items: settings }, { name: 'link', items: links }];

  // On a number (or a line nested under one): what could move it
  const target = numberLine(lines, owner, line);
  if (target !== null) {
    const attr = attributeOf(owner, firstWord(lines[target]));
    const present = new Set();
    for (let k = target + 1; k <= subtreeEnd(lines, target, owner.end); k++) {
      if (firstWord(lines[k]) === 'modulation') present.add(lines[k].trim().split(/\s+/)[1]);
    }
    const items = sourcesFor(names, owner, attr).filter(s => !present.has(s))
      .map(s => ({ label: s, act: { type: 'modulate', source: s, line: target } }));
    groups.push({ name: `move ${firstWord(lines[target])}`, items });
  }

  return {
    kind: 'block',
    heading: ownerLabel(owner),
    owner,
    line,
    groups: groups.filter(g => g.items.length),
  };
}

/** The number setting the line is, or is nested under, in its owner; or null */
export function numberLine(lines, owner, line) {
  if (line <= owner.line || line > owner.end || isBlank(lines[line])) return null;
  for (let k = line; k > owner.line; k--) {
    if (isBlank(lines[k]) || isComment(lines[k])) continue;
    if (indentOf(lines[k]) > owner.bodyIndent) continue;
    if (indentOf(lines[k]) < owner.bodyIndent) return null;
    return isNumeric(attributeOf(owner, firstWord(lines[k]))) ? k : null;
  }
  return null;
}

// Where a click puts a new line in the block: on the cursor's line if it
// is blank, otherwise after the cursor's line and what's nested under it
function blockPlace(lines, owner, line) {
  if (line > owner.line && isBlank(lines[line])) return { at: line };
  if (line === owner.line) return { after: owner.line };
  return { after: subtreeEnd(lines, line, owner.end) };
}

/**
 * Where a line dropped between lines `after` and `after + 1` goes in the
 * owner: never before its header, never past its end, never between a
 * setting and what's nested under it. Returns { after } or null (outside).
 */
export function dropPlace(lines, owner, after) {
  if (after < owner.line || after > owner.end) return null;
  let a = after;
  // (past the setting the gap falls inside of)
  while (a + 1 <= owner.end && (isBlank(lines[a + 1]) ? false : indentOf(lines[a + 1]) > owner.bodyIndent)) a++;
  return { after: a };
}

// Offsets of a line's start and end
function lineRange(lines, i) {
  const from = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
  return { from, to: from + lines[i].length };
}

/**
 * The change an act makes: { changes, caret }. `place` overrides where a
 * line goes ({ after } from a drop); `line` overrides the target line of
 * a replace or a modulate (a drop on another line).
 */
export function actChange(text, act, override = {}) {
  const lines = text.split('\n');
  if (act.type === 'line') {
    const pad = ' '.repeat(act.indent);
    const place = override.place || act;
    if (place.at !== undefined) {
      const { from, to } = lineRange(lines, place.at);
      const insert = pad + act.content;
      return { changes: { from, to, insert }, caret: from + insert.length };
    }
    const { to } = lineRange(lines, place.after);
    const insert = `\n${pad}${act.content}`;
    return { changes: { from: to, insert }, caret: to + insert.length };
  }
  if (act.type === 'replace') {
    const line = override.line ?? act.line;
    const { from } = lineRange(lines, line);
    const span = valueSpan(lines[line]);
    if (!span) {
      // `  wave` with no space yet: the value goes after it
      const end = from + lines[line].replace(/\s+$/, '').length;
      const insert = ` ${act.value}`;
      return { changes: { from: end, to: from + lines[line].length, insert }, caret: end + insert.length };
    }
    return {
      changes: { from: from + span.from, to: from + span.to, insert: act.value },
      caret: from + span.from + act.value.length,
    };
  }
  if (act.type === 'modulate') {
    const line = override.line ?? act.line;
    const end = subtreeEnd(lines, line, lines.length - 1);
    const { to } = lineRange(lines, end);
    const insert = `\n${' '.repeat(indentOf(lines[line]) + 2)}modulation ${act.source}`;
    return { changes: { from: to, insert }, caret: to + insert.length };
  }
  return null;
}

/**
 * Can a value item go on line `line` (a drop)? Only where the setting
 * there takes it. A modulate item needs a number setting.
 */
export function acceptsOn(text, act, line) {
  const lines = text.split('\n');
  if (line < 0 || line >= lines.length || isBlank(lines[line]) || isComment(lines[line])) return false;
  const owner = ownerAt(lines, line);
  if (!owner || line === owner.line) return false;
  if (act.type === 'modulate') {
    return indentOf(lines[line]) === owner.bodyIndent && isNumeric(attributeOf(owner, firstWord(lines[line])));
  }
  if (act.type === 'replace') {
    const word = firstWord(lines[line]);
    const options = valueOptions(documentNames(lines), owner, word, attributeOf(owner, word));
    return options.some(o => o.values.includes(act.value));
  }
  return false;
}
