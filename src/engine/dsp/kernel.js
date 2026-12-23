/**
 * HOT MIX's DSP, from the Rust crate in dsp/, as WebAssembly. The module's
 * bytes are in ./kernel.wasm.js (built by `npm run build:dsp`), so this
 * loads anywhere without fetching: the AudioWorklet, the iPhone app, the
 * tests.
 *
 * The classes wrap the Rust processors. Each owns memory inside the
 * module: call free() when it is done (the worklet does, as each processor
 * ends); anything forgotten is freed when it is garbage-collected.
 */
import { WASM_BASE64 } from './kernel.wasm.js';
import { encodePatch, encodeOverrides, OSC_WAVES, OSC_PARAMS, MOD_PARAMS, SYNTH_MAX_OSCS, OVERRIDE_FIELDS } from './patch-format.js';

export { encodePatch, encodeOverrides, SYNTH_MAX_OSCS, SYNTH_MAX_PATCHES, SYNTH_MAX_SAMPLES } from './patch-format.js';

/** Largest block passed in one call; longer ones go in pieces */
const BLOCK = 128;

const MODES = { lowpass: 0, highpass: 1, bandpass: 2, notch: 3 };

let wasm = null;

/** base64 to bytes, by hand: an AudioWorklet's scope has no atob */
function decodeBase64(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(128);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  const clean = text.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let out = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)];
    const b = lookup[clean.charCodeAt(i + 1)];
    const c = lookup[clean.charCodeAt(i + 2)];
    const d = lookup[clean.charCodeAt(i + 3)];
    bytes[out++] = (a << 2) | (b >> 4);
    if (out < bytes.length) bytes[out++] = ((b & 15) << 4) | (c >> 2);
    if (out < bytes.length) bytes[out++] = ((c & 3) << 6) | d;
  }
  return bytes;
}

/** The module's exports, instantiated on first use (synchronously) */
export function kernel() {
  if (!wasm) {
    const module = new WebAssembly.Module(decodeBase64(WASM_BASE64));
    wasm = new WebAssembly.Instance(module, {}).exports;
  }
  return wasm;
}

// Frees the Rust side of anything garbage-collected without free()
const finalizer = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry(release => release())
  : null;

/** Samples inside the module's memory, seen from JavaScript */
class Buffer {
  constructor(n) {
    this.n = n;
    this.ptr = kernel().hotmix_alloc(n);
    this._memory = null;
    this._view = null;
  }
  /** The view, remade when the module's memory has grown */
  get view() {
    const memory = kernel().memory.buffer;
    if (memory !== this._memory) {
      this._memory = memory;
      this._view = new Float32Array(memory, this.ptr, this.n);
    }
    return this._view;
  }
  free() {
    kernel().hotmix_free(this.ptr, this.n);
  }
}

/** The base of each processor: its Rust object, its buffers, its freeing */
class Native {
  constructor(ptr, freeFn, buffers) {
    this.ptr = ptr;
    this.buffers = buffers;
    const release = () => {
      freeFn(ptr);
      for (const b of buffers) b.free();
    };
    this._token = {};
    this._release = release;
    finalizer?.register(this, release, this._token);
  }
  free() {
    if (!this._release) return;
    finalizer?.unregister(this._token);
    this._release();
    this._release = null;
  }
}

/** A filter mode's resonance, as the language writes it, to Q */
export function resonanceToQ(mode, resonance) {
  return kernel().hotmix_resonance_to_q(MODES[mode] ?? 0, resonance);
}

/** The filter's saturation: tanh-like, clamped at +-3 */
export function softClip(x) {
  return kernel().hotmix_soft_clip(x);
}

/** The language's distortion curve, as a function (amount 0..100) */
export function driveCurve(x, amount) {
  return kernel().hotmix_drive_curve(x, amount);
}

/** A parameter's values for one piece of a block: one value, or one per sample */
function copyParam(view, values, start, n) {
  if (values.length > 1) view.set(values.subarray(start, start + n));
  else view[0] = values[0];
}

/** One channel of the state-variable filter */
export class SVFilter extends Native {
  constructor(sampleRate, mode = 'lowpass') {
    const k = kernel();
    super(k.filter_new(sampleRate, MODES[mode] ?? 0), k.filter_free,
      [new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK)]);
  }
  setMode(mode) {
    kernel().filter_set_mode(this.ptr, MODES[mode] ?? 0);
  }
  /** Cutoff (Hz) and the language's resonance */
  tune(frequency, resonance) {
    kernel().filter_tune(this.ptr, frequency, resonance);
  }
  /** One sample (for tests and offline use; process() for audio) */
  tick(x) {
    return kernel().filter_tick(this.ptr, x);
  }
  reset() {
    kernel().filter_reset(this.ptr);
  }
  /** A block: `frequency` and `resonance` hold one value, or one per sample */
  process(input, output, frequency, resonance) {
    const k = kernel();
    const [inBuf, outBuf, fBuf, rBuf] = this.buffers;
    for (let start = 0; start < output.length; start += BLOCK) {
      const n = Math.min(BLOCK, output.length - start);
      inBuf.view.set(input.subarray(start, start + n));
      const fLen = frequency.length > 1 ? n : 1;
      const rLen = resonance.length > 1 ? n : 1;
      copyParam(fBuf.view, frequency, start, n);
      copyParam(rBuf.view, resonance, start, n);
      k.filter_process(this.ptr, inBuf.ptr, outBuf.ptr, n, fBuf.ptr, fLen, rBuf.ptr, rLen);
      output.set(outBuf.view.subarray(0, n), start);
    }
  }
}

/** The stereo room */
export class FDNReverb extends Native {
  constructor(sampleRate) {
    const k = kernel();
    super(k.reverb_new(sampleRate), k.reverb_free,
      [new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK)]);
  }
  /** Seconds to fall 60 dB */
  setDecay(seconds) {
    kernel().reverb_set_decay(this.ptr, seconds);
  }
  /** One stereo sample: [left, right] written to `out` */
  tick(inL, inR, out) {
    const k = kernel();
    out[0] = k.reverb_tick(this.ptr, inL, inR);
    out[1] = k.reverb_tick_right();
  }
  /**
   * A block. A null input is silence; a null right input copies the left;
   * a null right output is skipped. Returns the peak (|l| + |r|).
   */
  process(inL, inR, outL, outR, decay) {
    const k = kernel();
    const [lIn, rIn, lOut, rOut] = this.buffers;
    let peak = 0;
    for (let start = 0; start < outL.length; start += BLOCK) {
      const n = Math.min(BLOCK, outL.length - start);
      if (inL) lIn.view.set(inL.subarray(start, start + n));
      if (inR) rIn.view.set(inR.subarray(start, start + n));
      const p = k.reverb_process(this.ptr, inL ? lIn.ptr : 0, inR ? rIn.ptr : 0,
        lOut.ptr, outR ? rOut.ptr : 0, n, decay);
      outL.set(lOut.view.subarray(0, n), start);
      if (outR) outR.set(rOut.view.subarray(0, n), start);
      if (p > peak) peak = p;
    }
    return peak;
  }
}

/** One channel of the oversampled distortion */
export class Drive extends Native {
  constructor() {
    const k = kernel();
    super(k.drive_new(), k.drive_free, [new Buffer(BLOCK), new Buffer(BLOCK)]);
  }
  /** One sample (for tests and offline use; process() for audio) */
  tick(x, amount) {
    return kernel().drive_tick(this.ptr, x, amount);
  }
  process(input, output, amount) {
    const k = kernel();
    const [inBuf, outBuf] = this.buffers;
    for (let start = 0; start < output.length; start += BLOCK) {
      const n = Math.min(BLOCK, output.length - start);
      inBuf.view.set(input.subarray(start, start + n));
      k.drive_process(this.ptr, inBuf.ptr, outBuf.ptr, n, amount);
      output.set(outBuf.view.subarray(0, n), start);
    }
  }
}

const NO_FILTER = 99;

/** A band-limited oscillator, sample by sample (for tests and offline use) */
export class Oscillator extends Native {
  constructor(sampleRate, wave = 'sine') {
    const k = kernel();
    super(k.oscillator_new(sampleRate, OSC_WAVES[wave] ?? 0), k.oscillator_free, []);
  }
  tick(frequency) {
    return kernel().oscillator_tick(this.ptr, frequency);
  }
}

/** The controls a Tone reads each block, in the Rust crate's order */
export const TONE_CONTROLS = ['frequency', 'detune', 'envelope', 'tremolo', 'level', 'cutoff', 'resonance'];

/** What each control is when a block doesn't give it */
export const TONE_DEFAULTS = { frequency: 440, detune: 0, envelope: 0, tremolo: 1, level: 1, cutoff: 20000, resonance: 0 };
const DEFAULT_VALUES = Object.fromEntries(Object.entries(TONE_DEFAULTS).map(([k, v]) => [k, new Float32Array([v])]));

/**
 * One oscillator of a note, whole: oscillator, optional filter, envelope,
 * tremolo and level. `filter` is a filter mode, or null for none. Not yet
 * played by the web app (one AudioWorkletNode per oscillator costs the
 * browser more than its own nodes do); it is the voice of the native
 * engine, and of a later node that plays many notes at once.
 */
export class Tone extends Native {
  constructor(sampleRate, wave = 'sine', filter = null) {
    const k = kernel();
    const count = TONE_CONTROLS.length;
    super(k.tone_new(sampleRate, OSC_WAVES[wave] ?? 0, filter in MODES ? MODES[filter] : NO_FILTER), k.tone_free,
      [new Buffer(BLOCK * count), new Buffer(count), new Buffer(BLOCK)]);
  }
  /**
   * A block into `output`. `controls` maps names in TONE_CONTROLS to their
   * values (one, or one per sample); a missing one is its default. Silent
   * before sample `start` and from sample `stop`.
   */
  process(controls, output, start = 0, stop = output.length) {
    const k = kernel();
    const [ctl, lens, out] = this.buffers;
    const n = Math.min(BLOCK, output.length);
    const view = ctl.view;
    if (this._lengthsMemory !== k.memory.buffer) {
      this._lengthsMemory = k.memory.buffer;
      this._lengths = new Uint32Array(k.memory.buffer, lens.ptr, TONE_CONTROLS.length);
    }
    const lengths = this._lengths;
    for (let c = 0; c < TONE_CONTROLS.length; c++) {
      const values = controls[TONE_CONTROLS[c]] ?? DEFAULT_VALUES[TONE_CONTROLS[c]];
      if (values.length > 1) {
        view.set(values.subarray(0, n), c * BLOCK);
        lengths[c] = n;
      } else {
        view[c * BLOCK] = values[0];
        lengths[c] = 1;
      }
    }
    k.tone_process(this.ptr, ctl.ptr, lens.ptr, BLOCK, out.ptr, n, start, stop);
    output.set(out.view.subarray(0, n));
  }
}

// ---------------------------------------------------------------------------
// The synth: every note of a sound in one place (dsp/src/synth, dsp/PATCH.md)
// ---------------------------------------------------------------------------


/**
 * Every note of one sound, rendered in Rust. Times are frames: samples
 * since the synth was made (`frame` is where the next render starts).
 */
const NOTHING_ENDED = Object.freeze([]);

export class Synth extends Native {
  /** `seed` starts the random drift and noise; a fresh one by default */
  constructor(sampleRate, seed = Math.floor(Math.random() * 2 ** 52)) {
    const k = kernel();
    super(k.synth_new(sampleRate, seed), k.synth_free,
      [new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(64), new Buffer(SYNTH_MAX_OSCS * OVERRIDE_FIELDS)]);
    this.sampleRate = sampleRate;
  }

  /**
   * A patch object (dsp/PATCH.md) into slot `slot` (0..31; each sound the
   * document makes has its own); throws if the synth refuses it
   */
  setPatch(patch, slot = 0) {
    this.setEncodedPatch(encodePatch(patch), slot);
  }

  /** A patch already in its flat form (encodePatch) */
  setEncodedPatch(data, slot = 0) {
    const k = kernel();
    const buf = new Buffer(data.length);
    buf.view.set(data);
    const ok = k.synth_set_patch(this.ptr, slot, buf.ptr, data.length);
    buf.free();
    if (!ok) throw new Error('the synth refused this patch');
  }

  /**
   * A recording (mono Float32Array at `rate` Hz) into sample slot `slot`
   * (0..63), for sample oscillators; throws if refused
   */
  setSample(slot, data, rate) {
    const k = kernel();
    const buf = new Buffer(Math.max(1, data.length));
    buf.view.set(data);
    const ok = k.synth_set_sample(this.ptr, slot, buf.ptr, data.length, rate);
    buf.free();
    if (!ok) throw new Error('the synth refused this sample');
  }

  clearSample(slot) {
    kernel().synth_clear_sample(this.ptr, slot);
  }

  /** Set the clock to the host's frame (an AudioWorklet's currentFrame) */
  setFrame(frame) {
    kernel().synth_set_frame(this.ptr, frame);
  }

  /** One live value, gliding: ('oscillator', i, 'cutoff', v), ('modulator', i, 'rate', v), ('route', i, null, v) */
  setParam(kind, index, param, value, slot = 0) {
    const k = { oscillator: 0, modulator: 1, route: 2 }[kind];
    const p = kind === 'oscillator' ? OSC_PARAMS[param] : kind === 'modulator' ? MOD_PARAMS[param] : 0;
    kernel().synth_set_param(this.ptr, slot, k, index, p ?? 0, value);
  }

  get frame() {
    return kernel().synth_frame(this.ptr);
  }

  get active() {
    return kernel().synth_active(this.ptr);
  }

  /**
   * Start note `id`. `slot` picks the patch; `overrides` (encodeOverrides,
   * or a list per oscillator of { octave, attack, decay, sustain, release,
   * unison }) carries the note's own note-time values. Returns false
   * for a refused start. Drain takeEnded() after each render.
   */
  noteOn(id, frequency, { slot = 0, gain = 1, velocity = 127, midi = 60, frame = this.frame, overrides = null } = {}) {
    const k = kernel();
    let ptr = 0;
    let len = 0;
    if (overrides) {
      const data = overrides instanceof Float32Array ? overrides : encodeOverrides(overrides);
      const buf = this.buffers[3];
      len = Math.min(data.length, buf.n);
      buf.view.set(len === data.length ? data : data.subarray(0, len));
      ptr = buf.ptr;
    }
    return !!k.synth_try_note_on(this.ptr, id, slot, frequency, gain, velocity, midi, frame, ptr, len);
  }

  /** Release note `id`; its release takes at most `maxRelease` seconds */
  noteOff(id, frame = this.frame, maxRelease = Infinity) {
    kernel().synth_note_off(this.ptr, id, frame, maxRelease);
  }

  /** Take back queued events (mask: 1 start, 2 release, 4 stop, 8 glide).
   * Returns true only when the note's start was removed. */
  unschedule(id, mask = 15) {
    return !!kernel().synth_unschedule_checked(this.ptr, id, mask);
  }

  stop(id, frame = this.frame) {
    kernel().synth_stop(this.ptr, id, frame);
  }

  glide(id, frequency, frame = this.frame, seconds = 0) {
    kernel().synth_glide(this.ptr, id, frequency, frame, seconds);
  }

  setBend(value) { kernel().synth_set_bend(this.ptr, value); }
  setPressure(value) { kernel().synth_set_pressure(this.ptr, value); }
  setNotePressure(id, value) { kernel().synth_set_note_pressure(this.ptr, id, value); }

  /** Ids of notes that have finished since the last call */
  takeEnded() {
    const k = kernel();
    const buf = this.buffers[2];
    let ended = null;
    for (;;) {
      const n = k.synth_take_ended(this.ptr, buf.ptr, buf.n);
      if (n === 0) return ended ?? NOTHING_ENDED;
      const ids = new Uint32Array(k.memory.buffer, buf.ptr, n);
      if (ended) ended.push(...ids);
      else ended = Array.from(ids);
      if (n < buf.n) return ended;
    }
  }

  /** Render into two Float32Arrays of the same length */
  render(outL, outR) {
    const k = kernel();
    const [l, r] = this.buffers;
    for (let start = 0; start < outL.length; start += BLOCK) {
      const n = Math.min(BLOCK, outL.length - start);
      k.synth_render(this.ptr, l.ptr, r.ptr, n);
      // Read the current Wasm views after rendering. Only a partial block needs a slice.
      outL.set(n === BLOCK ? l.view : l.view.subarray(0, n), start);
      outR.set(n === BLOCK ? r.view : r.view.subarray(0, n), start);
    }
  }
}

/**
 * The output limiter: looks ahead, so nothing leaves above the ceiling.
 * Its output is `latency` samples late.
 */
export class Limiter extends Native {
  constructor(sampleRate) {
    const k = kernel();
    super(k.limiter_new(sampleRate), k.limiter_free,
      [new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK), new Buffer(BLOCK)]);
    this.latency = k.limiter_latency(this.ptr);
  }
  /**
   * A block. A null input is silence; a null right input copies the left;
   * a null right output is skipped. `ceiling` is linear (1 = full scale).
   * Returns how much is still going on: 0 once silent and at rest.
   */
  process(inL, inR, outL, outR, ceiling) {
    if ((inL && inL.length < outL.length) || (inR && inR.length < outL.length) ||
        (outR && outR.length < outL.length)) throw new RangeError('Short limiter channel');
    const k = kernel();
    const [lIn, rIn, lOut, rOut] = this.buffers;
    let activity = 0;
    for (let start = 0; start < outL.length; start += BLOCK) {
      const n = Math.min(BLOCK, outL.length - start);
      if (inL) lIn.view.set(inL.subarray(start, start + n));
      if (inR) rIn.view.set(inR.subarray(start, start + n));
      const a = k.limiter_process(this.ptr, inL ? lIn.ptr : 0, inR ? rIn.ptr : 0,
        lOut.ptr, outR ? rOut.ptr : 0, n, ceiling);
      outL.set(lOut.view.subarray(0, n), start);
      if (outR) outR.set(rOut.view.subarray(0, n), start);
      if (a > activity) activity = a;
    }
    return activity;
  }
}
