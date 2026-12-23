// Node and Wasm, no sound device. Keep all logging and statistics outside the timed work.
import assert from 'node:assert/strict';
import { engine, chord } from './patches.mjs';

const [a = 'stock', b = 'current', suite = 'main', repeats = '4'] = process.argv.slice(2);
const tests = [];
function add(kind, voices, rate, copies = 1, hz = 440, attack = false) {
  tests.push({ kind, voices, rate, copies, hz, attack });
}
if (suite === 'main' || suite === 'quick') {
  for (const n of [14, 64]) add('Linden', n, 48000);
  add('Linden', 64, 96000);
  add('Linden', 64, 96000, 1, 440, true);
  add('sine', 14, 48000, 8);
  add('pulse', 14, 48000, 8, 3521);
  add('triangle', 1, 48000);
  add('sine', 0, 48000);
} else if (suite === 'upper') {
  for (const kind of ['sawtooth', 'square', 'pulse']) {
    for (const hz of [440, 2637, 3521, 7043]) add(kind, 14, 48000, 8, hz);
    add(kind, 14, 48000, 1, 3521);
  }
} else throw Error('Expected main, quick or upper');

const versions = await Promise.all([engine(a), engine(b)]);
const results = [];
function trial({ Synth }, test, blocks) {
  const l = new Float32Array(128), r = new Float32Array(128);
  const times = new Float64Array(blocks);
  const deadline = 128000 / test.rate;
  // The attack test restarts every 32 ms. Its timer includes the first render
  // (and therefore starting the queued voices), but excludes host construction.
  const count = test.attack ? 24 : blocks;
  for (let start = 0; start < blocks; start += count) {
    const s = chord(Synth, test);
    for (let i = test.attack ? 0 : -192; i < count; i++) {
      const begin = performance.now();
      s.render(l, r);
      s.takeEnded();
      if (i >= 0) times[start + i] = performance.now() - begin;
    }
    assert.equal(s.active, test.voices);
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite));
    s.free();
  }
  times.sort();
  return {
    p50: times[blocks / 2 - 1],
    p99: times[Math.ceil(0.99 * blocks) - 1],
    over: times.filter(x => x > deadline).length,
  };
}
const median = sequence => {
  const values = sequence.sort((x, y) => x - y), mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
};
for (const test of tests) {
  const blocks = suite === 'quick' ? 288 : suite === 'upper' ? 600 : 1200;
  const runs = [[], []];
  for (let i = 0; i < Number(repeats); i++) {
    for (const id of i % 2 ? [1, 0] : [0, 1]) runs[id].push(trial(versions[id], test, blocks));
  }
  const stats = runs.map(set => ({
    p50: median(set.map(t => t.p50)),
    p99Percent: median(set.map(t => t.p99)) * test.rate / 1280,
    over: set.reduce((n, t) => n + t.over, 0),
  }));
  console.error(test.kind, test.voices, test.rate, test.attack ? 'attack' : test.hz, test.copies,
    ...stats.map(s => [s.p50.toFixed(4), s.p99Percent.toFixed(2), s.over].join('/')));
  results.push({ test, blocks, stats, runs });
}
console.log(JSON.stringify({ versions: [a, b], node: process.version, units: 'ms', results }, null, 2));
