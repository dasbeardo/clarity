/**
 * Cmd/Ctrl+Up/Down value nudging, schema-aware.
 *
 * Only a number that stands on its own is stepped: digits inside a name
 * (`osc2_vol`, `c4`) are left alone, and in `5-3` the minus is a
 * subtraction, not a sign.
 *
 * On an attribute line whose whole value is the number, step/min/max come
 * from the attribute's schema and the value snaps to the step grid (so
 * `attack 10` goes to 100, not 110). Any other number (a factor like
 * `* 0.5`, a term in an expression) steps by its own last digit. A
 * variable's value stays inside its [min, max] range. ENUM attributes
 * cycle their allowed values. Shift = coarse (x10).
 */
import { AttributeType, SchemaUtils } from '../dsl/schemas.js';

const WORDISH = /[\w.]/;

/**
 * The standalone number at (or touching) `pos` in `text`, or null.
 * @returns {{start:number, end:number, value:number, decimals:number}|null}
 */
export function findNumberAt(text, pos) {
  // Caret on a minus sign right before a digit: treat it as on the number
  if (text[pos] === '-' && /\d/.test(text[pos + 1] || '')) pos++;
  let start = pos;
  let end = pos;
  while (start > 0 && /[\d.]/.test(text[start - 1])) start--;
  while (end < text.length && /[\d.]/.test(text[end])) end++;
  const body = text.slice(start, end);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(body)) return null;

  // Part of a word (`osc2_vol`, `c4`, `2x`)? Then it isn't a number
  if (start > 0 && /[\w]/.test(text[start - 1])) return null;
  if (end < text.length && WORDISH.test(text[end])) return null;

  // A leading minus is a sign only when nothing it could subtract from
  // stands right before it (`5-3` is a sum; `-3`, `(-3`, `= -3` are signs)
  if (start > 0 && text[start - 1] === '-') {
    const before = text[start - 2];
    if (before === undefined || !/[\w.)\]]/.test(before)) start--;
  }

  const value = parseFloat(text.slice(start, end));
  if (Number.isNaN(value)) return null;
  const dot = body.indexOf('.');
  const decimals = dot < 0 ? 0 : body.length - dot - 1;
  return { start, end, value, decimals };
}

function findWordAt(text, pos) {
  let start = pos;
  let end = pos;
  while (start > 0 && /[\w]/.test(text[start - 1])) start--;
  while (end < text.length && /[\w]/.test(text[end])) end++;
  return start === end ? null : { start, end, value: text.slice(start, end) };
}

function attributeSchemaFor(node) {
  if (!node || (node.kind !== 'attribute' && node.kind !== 'modulation') || !node.owner) return null;
  return node.owner.kind === 'component'
    ? SchemaUtils.getAttributeSchema(node.owner.type, node.attribute, node.owner.model)
    : SchemaUtils.getTriggerAttributeSchema(node.owner.type, node.attribute);
}

function decimalsOf(n) {
  const s = String(n);
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

function round(n, decimals) {
  const f = 10 ** Math.min(decimals, 10);
  return Math.round(n * f) / f;
}

/**
 * Work out the edit a nudge makes to one line. Pure: no editor needed.
 *
 * @param {string} text - the line's text
 * @param {number} pos - caret offset within the line
 * @param {object|null} node - the source-map node for the line
 * @param {number} direction - +1 or -1
 * @param {boolean} coarse - Shift held (x10)
 * @returns {{from:number, to:number, insert:string}|null}
 */
export function nudgeLine(text, pos, node, direction, coarse = false) {
  const schema = attributeSchemaFor(node);

  // ENUM attributes cycle their values when the cursor is on one
  if (schema && schema.type === AttributeType.ENUM && Array.isArray(schema.values)) {
    const word = findWordAt(text, pos);
    const idx = word ? schema.values.indexOf(word.value) : -1;
    if (idx >= 0) {
      const next = schema.values[(idx + direction + schema.values.length) % schema.values.length];
      return { from: word.start, to: word.end, insert: next };
    }
  }

  const num = findNumberAt(text, pos);
  if (!num) return null;
  const factor = coarse ? 10 : 1;

  let step = 10 ** -num.decimals; // the number's own last digit
  let min = -Infinity;
  let max = Infinity;
  let snap = false;

  if (schema && node.kind === 'attribute' && Number.isFinite(schema.step)) {
    // Is the number the attribute's whole value (`attack 10`), not part
    // of an expression (`volume v * 2`)?
    const m = text.match(/^(\s*\S+\s+)(-?(?:\d+\.?\d*|\.\d+))\s*$/);
    if (m && m[1].length === num.start) {
      step = schema.step;
      snap = true;
      if (Number.isFinite(schema.min)) min = schema.min;
      if (Number.isFinite(schema.max)) max = schema.max;
    }
  } else if (/^\s*variable\s/.test(text)) {
    // `variable v = 50 [0, 100]`: the value keeps inside its range; the
    // range bounds themselves move freely
    const m = text.match(/^\s*variable\s+\w+\s*=\s*(-?(?:\d+\.?\d*|\.\d+))\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]\s*$/);
    if (m) {
      const valueStart = text.indexOf(m[1], text.indexOf('='));
      if (valueStart === num.start) {
        const a = parseFloat(m[2]);
        const b = parseFloat(m[3]);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          min = Math.min(a, b);
          max = Math.max(a, b);
        }
      }
    }
  }

  const delta = step * factor;
  const decimals = Math.max(num.decimals, decimalsOf(step));
  let next;
  if (snap) {
    // Move to the next point on the step grid in that direction
    // (a value off the grid counts its first step as reaching the grid)
    const units = num.value / step;
    const onGrid = Math.abs(units - Math.round(units)) < 1e-9;
    const base = onGrid ? Math.round(units) : (direction > 0 ? Math.floor(units) : Math.ceil(units));
    next = (base + direction * factor) * step;
  } else {
    next = num.value + direction * delta;
  }
  next = round(Math.min(max, Math.max(min, next)), decimals);
  if (Object.is(next, -0)) next = 0;

  // (at a limit the number is rewritten as is: the key is still handled)
  const insert = String(next);
  return { from: num.start, to: num.end, insert };
}

function makeCommand(getSourceMap, direction, coarse) {
  return (view) => {
    const { state } = view;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const sourceMap = getSourceMap ? getSourceMap() : null;
    const node = sourceMap ? sourceMap.lineToNode(line.number) : null;
    const edit = nudgeLine(line.text, head - line.from, node, direction, coarse);
    if (!edit) return false;
    if (edit.insert === line.text.slice(edit.from, edit.to)) return true; // at a limit
    view.dispatch({
      changes: { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert },
      selection: { anchor: line.from + edit.from + edit.insert.length },
    });
    return true;
  };
}

/**
 * @param {function} getSourceMap - returns the latest parse sourceMap (or null)
 */
export function makeIncrementCommand(getSourceMap, direction) {
  return makeCommand(getSourceMap, direction, false);
}

export function makeIncrementKeymap(getSourceMap) {
  return [
    { key: 'Mod-ArrowUp', run: makeCommand(getSourceMap, 1, false) },
    { key: 'Mod-ArrowDown', run: makeCommand(getSourceMap, -1, false) },
    { key: 'Shift-Mod-ArrowUp', run: makeCommand(getSourceMap, 1, true) },
    { key: 'Shift-Mod-ArrowDown', run: makeCommand(getSourceMap, -1, true) },
  ];
}
