/**
 * The synth's patch in its flat form (dsp/PATCH.md), and a note's own
 * note-time values. Plain JavaScript with no WebAssembly, so the page can
 * describe sounds without loading the synth itself.
 */
// The Rust Wave enum, shared with the standalone Oscillator and Tone.
export const OSC_WAVES = Object.freeze({ sine: 0, square: 1, sawtooth: 2, triangle: 3, pulse: 4 });
const MODES = { lowpass: 0, highpass: 1, bandpass: 2, notch: 3 };
const MOD_KINDS = { lfo: 0, noise: 1, envelope: 2, velocity: 3, key: 4, bend: 5, pressure: 6 };
const LFO_WAVES = { sine: 0, square: 1, sawtooth: 2, triangle: 3 };
const UNITS = { absolute: 0, cents: 1, percentage: 2, frequency: 3, steps: 4 };
export const OSC_PARAMS = { detune: 0, volume: 1, cutoff: 2, resonance: 3, spread: 4, width: 5, duty: 6 };
export const MOD_PARAMS = { rate: 0, depth: 1 };
const PATCH_HEADER = 8;
const OSC_FIELDS = 16;
const MOD_FIELDS = 8;
const ROUTE_FIELDS = 8;

/** The synth's limits and the per-note values it takes (dsp/PATCH.md) */
export const SYNTH_MAX_OSCS = 8;
export const SYNTH_MAX_PATCHES = 32;
export const SYNTH_MAX_SAMPLES = 64;
export const OVERRIDE_FIELDS = 6;
const OVERRIDE_NAMES = ['octave', 'attack', 'decay', 'sustain', 'release', 'unison'];

/**
 * A note's own note-time values, per oscillator: [{ octave, attack, decay,
 * sustain, release, unison }] (seconds, sustain 0..1), each optional; what
 * is left out is the patch's
 */
export function encodeOverrides(list) {
  const data = new Float32Array(Math.min(list.length, SYNTH_MAX_OSCS) * OVERRIDE_FIELDS).fill(NaN);
  list.slice(0, SYNTH_MAX_OSCS).forEach((o, i) => {
    OVERRIDE_NAMES.forEach((name, f) => {
      if (o && Number.isFinite(o[name])) data[i * OVERRIDE_FIELDS + f] = o[name];
    });
  });
  return data;
}

/** A patch object (dsp/PATCH.md) in the flat form the Rust synth reads */
export function encodePatch(patch) {
  const oscs = patch.oscillators || [];
  const mods = patch.modulators || [];
  const routes = patch.routes || [];
  const data = new Float32Array(PATCH_HEADER + oscs.length * OSC_FIELDS + mods.length * MOD_FIELDS + routes.length * ROUTE_FIELDS);
  data.set([1, oscs.length, mods.length, routes.length, patch.drift ?? 0, patch.bendRange ?? 0]);
  let at = PATCH_HEADER;
  const env = (e = {}) => [e.attack ?? 0, e.decay ?? 0, e.sustain ?? 1, e.release ?? 0];
  for (const o of oscs) {
    const f = o.filter;
    data.set([
      OSC_WAVES[o.wave] ?? 0, o.octave ?? 0, o.detune ?? 0, o.volume ?? 100,
      o.unison ?? 1, o.spread ?? 20, o.width ?? 100,
      f ? (MODES[f.mode] ?? 0) : -1, f?.cutoff ?? 20000, f?.resonance ?? 0,
      ...env(o.envelope),
      // A sample oscillator: its slot + 1 (0: not loaded), and 1 (+2 looped);
      // a wave: field 14 is a pulse's duty
      o.sample ? (Number.isInteger(o.sample.slot) ? o.sample.slot + 1 : 0) : (o.duty ?? 50),
      o.sample ? 1 + (o.sample.loop ? 2 : 0) : 0,
    ], at);
    at += OSC_FIELDS;
  }
  for (const m of mods) {
    if (!(m.kind in MOD_KINDS)) throw new Error(`unknown modulator kind: ${m.kind}`);
    data.set([MOD_KINDS[m.kind], LFO_WAVES[m.wave] ?? 0, m.rate ?? 0, m.depth ?? 100,
      ...(m.kind === 'envelope' ? env(m) : [0, 0, 0, 0])], at);
    at += MOD_FIELDS;
  }
  for (const r of routes) {
    const t = r.target || {};
    const toOsc = t.oscillator !== undefined;
    data.set([
      r.source, toOsc ? 0 : 1, toOsc ? t.oscillator : t.modulator,
      toOsc ? (OSC_PARAMS[t.param] ?? 0) : (MOD_PARAMS[t.param] ?? 0),
      UNITS[r.unit] ?? 0, r.amount ?? 1,
    ], at);
    at += ROUTE_FIELDS;
  }
  return data;
}
