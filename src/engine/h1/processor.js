// Standalone AudioWorklet module. One instance owns exactly one note.
// The C output consists of two planar Float32 buffers in fixed WASM memory.
const CAPACITY = 512;

class H1Voice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'detune', automationRate: 'k-rate' }];
  }

  constructor({ processorOptions: options }) {
    super();
    const { module, model, midi, velocity, seed, start } = options;
    const dsp = new WebAssembly.Instance(module).exports;
    const offset = dsp.boot(sampleRate, model === 'aurora', midi, velocity, seed);
    this.render = dsp.render;
    this.samples = new Float32Array(dsp.memory.buffer, offset, CAPACITY * 2);
    this.start = start;
    this.strikeEnd = 0;
    this.gate = options;
    this.port.onmessage = ({ data }) => { this.gate = data; };
  }

  process(inputs, outputs, parameters) {
    const left = outputs[0][0], right = outputs[0][1];
    const { values, silence, stop } = this.gate;
    const end = currentFrame + left.length;
    const limit = Math.min(end, silence, stop);
    let pos = Math.max(this.start, currentFrame);
    // A tap can start and finish in the same audio quantum. Give a live
    // strike 25 ms from its first rendered sample. Score gates stay exact.
    if (!this.strikeEnd && pos < limit) this.strikeEnd = pos + Math.round(sampleRate * 0.025);
    const release = this.gate.live ? Math.max(this.strikeEnd, this.gate.release) : this.gate.release;
    // Keep h1's own release curve, tapering only the end of the bounded tail.
    const fade = silence < Infinity ? Math.min(sampleRate * 0.3, (silence - release) / 2) : 0;
    while (pos < limit) {
      const held = pos < release;
      const n = Math.min(CAPACITY, (held ? Math.min(limit, release) : limit) - pos);
      this.render(n, held, parameters.detune[0], values[0], values[1], values[2], values[3]);
      for (let i = 0; i < n; i++, pos++) {
        const gain = !held && silence - pos < fade ? (silence - pos) / fade : 1;
        left[pos - currentFrame] = this.samples[i] * gain;
        right[pos - currentFrame] = this.samples[CAPACITY + i] * gain;
      }
    }
    // Downstream delay/reverb can still be ringing after the dry note ends.
    if (end < stop) return true;
    this.port.postMessage('ended');
    return false;
  }
}

registerProcessor('clarity-h1', H1Voice);
