// Local time per stereo render call, including JS/Wasm buffer copies.
// No device, worklet scheduling or master effects in this measurement.
import { performance } from 'node:perf_hooks';
import { Limiter } from '../../src/engine/dsp/kernel.js';

const frames = 128;
const count = 6000;
const trials = [];
for (let trial = 0; trial < 3; trial++) {
  for (const rate of [44100, 48000, 96000]) {
    for (const level of [0.15, 3]) {
      const a = Float32Array.from({ length: frames }, (_, i) => level * Math.cos((2 * Math.PI * i) / frames));
      const b = a.map((x) => -0.2 * x);
      const left = new Float32Array(frames),
        right = new Float32Array(frames);
      const measured = new Float64Array(count);
      const ceiling = 10 ** (-1 / 20);
      const limiter = new Limiter(rate);
      for (let i = -512; i < count; i++) {
        const t = performance.now();
        limiter.process(a, b, left, right, ceiling);
        const elapsed = performance.now() - t;
        if (i >= 0) measured[i] = elapsed;
      }
      limiter.free();
      measured.sort();
      const p99 = measured[Math.ceil(0.99 * count) - 1];
      trials.push({
        trial,
        rate,
        level,
        p99,
        deadlinePercent: (p99 * rate) / (10 * frames),
        max: measured.at(-1),
      });
    }
  }
}
console.log(JSON.stringify({ frames, count, units: 'ms', trials }, null, 2));
