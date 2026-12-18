/**
 * Clarity's DSP, from the Rust crate in dsp/, as WebAssembly. The module's
 * bytes are in ./kernel.wasm.js (built by `npm run build:dsp`), so this
 * loads anywhere without fetching: the AudioWorklet, the iPhone app, the
 * tests.
 *
 * The classes wrap the Rust processors. Each owns memory inside the
 * module: call free() when it is done (the worklet does, as each processor
 * ends); anything forgotten is freed when it is garbage-collected.
 */
import { WASM_BASE64 } from './kernel.wasm.js';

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
    this.ptr = kernel().clarity_alloc(n);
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
    kernel().clarity_free(this.ptr, this.n);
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
  return kernel().clarity_resonance_to_q(MODES[mode] ?? 0, resonance);
}

/** The filter's saturation: tanh-like, clamped at +-3 */
export function softClip(x) {
  return kernel().clarity_soft_clip(x);
}

/** The language's distortion curve, as a function (amount 0..100) */
export function driveCurve(x, amount) {
  return kernel().clarity_drive_curve(x, amount);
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
