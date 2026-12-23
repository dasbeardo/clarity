// Arguments are two run directories (each contains chrome/ and webkit/)
// followed by a new evidence folder. No speaker or microphone I/O.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { encodeWav } from '../../src/recording.js';

const [before, after, dest] = process.argv.slice(2);
if (!dest) throw Error('Usage: node audit/output/compare.mjs BEFORE AFTER DEST');
mkdirSync(dest, { recursive: true });
const read = (...path) => readFileSync(join(...path));
const table = (dir, browser) => JSON.parse(read(dir, browser, 'measurements.json'));
const ceiling = 10 ** (-1 / 20);
const summary = {};
for (const browser of ['chrome', 'webkit']) {
  const a = table(before, browser);
  const b = table(after, browser);
  assert.equal(a.results.length, 42);
  assert.equal(b.results.length, 42);
  const rows = [];
  for (const [i, original] of a.results.entries()) {
    const fixed = b.results[i];
    for (const field of ['engine', 'name', 'rate', 'enabled', 'input']) {
      assert.deepEqual(original[field], fixed[field]);
    }
    if (!fixed.enabled || fixed.engine === 'classic') {
      assert.equal(fixed.lag, original.lag);
      // Routing intentionally changes the classic tremolo with the limiter enabled.
      if (fixed.name !== 'tremolo') assert(Math.abs(fixed.peak - original.peak) < 0.0001);
      continue;
    }
    assert(fixed.peak <= ceiling + 1e-6 && fixed.peak > 0);
    assert.equal(fixed.overs, 0);
    if (fixed.name === 'quiet') {
      assert.equal(fixed.maxError, 0);
      assert.equal(fixed.lag, Math.round(fixed.rate * 0.005));
    }
    rows.push({ ...fixed, beforePeak: original.peak, beforeOvers: original.overs });
  }
  assert.equal(rows.length, 26);
  assert.deepEqual(b.toggle.curve, [1, Math.fround(0.95), 1]);
  summary[browser] = rows;
}

// Delay-align the Chrome captures. Use one scalar per stereo take, no
// per-channel normalization, compression or hard clipping in the comparison.
const rate = 48000,
  frames = rate * 3.32;
const result = [new Float32Array(7 * rate), new Float32Array(7 * rate)];
summary.takes = [before, after].map((dir, i) => {
  const trial = table(dir, 'chrome').results.find((x) => x.name === 'phrase' && x.engine === 'synth');
  const bytes = read(dir, 'chrome', 'phrase.f32');
  const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  assert.equal(samples.length, 2 * frames);
  const gain = 10 ** (-23 / 20) / trial.rms;
  assert(gain * trial.peak < 1);
  const start = i * 3.5;
  for (let k = trial.lag; k < frames; k++) {
    const index = k - trial.lag + start * rate;
    result[0][index] = gain * samples[2 * k];
    result[1][index] = gain * samples[2 * k + 1];
  }
  return { start, gain, originalPeak: trial.peak, originalRms: trial.rms, removedDelay: trial.lag };
});
writeFileSync(join(dest, 'Limiter.wav'), encodeWav(result, rate));
writeFileSync(join(dest, 'comparison.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(summary.takes);
