/**
 * Panel layout decisions that don't need the DOM: how a section is titled,
 * which sections share a card, how variables group. Used by panel.js.
 */

/**
 * A section's title as the document writes it: the store's internal
 * `key_1`, `pad_3`, `play_sparkle` print as "key 1", "pad 3", "play sparkle"
 * (only the type's own underscore goes; a name may have its own).
 */
export function sectionTitle(scopeKey) {
  const s = String(scopeKey);
  const i = s.indexOf('_');
  return i < 0 ? s : `${s.slice(0, i)} ${s.slice(i + 1)}`;
}

/**
 * A key or pad section that only sets values (a chord, a strum) and holds no
 * components of its own. Several of these share one compact card.
 */
export function isCompactKeySection(trigger) {
  if (!trigger) return false;
  const attrs = Object.keys(trigger.attributes || {});
  if (attrs.length === 0) return false;
  const comps = Object.values(trigger.components || {});
  return comps.every((instances) => Object.keys(instances || {}).length === 0);
}

/**
 * Label for one control in the shared card: the key alone for its chord
 * ("1"), the key and the attribute for anything else ("9 mode").
 */
export function compactControlLabel(scopeKey, attrName, attrLabel = attrName) {
  const key = sectionTitle(scopeKey).replace(/^\S+\s/, '');
  return attrName === 'chord' ? key : `${key} ${attrLabel}`;
}

/** Title of the shared card for a type: "chord keys", "chord pads" */
export function compactCardTitle(type) {
  return `chord ${type}s`;
}

/**
 * Variables in document order, in runs of consecutive lines (a blank line
 * in the document starts a new run). Variables without a line go last.
 */
export function groupVariables(vars) {
  const sorted = [...vars].sort((a, b) => {
    if (a.lineNumber === null || a.lineNumber === undefined) return 1;
    if (b.lineNumber === null || b.lineNumber === undefined) return -1;
    return a.lineNumber - b.lineNumber;
  });
  const groups = [];
  let current = [];
  let last = null;
  for (const v of sorted) {
    if (last === null || v.lineNumber === last + 1) current.push(v);
    else {
      if (current.length) groups.push(current);
      current = [v];
    }
    last = v.lineNumber;
  }
  if (current.length) groups.push(current);
  return groups;
}
