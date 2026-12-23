/**
 * What a controller part drives, read from the document, and the text
 * edits that bind it. Pure functions over the text and the parsed store,
 * so the drawing (src/ui/controller-view.js) and the tests share them.
 *
 * Bindings use the language as it is:
 *   a knob, strip or pedal (cc)   ->  cc 74 / controls brightness
 *   a pad (channel 10, 36-51)     ->  pad 3 / chord minor
 *   a key                         ->  note c4 / chord major
 *   the pitch strip (bend)        ->  master / bend 2
 */
import { COMPONENT_SCHEMAS } from '../dsl/schemas.js';
import { valueSpan, formatWriteBackValue } from './write-back.js';

const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

/** MIDI note number as HOT MIX writes it: 60 -> c4 */
export function noteName(midi) {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export const PAD_CHANNEL = 10;
export const PAD_FIRST_NOTE = 36;

/**
 * The section a part drives: { kind: 'cc' | 'pad' | 'note' | 'bend',
 * header, scopeKey, title }. `message` is a control's message
 * (src/controllers/spec.js messageOf), or { type: 'note', number } for one key.
 */
export function targetOf(message) {
  if (!message) return null;
  if (message.type === 'cc') {
    return { kind: 'cc', number: message.number, header: `cc ${message.number}`, scopeKey: `cc_${message.number}`, title: `cc ${message.number}` };
  }
  if (message.type === 'bend') {
    return { kind: 'bend', header: 'master', scopeKey: 'master', title: 'pitch bend' };
  }
  if (message.type === 'note') {
    // A pad that names its number (src/controllers/spec.js), else channel 10, 36-51
    const named = message.pad !== undefined;
    const pad = named ? message.pad : message.number - PAD_FIRST_NOTE + 1;
    if ((named || message.channel === PAD_CHANNEL) && pad >= 1 && pad <= (named ? 64 : 16)) {
      return { kind: 'pad', number: pad, header: `pad ${pad}`, scopeKey: `pad_${pad}`, title: `pad ${pad}` };
    }
    const name = noteName(message.number);
    return { kind: 'note', note: message.number, header: `note ${name}`, scopeKey: `note_${name}`, title: name };
  }
  return null;
}

const plain = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

/**
 * What the document says about a target: { bound, scopeKey (whose colour
 * to use), label (a word or two to draw beside it), value }.
 */
export function bindingOf(target, store) {
  if (!target || !store) return { bound: false, label: '' };
  const triggers = store.components?.triggers || {};
  if (target.kind === 'cc') {
    const name = plain(store.getTriggerAttribute(target.scopeKey, 'controls'));
    return triggers[target.scopeKey]
      ? { bound: !!name, scopeKey: target.scopeKey, label: name || '', value: name || null }
      : { bound: false, label: '' };
  }
  if (target.kind === 'bend') {
    const bend = plain(store.getTriggerAttribute('master', 'bend'));
    return { bound: bend !== 0, scopeKey: 'master', label: `± ${bend ?? 2}`, value: bend ?? 2 };
  }
  // A key: its own `note c4`, else `note c` for every C. A pad: `pad 3`
  let scopeKey = target.scopeKey;
  if (target.kind === 'note' && !triggers[scopeKey]) scopeKey = `note_${NAMES[target.note % 12]}`;
  if (!triggers[scopeKey]) return { bound: false, label: '' };
  const chord = plain(store.getTriggerAttribute(scopeKey, 'chord'));
  const mode = target.kind === 'pad' ? plain(store.getTriggerAttribute(scopeKey, 'mode')) : null;
  const label = [chord && chord !== 'none' ? chord : '', mode || ''].filter(Boolean).join(' ');
  return { bound: true, scopeKey, label, value: chord || null, own: scopeKey === target.scopeKey };
}

// ---------------------------------------------------------------------------
// Reading the text

const indentOf = (line) => line.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length;
const blank = (line) => line.trim() === '';
const sameHeader = (line, header) => indentOf(line) === 0
  && line.replace(/\s#.*$/, '').trim().replace(/\s+/g, ' ') === header;

/** 0-based first and last line of the section `header` (at the margin), or null */
export function sectionBounds(lines, header) {
  const start = lines.findIndex(l => sameHeader(l, header));
  if (start < 0) return null;
  let end = start;
  for (let i = start + 1; i < lines.length; i++) {
    if (blank(lines[i])) continue;
    if (indentOf(lines[i]) === 0) break;
    end = i;
  }
  return { start, end };
}

/** Index of the section's own `attr` line (not one inside a nested component), or -1 */
function attributeLine(lines, bounds, attr) {
  let childIndent = null;
  for (let i = bounds.start + 1; i <= bounds.end; i++) {
    const l = lines[i];
    if (blank(l) || l.trim().startsWith('#')) continue;
    const ind = indentOf(l);
    if (childIndent === null) childIndent = ind;
    if (ind !== childIndent) continue;
    if (l.trim().split(/\s+/)[0] === attr) return i;
  }
  return -1;
}

/** Where a new section of this type goes: after the last one of its type (-1: none) */
function newSectionAt(lines, header) {
  const type = header.split(' ')[0];
  let after = -1;
  for (let i = 0; i < lines.length; i++) {
    if (indentOf(lines[i]) !== 0 || lines[i].trim().split(/\s+/)[0] !== type) continue;
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (blank(lines[j])) continue;
      if (indentOf(lines[j]) === 0) break;
      end = j;
    }
    after = end;
  }
  return after;
}

// ---------------------------------------------------------------------------
// Editing the text. Each takes the document and returns the new document.

/**
 * Set `attr value` in the section `header`, adding the line, or the whole
 * section, if it isn't written yet. Only the value changes on an existing
 * line (a comment after it stays).
 */
export function setAttribute(text, header, attr, value) {
  const lines = text.split('\n');
  const bounds = sectionBounds(lines, header);
  const written = formatWriteBackValue(value);
  if (bounds) {
    const at = attributeLine(lines, bounds, attr);
    if (at >= 0) {
      const span = valueSpan(lines[at], 'attribute');
      if (!span) return text;
      lines[at] = lines[at].slice(0, span.from) + span.pad + written + lines[at].slice(span.to);
    } else {
      // Under the header, at the indent its lines already use
      const next = lines.slice(bounds.start + 1, bounds.end + 1).find(l => !blank(l));
      const indent = next ? next.match(/^[ \t]*/)[0] : '  ';
      lines.splice(bounds.start + 1, 0, `${indent}${attr} ${written}`);
    }
    return lines.join('\n');
  }
  const block = [header, `  ${attr} ${written}`];
  const after = newSectionAt(lines, header);
  if (after >= 0) {
    // Right after the last section of its kind
    lines.splice(after + 1, 0, ...block);
    return lines.join('\n');
  }
  while (lines.length && blank(lines[lines.length - 1])) lines.pop();
  const body = lines.length ? [...lines, '', ...block] : block;
  return `${body.join('\n')}\n`;
}

/** Take `attr` out of section `header` (no change when it isn't there) */
export function removeAttribute(text, header, attr) {
  const lines = text.split('\n');
  const bounds = sectionBounds(lines, header);
  if (!bounds) return text;
  const at = attributeLine(lines, bounds, attr);
  if (at < 0) return text;
  lines.splice(at, 1);
  return lines.join('\n');
}

/** Take the whole section `header` out, with a blank line beside it */
export function removeSection(text, header) {
  const lines = text.split('\n');
  const bounds = sectionBounds(lines, header);
  if (!bounds) return text;
  let { start, end } = bounds;
  const lastEmpty = end + 1 === lines.length - 1 && lines[end + 1] === '';
  if (end + 1 < lines.length && blank(lines[end + 1]) && !lastEmpty) end++;
  else if (start > 0 && blank(lines[start - 1])) start--;
  lines.splice(start, end - start + 1);
  return lines.join('\n');
}

/** `variable name = value [min, max]`, after the last variable, else at the top under any opening comment */
export function addVariable(text, name, value, min, max) {
  const line = `variable ${name} = ${formatWriteBackValue(value)} [${formatWriteBackValue(min)}, ${formatWriteBackValue(max)}]`;
  const lines = text.split('\n');
  let last = -1;
  lines.forEach((l, i) => { if (indentOf(l) === 0 && /^variable\s/.test(l)) last = i; });
  if (last >= 0) {
    lines.splice(last + 1, 0, line);
    return lines.join('\n');
  }
  let at = 0;
  while (at < lines.length && (blank(lines[at]) || lines[at].trim().startsWith('#'))) at++;
  // Keep an opening comment block apart from the new line
  const insert = at < lines.length ? [line, ''] : [line];
  lines.splice(at, 0, ...insert);
  return lines.join('\n');
}

/** A name not yet taken: `base`, else base_2, base_3... */
export function freeName(base, taken) {
  const clean = String(base).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^(\d)/, '_$1');
  if (!taken.has(clean)) return clean;
  let i = 2;
  while (taken.has(`${clean}_${i}`)) i++;
  return `${clean}_${i}`;
}

/**
 * Bind cc `n` to a component's setting: a variable takes the setting's
 * value and range, the setting reads the variable, and `cc n` controls it.
 */
export function wireSetting(text, { cc, type, component, attribute, value, min, max, name }) {
  let out = setAttribute(text, `${type} ${component}`, attribute, name);
  out = addVariable(out, name, value, min, max);
  return setAttribute(out, `cc ${cc}`, 'controls', name);
}

// ---------------------------------------------------------------------------
// What a cc can drive

const NUMERIC = new Set(['number', 'integer', 'percentage', 'time_ms', 'time_sec', 'frequency']);

/**
 * The choices for a knob: the document's variables (with their ranges)
 * and every component setting written as a plain number, which a knob
 * can take over through a new variable.
 */
export function ccChoices(store, sourceMap) {
  const variables = [];
  const settings = [];
  if (!store) return { variables, settings };
  for (const [name, info] of store.nameRegistry || []) {
    if (info.type !== 'variable' || info.scope !== 'global') continue;
    const meta = store.getVariableMetadata(name) || {};
    variables.push({ name, value: meta.value, min: meta.min ?? null, max: meta.max ?? null });
  }
  const seen = new Set();
  const lines = sourceMap?.lines ? [...sourceMap.lines.entries()].sort((a, b) => a[0] - b[0]) : [];
  for (const [, node] of lines) {
    if (!node || node.kind !== 'attribute' || node.owner?.kind !== 'component') continue;
    const { type, name } = node.owner;
    const component = store.getComponent(name);
    if (!component || component.scope !== 'global') continue;
    const schema = COMPONENT_SCHEMAS[type]?.attributes?.[node.attribute];
    if (!schema || !NUMERIC.has(schema.type) || schema.min === undefined || schema.max === undefined) continue;
    const value = plain(component.attributes?.[node.attribute]);
    if (typeof value !== 'number') continue;
    const key = `${name}.${node.attribute}`;
    if (seen.has(key)) continue;
    seen.add(key);
    settings.push({ type, component: name, attribute: node.attribute, value, min: schema.min, max: schema.max });
  }
  return { variables, settings };
}

/** Chords offered for a pad or key, most used first */
export const QUICK_CHORDS = ['major', 'minor', 'dominant7', 'major7', 'minor7', 'sus4', 'diminished', 'add9'];

/** Pitch bend ranges offered for the pitch strip, in semitones */
export const BEND_RANGES = [1, 2, 7, 12, 24];
