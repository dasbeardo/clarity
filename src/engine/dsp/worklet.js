/**
 * Clarity's own signal processing on the audio thread, as AudioWorklet
 * processors (the "new" engine; see ./next.js). The processing itself is
 * the Rust crate in dsp/, run as WebAssembly through ./kernel.js:
 *
 *   clarity-filter  a zero-delay-feedback state-variable filter (lowpass,
 *                   highpass, bandpass, notch) with a soft-saturating band
 *                   state: sweeps stay smooth, resonance sings instead of
 *                   whistling, and loud input bends rather than clips
 *   clarity-reverb  an 8-line feedback delay network with input diffusion,
 *                   high-frequency damping and slow modulation of the lines
 *   clarity-drive   the distortion curve run at 4x the sample rate, so
 *                   heavy settings stay free of aliasing
 *
 * This file is bundled with its imports (Vite in the web app, esbuild in
 * the iPhone app), so it loads as one module.
 */
import { SVFilter, FDNReverb, Drive } from './kernel.js';

if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
  /** Per-channel state, grown when the input gains channels */
  const perChannel = (list, count, make) => {
    // A variable-width node can lose a channel. Never restore its old
    // history into a later, unrelated stereo note, or fold left into right.
    while (count < list.length) list.pop().free();
    while (list.length < count) list.push(make());
    return list;
  };

  /** Free a processor's Rust state as it ends */
  const freeAll = (list) => {
    for (const item of list) item.free();
    list.length = 0;
  };

  /**
   * An error thrown from process() ends a processor for good: the browser
   * plays silence in its place until the page is loaded again, and on
   * master that is every note. So a block that fails is one block of
   * silence instead: the state that failed is let go, the next block starts
   * clean, and the page is told once.
   */
  const survive = (processor, outputs, error, drop) => {
    for (const output of outputs) for (const channel of output) channel.fill(0);
    try { drop(); } catch (e) { /* its memory may be lost; the sound is not */ }
    if (processor.failed) return;
    processor.failed = true;
    try { processor.port.postMessage({ error: String(error?.message || error) }); } catch (e) { /* fine */ }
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
      this.ringing = false;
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
      // Only the app ends a processor (stopProcessing, as its note or chain
      // is cleared away). No input is just silence: master's processors sit
      // idle between notes and must still be there for the next one.
      if (this.stopped) {
        freeAll(this.filters);
        return false;
      }
      const connected = !!input?.length;
      if (!connected && !this.ringing) return true;
      try {
        const filters = perChannel(this.filters, output.length, () => new SVFilter(sampleRate, this.mode));
        this.ringing = connected;
        for (let ch = 0; ch < output.length; ch++) {
          // The kernel copies input before writing output. Reuse the output
          // as a zero block to advance time without allocating on the audio thread.
          const out = output[ch];
          const source = connected ? input[Math.min(ch, input.length - 1)] : out.fill(0);
          filters[ch].process(source, out, params.frequency, params.resonance);
          if (!this.ringing) {
            for (let i = 0; i < out.length; i++) {
              if (Math.abs(out[i]) > 1e-9) { this.ringing = true; break; }
            }
          }
        }
        if (!this.ringing) for (const filter of filters) filter.reset();
      } catch (error) {
        // Nothing is left ringing: the state that held it is gone
        this.ringing = false;
        survive(this, outputs, error, () => { const old = this.filters; this.filters = []; freeAll(old); });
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
      this.stopped = false;
      this.port.onmessage = (e) => { if (e.data?.stop) this.stopped = true; };
    }
    process(inputs, outputs, params) {
      if (this.stopped) return this.end();
      const input = inputs[0];
      const output = outputs[0];
      const inL = input && input.length ? input[0] : null;
      const inR = input && input.length > 1 ? input[1] : null;
      // With no input it keeps running: the tail rings out, and a master
      // reverb waits for the next note. Only stopProcessing ends it.
      try {
        this.reverb ??= new FDNReverb(sampleRate);
        this.reverb.process(inL, inR, output[0], output.length > 1 ? output[1] : null, params.decay[0]);
      } catch (error) {
        survive(this, outputs, error, () => { const old = this.reverb; this.reverb = null; old?.free(); });
      }
      return true;
    }
    end() {
      this.reverb?.free();
      this.reverb = null;
      return false;
    }
  }

  class DriveProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'amount', defaultValue: 25, minValue: 0, maxValue: 100, automationRate: 'k-rate' }];
    }
    constructor() {
      super();
      this.drives = [];
      this.remaining = 0;
      this.stopped = false;
      this.port.onmessage = (e) => { if (e.data?.stop) this.stopped = true; };
    }
    process(inputs, outputs, params) {
      const input = inputs[0];
      const output = outputs[0];
      if (this.stopped) {
        freeAll(this.drives);
        return false;
      }
      // Two 48-tap filters at 4x rate have at most 24 frames of history.
      const connected = !!input?.length;
      if (!connected && !this.remaining) return true;
      try {
        const drives = perChannel(this.drives, output.length, () => new Drive());
        for (let ch = 0; ch < output.length; ch++) {
          const out = output[ch];
          const source = connected ? input[Math.min(ch, input.length - 1)] : out.fill(0);
          drives[ch].process(source, out, params.amount[0]);
        }
        this.remaining = connected ? 24 : Math.max(0, this.remaining - (output[0]?.length ?? 0));
      } catch (error) {
        // Its history went with the state that failed
        this.remaining = 0;
        survive(this, outputs, error, () => { const old = this.drives; this.drives = []; freeAll(old); });
      }
      return true;
    }
  }

  registerProcessor('clarity-filter', FilterProcessor);
  registerProcessor('clarity-reverb', ReverbProcessor);
  registerProcessor('clarity-drive', DriveProcessor);
}
