// Standalone AudioWorklet. One fixed Rust bank per AudioWorkletGlobalScope.
// A scheduled note takes a slot at its first sample, never during lookahead.
// The engine budgets 24 active strings. The rest let stolen strings fade.
const SLOTS = 32;
const STRIDE = 128;
const used = new Uint8Array(SLOTS);
let bank;
let samples;
class WireProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'detune', automationRate: 'k-rate' }];
  }

  constructor({ processorOptions: options }) {
    super();
    if (!bank) {
      bank = new WebAssembly.Instance(options.module).exports;
      samples = new Float32Array(bank.memory.buffer);
    }
    this.slot = -1;
    this.start = options.start;
    this.midi = options.midi;
    this.velocity = options.velocity;
    this.seed = options.seed;
    this.strikeEnd = 0;
    this.quiet = 0;
    this.done = false;
    this.gate = options;
    this.port.onmessage = event => { this.gate = event.data; };
  }

  retire() {
    if (this.slot >= 0) used[this.slot] = 0;
    this.slot = -1;
    this.done = true;
  }

  process(inputs, outputs, parameters) {
    const left = outputs[0][0], right = outputs[0][1];
    const end = currentFrame + left.length;
    const { values, silence, stop, live } = this.gate;
    const limit = Math.min(end, silence, stop);
    let pos = Math.max(this.start, currentFrame);
    if (!this.done && this.slot < 0 && pos < limit) {
      const slot = used.indexOf(0);
      // Never restart another note's oscillator, even in an extreme burst.
      // A stolen slot becomes available as its short output fade completes.
      if (slot < 0 && pos - this.start > .025 * sampleRate) this.retire();
      if (slot >= 0) {
        this.slot = slot;
        used[slot] = 1;
        bank.strike(slot, sampleRate, this.midi, this.velocity, values[0], values[1],
          values[2], values[3], this.seed);
        this.strikeEnd = pos + Math.round(.025 * sampleRate);
      }
    }
    // Let fast taps speak. Sequenced gates keep their written length.
    const release = live ? Math.max(this.strikeEnd, this.gate.release) : this.gate.release;
    const fade = Math.min(.06 * sampleRate, (silence - release) * .5);
    const cents = parameters.detune[0];
    while (this.slot >= 0 && pos < limit) {
      const held = pos < release;
      const n = Math.min(STRIDE, (held ? Math.min(limit, release) : limit) - pos);
      const offset = bank.render(this.slot, n, held, cents, values[2], values[3]) >>> 2;
      let peak = 0;
      for (let i = 0; i < n; i++, pos++) {
        const level = !held && silence - pos < fade ? (silence - pos) / fade : 1;
        const l = samples[offset + i] * level;
        const r = samples[offset + STRIDE + i] * level;
        left[pos - currentFrame] = l;
        right[pos - currentFrame] = r;
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
      }
      // Reclaim inaudible strings. Downstream effects keep their own stop time.
      this.quiet = peak < 1e-6 ? this.quiet + n : 0;
      if (!held && this.quiet > sampleRate * .08) this.retire();
    }
    if (end >= silence) this.retire();
    if (end < stop) return true;
    this.retire();
    this.port.postMessage('ended');
    return false;
  }
}
registerProcessor('clarity-wire', WireProcessor);
