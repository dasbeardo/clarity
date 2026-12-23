// Compare both channels and the block containing each completion. This harness
// also exercises partial blocks, reuse, live edits and release at a decay boundary.
import assert from 'node:assert/strict';
import { engine, chord } from './patches.mjs';

const [a = 'stock', b = 'current', mode = 'exact'] = process.argv.slice(2);
assert.ok(['exact', 'sine', 'edges'].includes(mode));
const versions = await Promise.all([engine(a), engine(b)]);
const results = [];
function fixture(Synth, rate, kind) {
  if (kind === 'Linden') return chord(Synth, { kind, rate, voices: 14 });
  const s = new Synth(rate, 37);
  const patch = {
    drift: 1.5, bendRange: 200,
    oscillators: [1, 2, 8].map((unison, i) => ({
      wave: kind, volume: 8, unison, width: 84, spread: 19, detune: i * 2, duty: 23,
      envelope: { attack: 0.003, decay: 0.003, sustain: i === 1 ? 0 : 0.4, release: 0.042 },
      filter: i === 2 ? { mode: 'lowpass', cutoff: 5000, resonance: 3 } : undefined,
      sample: kind === 'sample' ? { slot: 0, loop: true } : undefined,
    })),
    modulators: [{ kind: 'lfo', rate: 7 }, { kind: 'noise', rate: 3 }],
    routes: [0, 1].map(source => ({
      source, target: { oscillator: source, param: 'detune' }, amount: 0.02, unit: 'cents',
    })),
  };
  if (kind === 'sample') s.setSample(0, Float32Array.from({ length: 256 }, (_, i) => Math.sin(i / 17)), 44100);
  s.setPatch(patch);
  s.noteOn(1, 293, { frame: 5 });
  s.noteOn(2, 487, { frame: 145, overrides: [{ unison: 8, octave: 1 }] });
  return s;
}
for (const rate of [44100, 48000, 96000]) {
  for (const kind of ['Linden', 'sine', 'sample', 'triangle', 'pulse', 'square', 'sawtooth']) {
    const instances = versions.map(({ Synth }) => fixture(Synth, rate, kind));
    const ids = kind === 'Linden' ? 14 : 2;
    let total = 0, changed = 0, max = 0, power = 0, residual = 0;
    const ended = [];
    for (let step = 0; step < 580; step++) {
      const n = [127, 128, 129, 47, 256][step % 5];
      const rendered = instances.map(s => {
        if (step === 3) s.setParam('oscillator', 0, 'volume', 0);
        if (step === 9) s.setParam('oscillator', 2, 'width', 0);
        if (step === 18) s.setParam('oscillator', 2, 'spread', 41);
        if (step === 29) s.setParam('oscillator', 0, 'volume', 18);
        if (step === 40) s.glide(1, 277, s.frame + 3, 0);
        if (step === 70) s.glide(1, 812, s.frame + 13, 0.049);
        if (step === 90) s.setBend(0.4);
        if (step === 97) s.setPressure(0.7);
        if (step === 150) s.setParam('oscillator', 0, 'duty', 81);
        if (step === 189) s.setParam('oscillator', 1, 'detune', 153);
        if (step === 224) for (let i = 1; i <= ids; i++) s.noteOff(i, s.frame + i, 0.054);
        if (step === 380) s.noteOn(81, 411, { overrides: [{ unison: 2, octave: -1 }] });
        if (step === 434) s.stop(81);
        const l = new Float32Array(n), r = new Float32Array(n);
        s.render(l, r);
        return { l, r, ended: s.takeEnded() };
      });
      assert.deepEqual(rendered[0].ended, rendered[1].ended);
      ended.push(...rendered[0].ended);
      for (const ch of ['l', 'r']) {
        for (let i = 0; i < n; i++) {
          const x = rendered[0][ch][i], y = rendered[1][ch][i];
          const diff = Math.abs(x - y);
          max = Math.max(max, diff);
          power += x * x;
          residual += diff * diff;
          if (x !== y) changed++;
          total++;
        }
      }
    }
    for (const s of instances) {
      assert.equal(s.active, 0);
      s.free();
    }
    assert.equal(new Set(ended).size, ids + 1);
    assert.equal(ended.length, ids + 1);
    assert.ok(power > 0 && Number.isFinite(residual));
    const relative = Math.sqrt(residual / power);
    if (mode !== 'exact' && ['sine', 'Linden'].includes(kind)) {
      assert.ok(relative < 1e-8 && max < 1e-6, JSON.stringify({ kind, rate, relative, max }));
    } else if (!(mode === 'edges' && ['pulse', 'square', 'sawtooth'].includes(kind))) {
      assert.equal(changed, 0, kind + ' at ' + rate);
    }
    results.push({ kind, rate, total, changed, relative, max, ended });
  }
}
console.log(JSON.stringify({ versions: [a, b], mode, results }, null, 2));
