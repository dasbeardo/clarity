/**
 * Panel layout decisions that don't need the DOM: how a section is titled,
 * which sections share a card, how variables group. Used by panel.js.
 */

// Only the display of a calculation is rounded. Keep literals, the
// evaluator, the audio signal and the text at their original precision.
export function expressionReadout(value) {
  if (!Number.isFinite(value) || Number.isInteger(value)) return value;
  return Math.abs(value) >= 1000 ? Number(value.toFixed(1)) : Number(value.toPrecision(4));
}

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

/**
 * Elements inherit what they don't set expressly. An attribute is
 * inherited when its schema names a section it `inherits` from (an
 * oscillator's envelope stages take master's) or gives the level it has
 * `unset` (a key's volume is 100).
 */
export function isInherited(attrSchema) {
  return !!attrSchema && (!!attrSchema.inherits || attrSchema.unset !== undefined);
}

/**
 * The value in effect for an inherited attribute the owner doesn't set:
 * { value, from }, where `from` is the section it comes from ('master') or
 * 'unset'. Null if the attribute isn't inherited. `triggers` is the
 * store's triggers; `resolve(raw, schema)` turns a written value (a number,
 * a variable, an expression) into a number. Follows the engine's rule
 * (src/engine/voice.js envelopeOf): the section's line, else its default.
 */
export function inheritedValue(attrSchema, attrName, { triggers = {}, triggerSchemas = {}, resolve = (raw) => raw } = {}) {
  if (!isInherited(attrSchema)) return null;
  const parent = attrSchema.inherits;
  if (parent) {
    const parentSchema = triggerSchemas[parent]?.attributes?.[attrName];
    const raw = triggers[parent]?.attributes?.[attrName];
    const isSet = raw !== null && raw !== undefined &&
      !(typeof raw === 'object' && !raw.type && 'value' in raw && (raw.value === null || raw.value === undefined));
    let value = isSet ? resolve(raw, parentSchema) : undefined;
    if (value === null || value === undefined) value = parentSchema?.default;
    if (value === null || value === undefined) value = attrSchema.unset ?? attrSchema.default;
    return { value, from: parent };
  }
  return { value: attrSchema.unset, from: 'unset' };
}

/**
 * The attributes a card shows: those written, in the order written, then
 * each inherited one the owner leaves unset (shown with the value it takes)
 */
export function shownAttributes(written = {}, schemaAttributes = {}) {
  const names = Object.keys(written);
  for (const [name, attrSchema] of Object.entries(schemaAttributes)) {
    // (`hideUnset`: shown only once written, like unison on an oscillator)
    if (!(name in written) && isInherited(attrSchema) && !attrSchema.ui?.hideUnset) names.push(name);
  }
  return names;
}

/**
 * The one line a card's folded inherited rows show: their names, then
 * where they come from ("attack, decay, sustain, release from master"), or
 * "inherited" when they come from different places.
 */
export function foldLabel(names, sources) {
  const from = new Set(sources);
  return `${names.join(', ')} ${from.size === 1 ? [...from][0] : 'inherited'}`;
}
