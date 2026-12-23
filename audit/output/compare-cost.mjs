// Isolate the synth. The master limiter runs in a different node and is
// measured separately by cost.mjs. Use the same compiler for both kernels.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Synth as Current } from '../../src/engine/dsp/kernel.js';
import { Synth as Baseline } from './runs/stock/src/engine/dsp/kernel.js';
import { buildPatch } from '../../src/engine/synth-patch.js';
import * as schemas from '../../src/dsl/schemas.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { Parser } from '../../src/dsl/parser.js';

schemas.initializeChordValues();
const store = new InstanceStore();
const doc = readFileSync(new URL('./Linden.mix', import.meta.url), 'utf8');
assert.deepEqual(new Parser(schemas, store).parse(doc).errors, []);
function patch(midi) {
  return buildPatch({
    store,
    components: store.getAllComponentsInScope('global'),
    scopeKey: 'note_c4',
    env: { midi, velocity: 86 },
  });
}
function test(Synth, rate, n) {
  const synth = new Synth(rate, 37);
  synth.setPatch(patch(60).patch);
  for (let i = 0; i < n; i++) {
    const midi = 42 + ((i * 7) % 37);
    synth.noteOn(i + 1, 440 * 2 ** ((midi - 69) / 12), {
      midi,
      gain: 0.02,
      velocity: 86,
      overrides: patch(midi).overrides,
    });
  }
  const left = new Float32Array(128),
    right = new Float32Array(128);
  const costs = new Float64Array(1200);
  for (let i = -192; i < costs.length; i++) {
    const start = performance.now();
    synth.render(left, right);
    synth.takeEnded();
    if (i >= 0) costs[i] = performance.now() - start;
  }
  assert.equal(synth.active, n);
  synth.free();
  costs.sort();
  const budget = 128000 / rate;
  return {
    p50: costs[599],
    p99: costs[1187],
    deadlinePercent: (100 * costs[1187]) / budget,
    over: costs.filter((x) => x > budget).length,
  };
}

const trials = [];
for (const [rate, notes] of [
  [48000, 14],
  [48000, 64],
  [96000, 64],
]) {
  for (let i = 0; i < 4; i++) {
    for (const Synth of i % 2 ? [Current, Baseline] : [Baseline, Current]) {
      trials.push({
        rate,
        notes,
        i,
        engine: Synth === Baseline ? 'baseline' : 'current',
        ...test(Synth, rate, notes),
      });
    }
  }
}
console.log(JSON.stringify({ frames: 128, iterations: 1200, units: 'ms', trials }, null, 2));
