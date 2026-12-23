// Node and Wasm, no sound device. Keep all logging and statistics outside the timed work.
import assert from 'node:assert/strict';
import { engine, chord } from './patches.mjs';

const [a = 'stock', b = 'current', suite = 'main', repeats = '4', ...between] = process.argv.slice(2);
const names = [a, ...between, b];
assert.ok(Number.isInteger(+repeats) && +repeats > 0);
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
} else if (suite === 'attack') {
  add('Linden', 64, 96000, 1, 440, true);
} else if (suite === 'moving') {
  for (const kind of ['sawtooth', 'square', 'pulse']) add(kind, 14, 48000, 8, 2637);
  for (const rate of [48000, 96000]) add('pulse', 64, rate, 8, 2637 * rate / 48000);
  for (const test of tests) test.moving = true;
} else if (suite === 'timeline') {
  for (const kind of ['sawtooth', 'square', 'pulse']) add(kind, 14, 48000, 8, 7043);
  add('pulse', 14, 48000, 8, 3521);
  add('pulse', 14, 48000, 1, 3521);
  for (const [voices, rate] of [[14, 48000], [64, 48000], [64, 96000]]) {
    add('pulse', voices, rate, 8, 2637 * rate / 48000);
    tests.at(-1).moving = true;
  }
  add('Linden', 14, 48000);
  add('Linden', 64, 96000);
  add('Linden', 64, 96000, 1, 440, true);
} else if (suite === 'upper') {
  for (const kind of ['sawtooth', 'square', 'pulse']) {
    for (const hz of [440, 2637, 3521, 7043]) add(kind, 14, 48000, 8, hz);
    add(kind, 14, 48000, 1, 3521);
  }
} else throw Error('Expected main, quick, attack, moving, timeline or upper');

const versions = await Promise.all(names.map(engine));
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
    const warmup = test.attack ? 0 : 192;
    if (test.moving) {
      // Cross control boundaries on purpose. Queue before timing, like a score.
      const seconds = (count / 2 - 1) * 128 / test.rate;
      for (let i = 0; i < test.voices; i++) {
        const scale = (1 + i * 0.0001) * test.rate / 48000;
        s.glide(i + 1, 7043 * scale, warmup * 128 + 3, seconds);
        s.glide(i + 1, 1763 * scale, (warmup + count / 2) * 128 + 5, seconds);
      }
    }
    for (let i = -warmup; i < count; i++) {
      if (test.moving && test.kind === 'pulse' && i >= 0 && i % 20 === 0) {
        s.setParam('oscillator', 0, 'duty', i % 40 ? 23 : 77);
      }
      const begin = performance.now();
      s.render(l, r);
      s.takeEnded();
      if (i >= 0) times[start + i] = performance.now() - begin;
    }
    assert.equal(s.active, test.voices);
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite));
    s.free();
  }
  // Keep the block index so a late first strike can be distinguished from
  // a later outlier. Gather diagnostics only after the timed loop.
  const late = [];
  if (suite === 'attack') {
    times.forEach((ms, i) => {
      if (ms > deadline) late.push({ group: Math.floor(i / count), block: i % count, ms });
    });
  }
  times.sort();
  return {
    p50: times[blocks / 2 - 1],
    p99: times[Math.ceil(0.99 * blocks) - 1],
    ...(suite === 'attack' && { late, worst: times.at(-1) }),
    over: times.filter(x => x > deadline).length,
  };
}
const median = sequence => {
  const values = sequence.sort((x, y) => x - y), mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
};
for (const test of tests) {
  const blocks = suite === 'quick' ? 288 : ['upper', 'timeline'].includes(suite) ? 600 : 1200;
  // Rotate the starting engine. Use a multiple of the engine count so each
  // version occupies every slot equally often (AB, BA with two engines).
  const runs = versions.map(() => []);
  for (let i = 0; i < Number(repeats); i++) {
    for (let j = 0; j < versions.length; j++) {
      const id = (i + j) % versions.length;
      runs[id].push(trial(versions[id], test, blocks));
    }
  }
  const stats = runs.map(set => ({
    p50: median(set.map(t => t.p50)),
    p99Percent: median(set.map(t => t.p99)) * test.rate / 1280,
    over: set.reduce((n, t) => n + t.over, 0),
  }));
  console.error(test.kind, test.voices, test.rate, test.attack ? 'attack' : test.moving ? 'glide' : test.hz, test.copies,
    ...stats.map(s => [s.p50.toFixed(4), s.p99Percent.toFixed(2), s.over].join('/')));
  results.push({ test, blocks, stats, runs });
}
console.log(JSON.stringify({ versions: names, node: process.version, suite, units: 'ms', results }, null, 2));
