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
    while (list.length < count) list.push(make());
    return list;
  };

  /** Free a processor's Rust state as it ends */
  const freeAll = (list) => {
    for (const item of list) item.free();
    list.length = 0;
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
      if (!input || input.length === 0) return true;
      const filters = perChannel(this.filters, output.length, () => new SVFilter(sampleRate, this.mode));
      for (let ch = 0; ch < output.length; ch++) {
        filters[ch].process(input[Math.min(ch, input.length - 1)], output[ch], params.frequency, params.resonance);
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
      this.reverb.process(inL, inR, output[0], output.length > 1 ? output[1] : null, params.decay[0]);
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
      if (!input || input.length === 0) return true;
      const drives = perChannel(this.drives, output.length, () => new Drive());
      for (let ch = 0; ch < output.length; ch++) {
        drives[ch].process(input[Math.min(ch, input.length - 1)], output[ch], params.amount[0]);
      }
      return true;
    }
  }

  registerProcessor('clarity-filter', FilterProcessor);
  registerProcessor('clarity-reverb', ReverbProcessor);
  registerProcessor('clarity-drive', DriveProcessor);
}
