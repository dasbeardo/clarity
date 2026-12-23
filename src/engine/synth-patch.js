/**
 * The synth engine's patch builder: what a note sounds like, read from the
 * document the way voice.js reads it, as the plain patch the Rust synth
 * takes (dsp/PATCH.md).
 *
 * A patch is one sound: the oscillators a note of one part, play and key
 * section sounds, their filters, and every modulator their modulations
 * use. The values a note reads as it starts (octave, envelope times,
 * unison count, moved by velocity or key) go with the note as overrides.
 *
 * Returns null when the synth can't play the note as voice.js would yet,
 * and the note is played by browser nodes as before:
 *  - an oscillator's `filter` names something other than a filter
 *  - more oscillators, unison copies, modulators or routes than it holds
 *  - no oscillator sounds for this note
 *  - an oscillator plays `wave harmonics` or `wave shape` (a PeriodicWave)
 *  - an oscillator has effects of its own (`effect` under it)
 */
import { resolveAttr, resolveNumeric } from './resolve.js';
import { bandOf, bandRoutes } from './band.js';
import { COMPONENT_SCHEMAS, ComponentRole, textRange } from '../dsl/schemas.js';
import { modulationRefs, amountOf, controlValue, isBuiltInSource } from './modulation.js';
import {
  currentComponent, liveModulationsOf, noteInfo, noteValue, roleOf, schemaDefault,
} from './component-factory.js';
import { envelopeOf, playGroupOf, sampleOf } from './voice.js';
import { readWave } from '../dsl/wave-shape.js';

/** What the synth holds (dsp/src/synth/patch.rs) */
export const LIMITS = { oscillators: 8, unison: 8, modulators: 16, routes: 32 };
const FILTER_TYPES = new Set(['lowpass', 'highpass', 'bandpass', 'notch']);
const MODULATOR_TYPES = new Set(['lfo', 'noise', 'envelope']);
/** The new engine's oscillator drift (voice.js DRIFT_CENTS) */
export const DRIFT_CENTS = 3;

/**
 * The oscillators a note sounds, as voice.js start() picks them: those
 * that play in this part and, for the chord, follow this note's play
 */
export function oscillatorsFor(store, components, scopeKey, part, playGroup) {
  const chosen = [];
  for (const osc of Object.values(components.oscillators || {})) {
    const plays = resolveAttr(store, osc.attributes.part, scopeKey).value || 'both';
    if (plays !== 'both' && plays !== part) continue;
    if (part === 'chord' && playGroupOf(store, osc, scopeKey) !== playGroup) continue;
    chosen.push(osc);
  }
  return chosen;
}

/** The processor an oscillator's `filter` names, or null */
function filterOf(store, osc, scopeKey) {
  const ref = resolveAttr(store, osc.attributes.filter, scopeKey).value;
  const name = ref && typeof ref === 'object' ? ref.value : ref;
  const component = typeof name === 'string' ? store.getComponent(name) : null;
  return component && roleOf(component.type) === ComponentRole.PROCESSOR ? component : null;
}

/**
 * The patch for one note, and its overrides.
 *
 * `note`: { store, components, scopeKey, keyScope, instrumentScope, part,
 * playGroup, env, when }, as voice.js has them. Returns { patch, overrides, variant }
 * or null (see above).
 */
export function buildPatch(note) {
  const { store, components, scopeKey, keyScope = null, instrumentScope = null, part = 'chord', playGroup = '' } = note;
  const oscs = oscillatorsFor(store, components, scopeKey, part, playGroup);
  if (oscs.length === 0 || oscs.length > LIMITS.oscillators) return null;
  const info = noteInfo(note.env || {}, note.when ?? 0);

  // Spread, width and a modulator's ADSR live in the patch, outside
  // the per-note overrides. Track their inputs so a later strike cannot
  // change a held one, even if two values coincide until a slider moves.
  const variant = {};
  const trackInputs = (raw) => {
    if (!raw || typeof raw !== 'object') return;
    for (const { value } of modulationRefs(store, raw)) {
      if (value === 'velocity') variant.velocity = info.velocity;
      else if (value === 'key') variant.midi = info.midi;
      else variant.individual = true; // pressure, bend, time or seed may differ
    }
  };

  const modulators = [];
  const routes = [];
  const indexOf = new Map(); // modulator name -> index
  let unsupported = false;

  const num = (component, attr) => resolveNumeric(store, currentComponent(store, component).attributes[attr],
    scopeKey, schemaDefault(component.type, attr));

  /** A modulator's index, adding it (and the modulators its own rate and depth use) */
  const modulatorFor = (name, seen = new Set()) => {
    if (indexOf.has(name)) return indexOf.get(name);
    if (seen.has(name)) return null; // a loop: the editor reports it
    let entry;
    let component = null;
    if (isBuiltInSource(name)) {
      if (!['velocity', 'key', 'bend', 'pressure'].includes(name)) return null;
      entry = { kind: name };
    } else {
      component = store.getComponent(name);
      if (!component || !MODULATOR_TYPES.has(component.type)) return null;
      if (component.type === 'lfo') {
        const wave = resolveAttr(store, currentComponent(store, component).attributes.wave, scopeKey).value
          || schemaDefault('lfo', 'wave');
        entry = { kind: 'lfo', wave, rate: Math.max(0.01, num(component, 'rate')), depth: num(component, 'depth') };
      } else if (component.type === 'noise') {
        entry = { kind: 'noise', rate: Math.max(0.01, num(component, 'rate')), depth: num(component, 'depth') };
      } else {
        // Its times are read as the note starts, with their modulations
        const at = (attr) => {
          trackInputs(currentComponent(store, component).attributes[attr]);
          return noteValue(store, component, attr, scopeKey, info);
        };
        entry = {
          kind: 'envelope',
          attack: at('attack') / 1000,
          decay: at('decay') / 1000,
          sustain: at('sustain') / 100,
          release: at('release') / 1000,
          depth: num(component, 'depth'),
        };
      }
    }
    if (modulators.length >= LIMITS.modulators) {
      unsupported = true;
      return null;
    }
    const index = modulators.length;
    modulators.push(entry);
    indexOf.set(name, index);
    // Its own rate and depth, moved by other modulators
    if (component) {
      const inner = new Set(seen).add(name);
      for (const { attr, ref, unit } of liveModulationsOf(store, component)) {
        if (attr !== 'rate' && attr !== 'depth') continue;
        const source = modulatorFor(ref.value, inner);
        if (source === null) continue;
        route(source, { modulator: index, param: attr }, unit, amountOf(store, ref, scopeKey));
      }
    }
    return index;
  };

  const route = (source, target, unit, amount) => {
    if (routes.length >= LIMITS.routes) {
      unsupported = true;
      return;
    }
    routes.push({ source, target, unit, amount });
  };

  /** Each modulation of a list into an oscillator's param */
  const routeAll = (refs, oscillator, param, unit) => {
    for (const ref of refs) {
      if (!ref.componentType && !isBuiltInSource(ref.value)) continue;
      const source = modulatorFor(ref.value);
      if (source === null) continue;
      route(source, { oscillator, param }, unit, amountOf(store, ref, scopeKey));
    }
  };

  // A held key's own pitch and volume, and their modulations
  const keyAttr = (attr) => (keyScope ? store.getTriggerAttribute(keyScope, attr) : undefined);
  const keyNumber = (attr, fallback) => (keyScope ? resolveNumeric(store, keyAttr(attr), scopeKey, fallback) : fallback);
  const keyRefs = (attr) => (keyScope
    ? modulationRefs(store, store.components.triggers[keyScope]?.attributes?.[attr]).filter(ref => ref.componentType)
    : []);

  const oscillators = [];
  const overrides = [];
  oscs.forEach((component, i) => {
    const now = currentComponent(store, component).attributes;
    const attrs = component.attributes;
    const unisonAttr = (attr) => {
      const schema = COMPONENT_SCHEMAS.oscillator.attributes[attr];
      const raw = now[attr];
      const base = resolveNumeric(store, raw, scopeKey, schema.unset);
      const n = controlValue(store, raw, schema, scopeKey, base, info);
      const { min, max } = textRange(schema); // (unison may be written up to 16)
      return Math.max(min, Math.min(max, n));
    };
    const unison = Math.round(unisonAttr('unison'));
    if (unison > LIMITS.unison) unsupported = true;
    // Copy count is fixed at attack. A single copy stays centred and
    // undetuned, so its width and spread never need a distinct slot.
    if (unison > 1) {
      trackInputs(now.spread);
      trackInputs(now.width);
    }
    const wave = readWave(resolveAttr(store, attrs.wave, scopeKey).value || COMPONENT_SCHEMAS.oscillator.attributes.wave.default);
    if (wave.error || wave.kind === 'harmonics' || wave.kind === 'shape') unsupported = true;
    if (attrs.effect !== undefined && attrs.effect !== null) unsupported = true;

    let filter = null;
    const processor = filterOf(store, component, scopeKey);
    if (processor) {
      if (!FILTER_TYPES.has(processor.type)) {
        unsupported = true;
      } else {
        // (a bandpass or notch may be written as low and high, or with a
        // width: its centre and Q; the kernel reads a band's resonance as Q)
        const band = bandOf(processor.type,
          (attr) => currentComponent(store, processor).attributes[attr] !== undefined,
          (attr) => num(processor, attr));
        filter = { mode: processor.type, cutoff: band.frequency, resonance: band.q };
        for (const { attr, ref } of liveModulationsOf(store, processor)) {
          // (a band's low, high or width moves its centre and Q)
          const routes = bandRoutes(processor.type,
            (a) => currentComponent(store, processor).attributes[a] !== undefined,
            (a) => num(processor, a), attr);
          if (!routes.length) continue;
          const source = modulatorFor(ref.value);
          if (source === null) continue;
          for (const r of routes) {
            route(source, { oscillator: i, param: r.param === 'frequency' ? 'cutoff' : 'resonance' }, r.unit,
              amountOf(store, ref, scopeKey) * r.factor);
          }
        }
      }
    }

    const octave = Math.round(noteValue(store, component, 'octave', scopeKey, info) || 0);
    const envelope = envelopeOf(store, component, scopeKey, info, instrumentScope);
    // A sample: which recording, cut where, and its root folded into detune
    // (the synth plays a recording as recorded on c4); the host gives it a slot
    const sample = component.type === 'sample' ? sampleOf(store, component, scopeKey) : null;
    oscillators.push({
      wave: wave.kind === 'pulse' ? 'pulse' : (wave.type || 'sine'),
      // (its modulations are routes: the synth moves the width live)
      duty: Math.max(1, Math.min(99, resolveNumeric(store, now.duty, scopeKey, COMPONENT_SCHEMAS.oscillator.attributes.duty.unset))),
      octave,
      detune: (Number(resolveAttr(store, now.detune, scopeKey).value) || 0)
        + (Number(resolveAttr(store, now.pitch, scopeKey).value) || 0)
        + keyNumber('pitch', 0)
        + (sample ? sample.rootCents : 0),
      volume: resolveNumeric(store, now.volume, scopeKey, COMPONENT_SCHEMAS.oscillator.attributes.volume.default)
        * (keyNumber('volume', 100) / 100),
      unison: Math.max(1, Math.min(LIMITS.unison, unison)),
      spread: unisonAttr('spread'),
      width: unisonAttr('width'),
      filter,
      envelope,
      ...(sample ? { sample: { file: sample.file, start: sample.start, end: sample.end, loop: sample.loop } } : {}),
    });
    overrides.push({ octave, unison: Math.max(1, Math.min(LIMITS.unison, unison)), ...envelope });

    const mods = (attr) => modulationRefs(store, attrs[attr]).filter(ref => ref.componentType);
    routeAll([...mods('pitch'), ...mods('detune'), ...keyRefs('pitch')], i, 'detune', 'cents');
    routeAll([...mods('volume'), ...keyRefs('volume')], i, 'volume', 'percentage');
    if (wave.kind === 'pulse') routeAll(mods('duty'), i, 'duty', 'absolute');
  });

  if (unsupported) return null;
  const bend = resolveNumeric(store, store.getTriggerAttribute('master', 'bend'), null, 2);
  return {
    patch: { drift: DRIFT_CENTS, bendRange: bend * 100, oscillators, modulators, routes },
    overrides,
    variant,
  };
}
