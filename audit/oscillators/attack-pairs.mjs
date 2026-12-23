// Match the first 32 ms of each 64-note attack block by block. Run separately
// from the uninstrumented benchmark. This process has no audio output.
import assert from 'node:assert/strict';
import { chord, engine, linden } from './patches.mjs';

const [a = 'reference', b = 'current', mode = 'fresh'] = process.argv.slice(2);
assert.ok(['fresh', 'reuse'].includes(mode));
const versions = await Promise.all([engine(a), engine(b)]);
const test = { kind: 'Linden', voices: 64, rate: 96000 };
const groups = 500, warmup = 25, length = 24;
const deadline = 128000 / test.rate;
const l = new Float32Array(128), r = new Float32Array(128);
const records = versions.map(() => ({
  wall: new Float64Array(groups * length),
  cpu: new Float64Array(groups * length),
}));

// Reuse the same instruments and pre-resolve each MIDI override to avoid
// rebuilding the synth, parser output and patch for every new strike.
const held = mode === 'reuse' && versions.map(({ Synth }) => chord(Synth, { ...test, voices: 0 }));
const notes = Array.from({ length: test.voices }, (_, i) => {
  const midi = 42 + ((i * 7) % 37);
  return [i + 1, 440 * 2 ** ((midi - 69) / 12),
    { midi, gain: 0.02, velocity: 86, overrides: linden(midi).overrides }];
});
for (let group = -warmup; group < groups; group++) {
  const synths = held || versions.map(({ Synth }) => chord(Synth, test));
  if (held) {
    for (const s of held) {
      for (const note of notes) s.noteOn(...note);
    }
  }
  for (let block = 0; block < length; block++) {
    for (let j = 0; j < 2; j++) {
      const id = (group + block + j) & 1;
      const s = synths[id];
      const before = process.threadCpuUsage();
      const start = performance.now();
      s.render(l, r);
      s.takeEnded();
      const wall = performance.now() - start;
      const { user, system } = process.threadCpuUsage(before);
      if (group >= 0) {
        const index = group * length + block;
        records[id].wall[index] = wall;
        records[id].cpu[index] = (user + system) / 1000;
      }
    }
  }
  for (const s of synths) {
    assert.equal(s.active, test.voices);
    if (held) {
      for (const [id] of notes) s.stop(id);
      // The 8 ms stop fade at 96 kHz takes six render quanta.
      for (let i = 0; i < 7; i++) s.render(l, r);
      assert.equal(s.active, 0);
      assert.equal(s.takeEnded().length, test.voices);
    } else {
      s.free();
    }
  }
}

if (held) for (const s of held) s.free();

function stats(times) {
  const sorted = times.slice().sort();
  const at = q => sorted[Math.ceil(times.length * q) - 1];
  return {
    p50: at(0.5), p99: at(0.99), p999: at(0.999), worst: at(1),
    over: times.filter(x => x > deadline).length,
  };
}
const results = records.map(({ wall, cpu }) => {
  const late = [];
  for (let i = 0; i < wall.length; i++) {
    if (wall[i] > deadline || cpu[i] > deadline) {
      late.push({ group: Math.floor(i / length), block: i % length, wall: wall[i], cpu: cpu[i] });
    }
  }
  return { wall: stats(wall), cpu: stats(cpu), late };
});
console.log(JSON.stringify({ versions: [a, b], node: process.version, mode, test,
  groups, warmup, length, deadline, units: 'ms', results }, null, 2));
