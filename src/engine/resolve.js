/**
 * Attribute value resolution for the engine: follows { value, modulation }
 * wrappers, variable references (with scope chain), and math expressions.
 */
import { VOICE_SCHEMAS } from '../dsl/schemas.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
import { syncedNumber } from '../dsl/tempo-sync.js';

const DEFAULT_TEMPO = 100;

/** Master tempo as written (a number or a variable), in bpm */
export function tempoOf(store) {
  const raw = store.getTriggerAttribute ? store.getTriggerAttribute('master', 'tempo') : null;
  const tempo = resolveNumeric(store, raw, null, DEFAULT_TEMPO);
  return tempo > 0 ? tempo : DEFAULT_TEMPO;
}

/** A number read through variables stays inside its attribute's range */
function clampTo(range, n) {
  if (!range || typeof n !== 'number' || !Number.isFinite(n)) return n;
  return Math.max(range.min, Math.min(range.max, n));
}

function resolveSingle(store, value, scopeKey) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && value.range) {
    const raw = resolveUnclamped(store, value, scopeKey);
    if (raw && typeof raw === 'object' && 'value' in raw) return clampTo(value.range, Number(raw.value));
    return typeof raw === 'number' ? clampTo(value.range, raw) : raw;
  }
  return resolveUnclamped(store, value, scopeKey);
}

function resolveUnclamped(store, value, scopeKey) {

  if (typeof value === 'object' && value.type === 'variable_ref') {
    return store.resolveVariable(value.value, scopeKey);
  }

  // `1/8 bar`: a length that follows master tempo
  if (typeof value === 'object' && value.type === 'expression' && value.sync) {
    return syncedNumber(value.sync, tempoOf(store));
  }

  if (typeof value === 'object' && value.type === 'expression') {
    const resolver = (varName) => {
      const resolved = store.resolveVariable(varName, scopeKey);
      if (resolved === null || resolved === undefined) return null;
      return (typeof resolved === 'object' && 'value' in resolved) ? resolved.value : resolved;
    };
    return ExpressionEvaluator.evaluate(value.value, resolver);
  }

  return value;
}

/**
 * @returns {{ value: any, modulation: object|null }}
 */
export function resolveAttr(store, attrValue, scopeKey = null) {
  if (attrValue && typeof attrValue === 'object' &&
      (Object.prototype.hasOwnProperty.call(attrValue, 'value') ||
       Object.prototype.hasOwnProperty.call(attrValue, 'modulation')) &&
      !attrValue.type) {
    return {
      value: resolveSingle(store, attrValue.value, scopeKey),
      modulation: attrValue.modulation || null,
    };
  }
  return { value: resolveSingle(store, attrValue, scopeKey), modulation: null };
}

/**
 * Resolve to a finite number or the fallback. null/undefined/NaN/'' all
 * fall back (Number(null) === 0 must NOT count as a value).
 */
export function resolveNumeric(store, attrValue, scopeKey, fallback) {
  let v = resolveAttr(store, attrValue, scopeKey).value;
  if (v && typeof v === 'object' && 'value' in v) v = v.value;
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// Ordered by the model's four controls. A variable or expression can
// exceed its destination's range without changing the variable itself.
export function voiceValues(store, component, scopeKey) {
  const schema = VOICE_SCHEMAS[component.model];
  return Object.fromEntries(Object.entries(schema.attributes).map(([key, attr]) => {
    const n = resolveNumeric(store, component.attributes[key], scopeKey, attr.default);
    return [key, Math.max(attr.min, Math.min(attr.max, Math.round(n)))];
  }));
}
