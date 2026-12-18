/**
 * Panel -> text write-back, as pure functions.
 *
 * The document is the source of truth; a panel control changes only the
 * value on its line. Comments, indentation, a variable's range and the
 * caret (CodeMirror maps it through the small change) are left alone.
 */

/** The value as it should read in the text */
export function formatWriteBackValue(value) {
  if (value && typeof value === 'object') {
    // A component reference ({ type: 'component_ref', value: name }), or
    // the store's { value, modulation } wrapper around one
    if ('type' in value) return formatWriteBackValue(value.value);
    if ('value' in value) return formatWriteBackValue(value.value);
    return '';
  }
  if (typeof value === 'number') {
    // Slider steps like 0.1 add float noise (0.30000000000000004)
    return String(Number(value.toFixed(6)));
  }
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Where a trailing `# comment` starts (the parser skips whole-line ones).
 * The # must follow a space: `register c#4` is a value, not a comment.
 */
function commentStart(text, from) {
  const m = /\s#/.exec(text.slice(from));
  return m ? from + m.index + 1 : text.length;
}

/** End of the value: before any comment, trailing space dropped */
function trimEnd(text, from, to) {
  while (to > from && /\s/.test(text[to - 1])) to--;
  return to;
}

/**
 * The value's span within one line of text, as offsets into the line.
 * kind 'variable': `variable name = <value> [min, max] # comment`
 * kind 'attribute': `<indent><attribute> <value> # comment`
 * Returns { from, to, pad } where pad is text to put before an inserted
 * value (an attribute written with no value yet), or null if the line
 * isn't the expected shape.
 */
export function valueSpan(lineText, kind) {
  if (kind === 'variable') {
    const m = /^\s*variable\s+\w+\s*=\s*/.exec(lineText);
    if (!m) return null;
    const from = m[0].length;
    let end = commentStart(lineText, from);
    const range = lineText.slice(from, end).search(/\[[^\]]*\]\s*$/);
    if (range !== -1) end = from + range;
    return { from, to: trimEnd(lineText, from, end), pad: '' };
  }
  const m = /^(\s*)(\S+)/.exec(lineText);
  if (!m) return null;
  const afterName = m[0].length;
  const ws = /^[ \t]+/.exec(lineText.slice(afterName));
  if (!ws || lineText[afterName + ws[0].length] === '#' || afterName + ws[0].length >= lineText.length) {
    // `  filter` or `  filter # note`: no value yet, insert one after the name
    return { from: afterName, to: afterName, pad: ' ' };
  }
  const from = afterName + ws[0].length;
  return { from, to: trimEnd(lineText, from, commentStart(lineText, from)), pad: '' };
}

/**
 * The text change (absolute offsets) for a write-back on one document line.
 * `line` is { from, to, text, number }; `docLength` lets a deleted last line
 * take the newline before it. A null value (a reference set to none)
 * deletes the line. Returns null if the line can't be edited safely.
 */
export function writeBackChange(line, kind, value, docLength = Infinity) {
  if (value === null || value === undefined || value === '') {
    if (kind === 'variable') return null; // a variable always has a value
    const to = line.to < docLength ? line.to + 1 : line.to;
    const from = to === line.to && line.from > 0 ? line.from - 1 : line.from;
    return { from, to, insert: '' };
  }
  const span = valueSpan(line.text, kind);
  if (!span) return null;
  return {
    from: line.from + span.from,
    to: line.from + span.to,
    insert: span.pad + formatWriteBackValue(value),
  };
}

function sameOwner(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'component' ? a.name === b.name : a.scopeKey === b.scopeKey;
}

/**
 * The line a write-back edits: the one that wins when the text repeats
 * itself. A later `volume` line, a later `master` block's line, or a
 * redefined variable all override earlier ones, so the last match wins.
 * `lines` is the parser's source map (line number -> node).
 */
export function writeBackLine(lines, query) {
  let found = null;
  for (const [n, node] of lines) {
    if (!node || node.kind !== query.kind) continue;
    if (query.kind === 'variable') {
      // A section-local override never owns the original variable slider.
      if (node.name === query.name && !node.override) found = n;
    } else if (node.attribute === query.attribute && sameOwner(node.owner, query.owner)) {
      found = n;
    }
  }
  return found;
}

/** The source-map query for a panel control */
export function writeBackQuery(ownerType, name, attribute, triggerTypes) {
  if (ownerType === 'variable') return { kind: 'variable', name };
  const owner = triggerTypes.includes(ownerType)
    ? { kind: 'trigger', scopeKey: name ? `${ownerType}_${name}` : ownerType }
    : { kind: 'component', name };
  return { kind: 'attribute', attribute, owner };
}

/**
 * A slider range for a variable with none in the text, guessed from its
 * value. The panel guesses once per variable and keeps the guess, so
 * dragging to 0 doesn't shrink the slider to 0-1.
 */
export function guessVariableRange(value) {
  const v = Math.abs(Number(value) || 0);
  if (v <= 1) return { min: 0, max: 1, step: 0.01 };
  if (v <= 10) return { min: 0, max: 20, step: 0.1 };
  if (v <= 100) return { min: 0, max: 200, step: 1 };
  return { min: 0, max: v * 2, step: Math.max(1, Math.floor(v / 100)) };
}

/** Step for an explicit [min, max] range */
export function stepForRange(min, max) {
  const range = max - min;
  if (range <= 1) return 0.01;
  if (range <= 20) return 0.1;
  return 1;
}

/**
 * The range to show: the text's own, or the kept guess (widened, never
 * narrowed, if the value has moved past it). `kept` is the previous guess.
 */
export function variableSliderRange(value, min, max, kept = null) {
  if (min !== null && min !== undefined && max !== null && max !== undefined) {
    return { min, max, step: stepForRange(min, max), explicit: true };
  }
  const n = Number(value) || 0;
  if (kept && n >= kept.min && n <= kept.max) return kept;
  const guess = guessVariableRange(n);
  if (!kept) return { ...guess, min: Math.min(guess.min, n) };
  return {
    min: Math.min(kept.min, guess.min, n),
    max: Math.max(kept.max, guess.max),
    step: Math.min(kept.step, guess.step),
  };
}

/**
 * Where to write an attribute its owner doesn't set yet (a slider showing
 * an inherited value, moved): after the owner's last line of its own (and
 * any lines indented under that one, such as a modulation), at the indent
 * of its other lines, or two spaces in from its header. `lines` is the
 * source map, `textOf(n)` a document line's text, `lineCount` the number
 * of lines. Returns { after, indent }, or null if the owner isn't in the
 * text.
 */
export function insertionPoint(lines, query, textOf, lineCount) {
  if (!query || query.kind !== 'attribute') return null;
  const indentOf = (n) => /^[ \t]*/.exec(textOf(n) || '')[0];
  const isHeader = (node) => query.owner.kind === 'component'
    ? node.kind === 'component' && node.name === query.owner.name
    : node.kind === 'trigger' && node.scopeKey === query.owner.scopeKey;

  // The owner's last block (a later block is the one that wins)
  let header = null;
  for (const [n, node] of lines) if (node && isHeader(node)) header = n;
  if (header === null) return null;

  // The block runs until a line no deeper than its header (the next
  // component, section or variable)
  const headerIndent = indentOf(header).length;
  let last = header;
  let indent = null;
  for (const [n, node] of [...lines].sort((a, b) => a[0] - b[0])) {
    if (n <= header || !node) continue;
    if (indentOf(n).length <= headerIndent) break;
    if ((node.kind === 'attribute' || node.kind === 'modulation') && node.owner && sameOwner(node.owner, query.owner)) {
      last = n;
      if (indent === null && node.kind === 'attribute') indent = indentOf(n);
    }
  }
  // Lines indented under the owner's last line belong to it (a
  // modulation's own lines); right under the header, insert straight away
  let after = last;
  if (last !== header) {
    const base = indentOf(last).length;
    for (let n = last + 1; n <= lineCount; n++) {
      const text = textOf(n) || '';
      if (!text.trim()) continue;
      if (/^[ \t]*/.exec(text)[0].length <= base) break;
      after = n;
    }
  }
  return { after, indent: indent ?? indentOf(header) + '  ' };
}
