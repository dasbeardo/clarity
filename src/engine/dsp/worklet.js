/**
 * Clarity's own signal processing, run on the audio thread as AudioWorklet
 * processors (the "new" engine; see ./next.js). Self-contained on purpose:
 * no imports, so the same file loads as a worklet module in the browser,
 * as text in the iPhone app, and as a plain module in the tests.
 *
 * Written as plain loops over Float32Arrays with all state allocated up
 * front, so it ports line for line to Rust or C++ later.
 *
 *   SVFilter    a zero-delay-feedback state-variable filter (lowpass,
 *               highpass, bandpass, notch) with a soft-saturating band
 *               state: sweeps stay smooth, resonance sings instead of
 *               whistling, and loud input bends rather than clips
 *   FDNReverb   an 8-line feedback delay network with input diffusion,
 *               high-frequency damping and slow modulation of the lines:
 *               a room, not a wash of noise
 *   Drive       the distortion curve run at 4x the sample rate, so
 *               heavy settings stay free of aliasing
 */

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

/** tanh, Padé-approximated and clamped: cheap, smooth, odd-symmetric */
export function softClip(x) {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return x * (27 + x2) / (27 + 9 * x2);
}

/** A filter type's resonance, as the language writes it, to Q */
export function resonanceToQ(mode, resonance) {
  const r = Math.max(0.0001, resonance);
  // As Web Audio reads it: lowpass and highpass resonance is a peak in dB,
  // bandpass and notch take Q directly
  if (mode === 'lowpass' || mode === 'highpass') return Math.max(0.5, Math.pow(10, r / 20));
  return Math.max(0.05, r);
}

// ---------------------------------------------------------------------------
// The filter
// ---------------------------------------------------------------------------

const MODES = { lowpass: 0, highpass: 1, bandpass: 2, notch: 3 };

// Where the band state starts to round off. Its swing grows with Q, so the
// threshold does too, up to a Q of 5: up to there a full-scale signal
// passes cleanly; beyond it, a screaming resonance rounds off instead of
// whistling, and a hot input bends rather than clips
const SATURATE = 8;
const SATURATE_MAX_Q = 5;

/**
 * One channel of a state-variable filter in the trapezoidal (zero-delay
 * feedback) form: its response matches the analog prototype up to the
 * cutoff, and it stays stable however fast the cutoff moves.
 */
export class SVFilter {
  constructor(sampleRate, mode = 'lowpass') {
    this.sampleRate = sampleRate;
    this.mode = MODES[mode] ?? 0;
    this.modeName = mode;
    this.ic1 = 0; // band state
    this.ic2 = 0; // low state
    this.lastF = -1;
    this.lastQ = -1;
    this.g = 0;
    this.k = 1;
    this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.limit = SATURATE;
  }

  setMode(mode) {
    this.mode = MODES[mode] ?? 0;
    this.modeName = mode;
  }

  /** Coefficients for a cutoff (Hz) and the language's resonance */
  tune(frequency, resonance) {
    if (frequency === this.lastF && resonance === this.lastQ) return;
    this.lastF = frequency;
    this.lastQ = resonance;
    const nyquistSafe = this.sampleRate * 0.47;
    const f = Math.min(nyquistSafe, Math.max(10, frequency));
    const q = resonanceToQ(this.modeName, resonance);
    this.g = Math.tan(Math.PI * f / this.sampleRate);
    this.k = 1 / q;
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
    this.limit = SATURATE * Math.min(q, SATURATE_MAX_Q);
  }

  /** One sample through the filter */
  tick(x) {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    // The band state saturates gently: linear at normal levels, it rounds
    // off a ringing resonance or a hot input the way analog circuits do
    this.ic1 = this.limit * softClip((2 * v1 - this.ic1) / this.limit);
    this.ic2 = 2 * v2 - this.ic2;
    switch (this.mode) {
      case 0: return v2;
      case 1: return x - this.k * v1 - v2;
      case 2: return this.k * v1; // unity gain at the centre
      default: return x - this.k * v1;
    }
  }

  reset() {
    this.ic1 = 0;
    this.ic2 = 0;
  }
}

// ---------------------------------------------------------------------------
// The reverb
// ---------------------------------------------------------------------------

/** A delay line with fractional reads */
class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(maxSamples + 2);
    this.size = this.buffer.length;
    this.write = 0;
  }
  push(x) {
    this.buffer[this.write] = x;
    this.write = this.write + 1 === this.size ? 0 : this.write + 1;
  }
  /** The sample written `delay` samples ago (fractional) */
  read(delay) {
    let pos = this.write - 1 - delay;
    while (pos < 0) pos += this.size;
    const i = Math.floor(pos);
    const frac = pos - i;
    const a = this.buffer[i];
    const b = this.buffer[i + 1 === this.size ? 0 : i + 1];
    // pos counts back from the write head, so the older sample is i
    return a + (b - a) * frac;
  }
}

/** A Schroeder allpass: spreads a transient into a dense cloud */
class Allpass {
  constructor(samples, gain) {
    this.line = new DelayLine(samples);
    this.delay = samples;
    this.gain = gain;
  }
  tick(x) {
    const delayed = this.line.read(this.delay - 1);
    const v = x + this.gain * delayed;
    this.line.push(v);
    return delayed - this.gain * v;
  }
}

/** In-place fast Walsh-Hadamard transform of 8 values, energy-preserving */
function hadamard8(v) {
  for (let h = 1; h < 8; h <<= 1) {
    for (let i = 0; i < 8; i += h << 1) {
      for (let j = i; j < i + h; j++) {
        const a = v[j];
        const b = v[j + h];
        v[j] = a + b;
        v[j + h] = a - b;
      }
    }
  }
  const s = 1 / Math.sqrt(8);
  for (let i = 0; i < 8; i++) v[i] *= s;
}

// Mutually prime-ish line lengths (ms): no two share an echo
const FDN_LINES_MS = [31.7, 37.3, 41.9, 47.3, 53.3, 59.9, 67.1, 73.7];
// Six short allpasses a side turn a transient into a dense cloud within a
// few milliseconds; the two sides differ so the room is wide from the start
const DIFFUSER_MS = [[1.13, 1.77, 2.91, 4.53, 7.13, 11.3], [1.27, 1.93, 3.17, 4.87, 6.71, 10.9]];
const DIFFUSION = 0.6;
const PREDELAY_MS = 3;
// The diffused input is heard directly as the early reflections, so the
// room answers at once instead of after the first trip round the lines
const EARLY_LEVEL = 0.45;

/**
 * A stereo reverb: input diffusion, then eight delay lines mixed through a
 * Hadamard matrix, each damped and decaying so the whole tail falls 60 dB
 * in `decay` seconds, with the high end dying sooner, as in a real room.
 */
export class FDNReverb {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    const ms = (m) => Math.round(m * sampleRate / 1000);
    this.lengths = FDN_LINES_MS.map(ms);
    // Reserve the full swing in samples, including at high sample rates.
    this.modDepth = sampleRate * 0.0006; // ±0.6 ms
    this.lines = this.lengths.map(n => new DelayLine(n + Math.ceil(this.modDepth)));
    this.damp = new Float32Array(8);
    this.gains = new Float32Array(8);
    this.dampCoef = 0.3;
    this.diffusers = DIFFUSER_MS.map(side => side.map(m => new Allpass(ms(m), DIFFUSION)));
    this.predelay = [new DelayLine(ms(PREDELAY_MS) + 2), new DelayLine(ms(PREDELAY_MS) + 2)];
    this.predelaySamples = ms(PREDELAY_MS);
    this.mix = new Float32Array(8);
    this.phase = 0;
    this.modRate = (2 * Math.PI * 0.31) / sampleRate;
    this.decay = -1;
    this.setDecay(1.5);
  }

  /** Decay time (seconds to fall 60 dB) */
  setDecay(seconds) {
    const t = Math.max(0.05, seconds);
    if (t === this.decay) return;
    this.decay = t;
    for (let i = 0; i < 8; i++) {
      this.gains[i] = Math.pow(10, (-3 * this.lengths[i]) / (t * this.sampleRate));
    }
    // Longer rooms are brighter; short ones swallow the top sooner
    const brightness = Math.min(1, 0.35 + t / 6);
    this.dampCoef = 0.55 - 0.4 * brightness; // one-pole: 0 = open, 1 = shut
  }

  /** One stereo sample in, one stereo sample out: [l, r] written to out */
  tick(inL, inR, out) {
    // Pre-delay, then each side through its own diffusion chain
    this.predelay[0].push(inL);
    this.predelay[1].push(inR);
    let dl = this.predelay[0].read(this.predelaySamples);
    let dr = this.predelay[1].read(this.predelaySamples);
    for (const ap of this.diffusers[0]) dl = ap.tick(dl);
    for (const ap of this.diffusers[1]) dr = ap.tick(dr);

    // Read the lines; two of them sway slightly, which keeps the tail
    // from settling into a metallic ring
    this.phase += this.modRate;
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
    const sway = Math.sin(this.phase) * this.modDepth;
    const v = this.mix;
    for (let i = 0; i < 8; i++) {
      const extra = i === 1 ? sway : i === 6 ? -sway : 0;
      v[i] = this.lines[i].read(this.lengths[i] + extra - 1);
    }

    // The two outputs read alternate lines, with alternating signs, so
    // left and right are uncorrelated
    out[0] = (v[0] - v[2] + v[4] - v[6]) * 0.5 + dl * EARLY_LEVEL;
    out[1] = (v[1] - v[3] + v[5] - v[7]) * 0.5 + dr * EARLY_LEVEL;

    hadamard8(v);
    const c = this.dampCoef;
    for (let i = 0; i < 8; i++) {
      // Damp (one-pole lowpass), decay, and feed the input back in
      this.damp[i] = v[i] * (1 - c) + this.damp[i] * c;
      const input = (i & 1) ? dr : dl;
      this.lines[i].push(this.damp[i] * this.gains[i] + input * 0.35);
    }
  }
}

// ---------------------------------------------------------------------------
// Distortion, oversampled
// ---------------------------------------------------------------------------

/** The language's distortion curve, as a function (amount 0..100) */
export function driveCurve(x, amount) {
  const k = amount * 4;
  return ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
}

/** A windowed-sinc lowpass for 4x resampling (cutoff just under the original Nyquist) */
function halfbandTaps(n = 48, factor = 4) {
  const taps = new Float32Array(n);
  const fc = 0.9 / (2 * factor);
  const mid = (n - 1) / 2;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i - mid;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    taps[i] = sinc * w;
    sum += taps[i];
  }
  for (let i = 0; i < n; i++) taps[i] /= sum;
  return taps;
}

const OVERSAMPLE = 4;
const TAPS = halfbandTaps();

/**
 * One channel of the distortion at 4x: zero-stuff and filter up, shape,
 * filter and decimate down
 */
export class Drive {
  constructor() {
    this.up = new Float32Array(TAPS.length);
    this.down = new Float32Array(TAPS.length);
    this.upPos = 0;
    this.downPos = 0;
  }

  reset() {
    this.up.fill(0);
    this.down.fill(0);
  }

  _fir(history, pos) {
    let acc = 0;
    const n = TAPS.length;
    let j = pos;
    for (let i = 0; i < n; i++) {
      acc += TAPS[i] * history[j];
      j = j === 0 ? n - 1 : j - 1;
    }
    return acc;
  }

  tick(x, amount) {
    const n = TAPS.length;
    let out = 0;
    for (let s = 0; s < OVERSAMPLE; s++) {
      // Upsample: one real sample, then zeros, scaled to keep the level
      this.upPos = this.upPos + 1 === n ? 0 : this.upPos + 1;
      this.up[this.upPos] = s === 0 ? x * OVERSAMPLE : 0;
      const hi = this._fir(this.up, this.upPos);
      // Shape at the high rate, then lowpass before keeping one in four
      this.downPos = this.downPos + 1 === n ? 0 : this.downPos + 1;
      this.down[this.downPos] = driveCurve(hi, amount);
      if (s === OVERSAMPLE - 1) out = this._fir(this.down, this.downPos);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// The processors (only where AudioWorklet exists)
// ---------------------------------------------------------------------------

if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
  // A stereo source can leave while a mono note continues. Keep that
  // note's history, but never replay a missing channel when it returns.
  const activeChannels = (list, count) => {
    if (list.length > count) list.length = count;
    return list;
  };

  class FilterProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [
        { name: 'frequency', defaultValue: 20000, minValue: 10, maxValue: 24000, automationRate: 'a-rate' },
        { name: 'resonance', defaultValue: 1, minValue: 0, maxValue: 40, automationRate: 'a-rate' },
      ];
    }
    constructor(options) {
      super();
      this.mode = options?.processorOptions?.mode || 'lowpass';
      this.filters = [];
      this.playing = false;
      this.stopped = false;
      this.port.onmessage = (e) => {
        if (e.data?.stop) this.stopped = true;
        if (e.data?.mode) {
          this.mode = e.data.mode;
          for (const f of this.filters) f.setMode(this.mode);
        }
      };
    }
    process(inputs, outputs, params) {
      const input = inputs[0];
      const output = outputs[0];
      // A master processor can have no input between notes. Only dispose()
      // ends its lifetime. Leave silent outputs untouched during the rest.
      if (this.stopped) return false;
      if (!input?.length) {
        if (this.playing) for (const filter of this.filters) filter.reset();
        this.playing = false;
        return true;
      }
      this.playing = true;
      const filters = activeChannels(this.filters, output.length);
      const freq = params.frequency;
      const res = params.resonance;
      const n = output[0].length;
      for (let ch = 0; ch < output.length; ch++) {
        const x = input[Math.min(ch, input.length - 1)];
        const y = output[ch];
        const f = filters[ch] ??= new SVFilter(sampleRate, this.mode);
        if (freq.length === 1 && res.length === 1) {
          f.tune(freq[0], res[0]);
          for (let i = 0; i < n; i++) y[i] = f.tick(x[i]);
        } else {
          for (let i = 0; i < n; i++) {
            f.tune(freq.length > 1 ? freq[i] : freq[0], res.length > 1 ? res[i] : res[0]);
            y[i] = f.tick(x[i]);
          }
        }
      }
      return true;
    }
  }

  class ReverbProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'decay', defaultValue: 1.5, minValue: 0.05, maxValue: 30, automationRate: 'k-rate' }];
    }
    constructor() {
      super();
      this.reverb = new FDNReverb(sampleRate);
      this.out = new Float32Array(2);
      this.quietSamples = 0;
      this.stopped = false;
      this.port.onmessage = (e) => { if (e.data?.stop) this.stopped = true; };
    }
    process(inputs, outputs, params) {
      if (this.stopped) return false;
      const input = inputs[0];
      const output = outputs[0];
      // Let the room ring out, then skip the delay network until a new note.
      if (input?.length) this.quietSamples = 0;
      else if (this.quietSamples >= sampleRate) return true;
      this.reverb.setDecay(params.decay[0]);
      const n = output[0].length;
      const inL = input && input.length ? input[0] : null;
      const inR = input && input.length > 1 ? input[1] : inL;
      const outL = output[0];
      const outR = output.length > 1 ? output[1] : null;
      const o = this.out;
      let peak = 0;
      for (let i = 0; i < n; i++) {
        this.reverb.tick(inL ? inL[i] : 0, inR ? inR[i] : 0, o);
        outL[i] = o[0];
        if (outR) outR[i] = o[1];
        const a = Math.abs(o[0]) + Math.abs(o[1]);
        if (a > peak) peak = a;
      }
      if (!inL) this.quietSamples = peak < 1e-5 ? this.quietSamples + n : 0;
      return true;
    }
  }

  class DriveProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'amount', defaultValue: 25, minValue: 0, maxValue: 100, automationRate: 'k-rate' }];
    }
    constructor() {
      super();
      this.drives = [];
      this.playing = false;
      this.stopped = false;
      this.port.onmessage = (e) => { if (e.data?.stop) this.stopped = true; };
    }
    process(inputs, outputs, params) {
      const input = inputs[0];
      const output = outputs[0];
      if (this.stopped) return false;
      if (!input?.length) {
        if (this.playing) for (const drive of this.drives) drive.reset();
        this.playing = false;
        return true;
      }
      this.playing = true;
      const drives = activeChannels(this.drives, output.length);
      const amount = params.amount[0];
      const n = output[0].length;
      for (let ch = 0; ch < output.length; ch++) {
        const x = input[Math.min(ch, input.length - 1)];
        const y = output[ch];
        const d = drives[ch] ??= new Drive();
        for (let i = 0; i < n; i++) y[i] = d.tick(x[i], amount);
      }
      return true;
    }
  }

  registerProcessor('clarity-filter', FilterProcessor);
  registerProcessor('clarity-reverb', ReverbProcessor);
  registerProcessor('clarity-drive', DriveProcessor);
}
