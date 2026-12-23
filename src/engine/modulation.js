/**
 * Modulation, read the same way everywhere.
 *
 * An attribute's modulations are its own `modulation` line plus those of
 * any variable its value uses (a modulation under a variable acts as if it
 * were written under every attribute that uses the variable).
 *
 * Two ways a modulation is heard, by the attribute schema's
 * `modulationTiming`:
 *  - 'live': a modulator node is connected to the AudioParam (see
 *    component-factory createModulatorFor), so it moves while sounding
 *  - 'note': the modulation's value is computed here, in JavaScript, when
 *    a note (or an arpeggio or bass step) starts: arpeggio rate, envelope
 *    times, octave...
 *
 * The value of a source, `v`, is its shape times its depth: an lfo is
 * -1..1 x depth, an envelope 0..1 x depth, noise -1..1 x depth. Built-in
 * sources count as depth 100: velocity 0..1, key in octaves from middle C,
 * bend -1..1, pressure (aftertouch) 0..1. `deltaFor` turns v into a change of the attribute.
 */
import { ExpressionEvaluator } from '../dsl/expression.js';
import { BUILT_IN_SOURCES, COMPONENT_SCHEMAS, textRange } from '../dsl/schemas.js';
import { resolveNumeric } from './resolve.js';

export const BUILT_IN_DEPTH = 100;

export function isBuiltInSource(name) {
  return Object.hasOwn(BUILT_IN_SOURCES, name);
}

/** Variables a stored value uses (a variable_ref or an expression) */
export function variablesOf(value) {
  if (!value || typeof value !== 'object') return [];
  if (value.type === 'variable_ref') return [value.value];
  if (value.type === 'expression') {
    const check = ExpressionEvaluator.check(value.value);
    return check.ok ? check.variables : [];
  }
  return [];
}

function isWrapper(attrValue) {
  return !!attrValue && typeof attrValue === 'object' && !attrValue.type &&
    (Object.hasOwn(attrValue, 'value') || Object.hasOwn(attrValue, 'modulation'));
}

/**
 * Every modulation an attribute is under: its own lines, then its
 * variables' lines, all summed. Each is { type: 'component_ref', value,
 * amount, ... }. One line is stored as a reference, several as a list.
 */
export function modulationRefs(store, attrValue) {
  const refs = [];
  const add = (stored) => {
    for (const ref of [stored ?? []].flat()) {
      if (ref && ref.type === 'component_ref') refs.push(ref);
    }
  };
  let value = attrValue;
  if (isWrapper(attrValue)) {
    add(attrValue.modulation);
    value = attrValue.value;
  }
  for (const name of new Set(variablesOf(value))) {
    add(store.getVariableModulation ? store.getVariableModulation(name) : null);
  }
  return refs;
}

/** A modulation's amount (`* 0.5`, `* wobble`, `* wobble / 2`), live */
export function amountOf(store, ref, scopeKey) {
  const a = ref.amount;
  if (a === undefined || a === null) return 1;
  if (typeof a === 'number') return Number.isFinite(a) ? a : 1;
  return resolveNumeric(store, a, scopeKey, 1);
}

/** A short text for an amount, for signatures */
export function amountKey(ref) {
  const a = ref.amount;
  if (a && typeof a === 'object') return a.value;
  return String(a ?? 1);
}

/** Units in which a change scales with the value (no extra unit scale) */
export function isRelativeUnit(unit) {
  return unit === 'percentage' || unit === 'frequency';
}

/** How much a source value v moves an attribute whose value is `base` */
export function deltaFor(unit, v, base) {
  switch (unit) {
    case 'percentage': return (v / 100) * Math.abs(base ?? 1);
    case 'frequency': return (v / 100) * Math.abs(base || 440);
    case 'steps': return v / 100;
    default: return v; // 'absolute', 'cents'
  }
}

// ---------------------------------------------------------------------------
// Note-time evaluation
// ---------------------------------------------------------------------------

/**
 * `info` describes the moment: { origin, at, velocity, midi, bend, seed }.
 * origin is the key press (an lfo, envelope or noise counts from there),
 * at the moment being read; velocity 0..127, midi the note, bend -1..1.
 */

function lfoShape(wave, phase) {
  const p = phase - Math.floor(phase);
  switch (wave) {
    case 'square': return p < 0.5 ? 1 : -1;
    case 'sawtooth': { const q = p + 0.5; return 2 * (q - Math.floor(q)) - 1; }
    case 'triangle': { const q = p + 0.25; return 1 - 4 * Math.abs((q - Math.floor(q)) - 0.5); }
    default: return Math.sin(2 * Math.PI * p);
  }
}

function hash01(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function nameSeed(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 1000;
  return h;
}

/** Smooth random -1..1 */
function valueNoise(x) {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  const a = hash01(i) * 2 - 1;
  const b = hash01(i + 1) * 2 - 1;
  return a + (b - a) * s;
}

/** The attack-decay-sustain shape (0..1), as scheduleADS draws it */
function adsAt(elapsed, attack, decay, sustain) {
  const a = Math.max(0.003, attack);
  if (elapsed < a) return elapsed / a;
  const d = Math.max(0.003, decay);
  if (elapsed < a + d) return 1 + (sustain - 1) * ((elapsed - a) / d);
  return sustain;
}

const MAX_NESTING = 4;

/**
 * A component attribute's value at this moment, its own modulation
 * included (an lfo whose rate an envelope speeds up)
 */
function componentNumber(store, component, attr, scopeKey, info, seen) {
  const schema = COMPONENT_SCHEMAS[component.type]?.attributes?.[attr];
  const raw = component.attributes?.[attr];
  const base = resolveNumeric(store, raw, scopeKey, schema?.default ?? 0);
  return controlValue(store, raw, schema, scopeKey, base, info, seen);
}

/**
 * A source's value v (shape x depth) at info.at. Unknown names, and a
 * source already being read (a loop), are 0.
 */
export function sourceValue(store, name, scopeKey, info, seen = new Set()) {
  if (name === 'velocity') return info.velocity == null ? 0 : (info.velocity / 127) * BUILT_IN_DEPTH;
  if (name === 'key') return info.midi == null ? 0 : ((info.midi - 60) / 12) * BUILT_IN_DEPTH;
  if (name === 'bend') return (info.bend || 0) * BUILT_IN_DEPTH;
  if (name === 'pressure') return Math.max(0, Math.min(1, info.pressure || 0)) * BUILT_IN_DEPTH;
  const component = store.getComponent(name);
  if (!component || seen.has(name) || seen.size > MAX_NESTING) return 0;
  const inner = new Set(seen).add(name);
  const num = (attr, at = info.at) => componentNumber(store, component, attr, scopeKey, { ...info, at }, inner);
  const elapsed = Math.max(0, (info.at ?? 0) - (info.origin ?? info.at ?? 0));
  const start = info.origin ?? info.at ?? 0;

  switch (component.type) {
    case 'lfo': {
      const wave = (component.attributes?.wave && typeof component.attributes.wave === 'object'
        ? component.attributes.wave.value : component.attributes?.wave) || 'sine';
      // Phase is the rate summed over the time since the key press, so an
      // lfo whose rate moves keeps a continuous phase
      const rateMoves = modulationRefs(store, component.attributes?.rate).length > 0;
      let phase;
      if (!rateMoves || elapsed === 0) {
        phase = Math.max(0, num('rate')) * elapsed;
      } else {
        const steps = 32;
        const dt = elapsed / steps;
        phase = 0;
        for (let k = 0; k < steps; k++) phase += Math.max(0, num('rate', start + (k + 0.5) * dt)) * dt;
      }
      return lfoShape(wave, phase) * num('depth');
    }
    case 'noise': {
      const x = elapsed * Math.max(0.01, num('rate')) + (info.seed || 0) * 1000 + nameSeed(name);
      return valueNoise(x) * num('depth');
    }
    case 'envelope': {
      // Its times are read when the key went down
      const at0 = (attr) => num(attr, start);
      const shape = adsAt(elapsed, at0('attack') / 1000, at0('decay') / 1000, at0('sustain') / 100);
      return shape * num('depth');
    }
    default:
      return 0;
  }
}

/**
 * An attribute's value at this moment: its base, moved by each of its
 * modulations, kept inside the attribute's range.
 */
export function controlValue(store, attrValue, schema, scopeKey, base, info, seen = new Set()) {
  if (!info || !schema || !schema.acceptsModulation || typeof base !== 'number') return base;
  const refs = modulationRefs(store, attrValue);
  if (!refs.length) return base;
  let value = base;
  for (const ref of refs) {
    const v = sourceValue(store, ref.value, scopeKey, info, seen);
    value += deltaFor(schema.modulationUnit, v * amountOf(store, ref, scopeKey), base);
  }
  const { min, max } = textRange(schema);
  return Math.max(min, Math.min(max, value));
}
