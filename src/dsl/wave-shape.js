/**
 * An oscillator's `wave`, beyond the four plain waves:
 *
 *   wave pulse                          a pulse, as wide as `duty` (50: a square)
 *   wave harmonics 1 0.5 0.33           harmonic strengths, the fundamental first
 *   wave shape sin(x) + 0.3 * sin(3 * x)  one cycle as a formula of x, 0 to 2 pi
 *
 * Each becomes the harmonics of one cycle (Fourier coefficients), which a
 * browser oscillator plays band-limited (createPeriodicWave). Plain data
 * here; the engine makes the PeriodicWave.
 */
import { ExpressionEvaluator } from './expression.js';

export const PLAIN_WAVES = ['sine', 'square', 'sawtooth', 'triangle'];

/** Points sampled over one cycle of a shape, and the harmonics kept */
export const SHAPE_POINTS = 2048;
export const SHAPE_HARMONICS = 256;
/** Harmonics in a pulse (a browser oscillator drops the ones above Nyquist) */
const PULSE_HARMONICS = 256;
/** Harmonics a `harmonics` line can list */
export const MAX_HARMONICS = 64;

// Web Audio's square and sawtooth peak at 1 with their Gibbs overshoot;
// the synth's pulse matches that (dsp/src/oscillator.rs GIBBS)
const GIBBS = 1.178979744;

/**
 * What a `wave` value means: { kind: 'plain', type } | { kind: 'pulse' } |
 * { kind: 'harmonics', amps } | { kind: 'shape', formula }, or
 * { error } when it is written wrong
 */
export function readWave(value) {
  const text = String(value ?? '').trim();
  if (PLAIN_WAVES.includes(text)) return { kind: 'plain', type: text };
  if (text === 'pulse') return { kind: 'pulse' };
  const [word, ...rest] = text.split(/\s+/);
  if (word === 'harmonics') {
    if (!rest.length) return { error: 'harmonic strengths after "harmonics", the fundamental first (harmonics 1 0.5 0.33)' };
    if (rest.length > MAX_HARMONICS) return { error: `at most ${MAX_HARMONICS} harmonic strengths` };
    const amps = rest.map(Number);
    if (amps.some(a => !Number.isFinite(a))) return { error: 'numbers after "harmonics" (harmonics 1 0.5 0.33)' };
    if (amps.every(a => a === 0)) return { error: 'at least one harmonic that isn\'t 0' };
    return { kind: 'harmonics', amps };
  }
  if (word === 'shape') {
    const formula = text.slice(word.length).trim();
    if (!formula) return { error: 'a formula of x after "shape" (shape sin(x) + 0.3 * sin(3 * x))' };
    const check = ExpressionEvaluator.check(formula);
    if (!check.ok) return { error: `a formula of x: ${check.error}` };
    const others = check.variables.filter(v => v !== 'x');
    if (others.length) return { error: `a formula of x alone (sin, cos, abs, pow and pi can be used), not "${others[0]}"` };
    return { kind: 'shape', formula };
  }
  return { error: `${PLAIN_WAVES.join(', ')}, pulse, harmonics <strengths> or shape <formula of x>` };
}

/** For the schema: null when the value is fine, else what was expected */
export function waveRule(value) {
  const read = readWave(value);
  return read.error || null;
}

const shapeCache = new Map();

/**
 * One cycle's harmonics: { real, imag, normalize } with index 0 the DC
 * term (unused), for createPeriodicWave. `duty` (percent) is a pulse's
 * width. normalize: true scales the loudest point to 1, as the browser
 * does for a PeriodicWave unless told not to.
 */
export function waveCoefficients(read, duty = 50) {
  if (read.kind === 'pulse') return pulseCoefficients(duty);
  if (read.kind === 'harmonics') {
    const n = read.amps.length + 1;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    read.amps.forEach((a, k) => { imag[k + 1] = a; });
    return { real, imag, normalize: true };
  }
  if (read.kind === 'shape') {
    if (!shapeCache.has(read.formula)) {
      shapeCache.set(read.formula, shapeCoefficients(read.formula));
      if (shapeCache.size > 64) shapeCache.delete(shapeCache.keys().next().value);
    }
    return shapeCache.get(read.formula);
  }
  return null;
}

/**
 * A pulse high for `duty` percent of the cycle, without its DC, scaled as
 * the browser's square is (50 is that square): its Fourier series,
 * real_k = 2 sin(2 pi k d) / (k pi), imag_k = 4 sin^2(pi k d) / (k pi)
 */
export function pulseCoefficients(duty) {
  const d = Math.max(0.01, Math.min(0.99, duty / 100));
  const real = new Float32Array(PULSE_HARMONICS + 1);
  const imag = new Float32Array(PULSE_HARMONICS + 1);
  for (let k = 1; k <= PULSE_HARMONICS; k++) {
    real[k] = (2 * Math.sin(2 * Math.PI * k * d)) / (k * Math.PI) / GIBBS;
    imag[k] = (4 * Math.sin(Math.PI * k * d) ** 2) / (k * Math.PI) / GIBBS;
  }
  return { real, imag, normalize: false };
}

/** The harmonics of a formula of x, sampled over one cycle (x from 0 to 2 pi) */
export function shapeCoefficients(formula) {
  const f = ExpressionEvaluator.compile(formula, 'x');
  const samples = new Float64Array(SHAPE_POINTS);
  if (f) {
    for (let i = 0; i < SHAPE_POINTS; i++) samples[i] = f((2 * Math.PI * i) / SHAPE_POINTS) ?? 0;
  }
  const real = new Float32Array(SHAPE_HARMONICS + 1);
  const imag = new Float32Array(SHAPE_HARMONICS + 1);
  // Precomputed cosine table: cos(2 pi m / N) for m in 0..N-1
  const cos = new Float64Array(SHAPE_POINTS);
  for (let m = 0; m < SHAPE_POINTS; m++) cos[m] = Math.cos((2 * Math.PI * m) / SHAPE_POINTS);
  const quarter = SHAPE_POINTS / 4;
  for (let k = 1; k <= SHAPE_HARMONICS; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < SHAPE_POINTS; i++) {
      const m = (k * i) % SHAPE_POINTS;
      re += samples[i] * cos[m];
      // sin(a) = cos(a - pi/2)
      im += samples[i] * cos[(m - quarter + SHAPE_POINTS) % SHAPE_POINTS];
    }
    real[k] = (2 * re) / SHAPE_POINTS;
    imag[k] = (2 * im) / SHAPE_POINTS;
  }
  return { real, imag, normalize: true };
}
