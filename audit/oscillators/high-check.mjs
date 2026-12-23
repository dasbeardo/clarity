// Full-band regression against the previous four-sample correction. No speakers.
import assert from 'node:assert/strict';
import { engine } from './patches.mjs';

const [a = 'reference', b = 'current'] = process.argv.slice(2);
const versions = await Promise.all([engine(a), engine(b)]);
const rows = [];
const blocks = [1, 7, 63, 8, 128, 129, 99, 257];
for (const rate of [44100, 48000, 96000]) {
  for (const wave of ['sawtooth', 'square', 'pulse']) {
    for (const copies of [1, 8]) {
      const synths = versions.map(({ Synth }) => {
        const s = new Synth(rate, 37);
        s.setPatch({
          drift: 0, bendRange: 200,
          oscillators: [{ wave, duty: 23, unison: copies, width: 80, spread: 11, volume: 10,
            envelope: { attack: 0.003, release: 0.025 } }],
        });
        // Include the two crossovers, narrow pulse overlap and Nyquist.
        s.noteOn(1, 3521, { frame: 13 });
        s.glide(1, 7043, 4000, 0);
        s.glide(1, rate / 40, 8001, 0.075);
        s.glide(1, 0.51 * rate, 16003, 0.15);
        s.glide(1, 0.49 * rate, 33002, 0);
        s.glide(1, rate / 22, 36004, 0);
        s.glide(1, rate / 16, 38004, 0);
        s.glide(1, rate / 4, 40002, 0);
        s.glide(1, 7043, 44011, 0.05);
        s.noteOff(1, 55000);
        return s;
      });
      const ids = [];
      let total = 0, different = 0, max = 0, signal = 0, residual = 0;
      for (let block = 0; synths[0].frame < 60000; block++) {
        const n = blocks[block % blocks.length];
        const results = synths.map(s => {
          if (block === 82) s.setParam('oscillator', 0, 'duty', 1);
          if (block === 165) s.setParam('oscillator', 0, 'duty', 99);
          if (block === 270) s.setParam('oscillator', 0, 'duty', 50);
          if (block === 489) s.setBend(-0.5);
          if (block === 510) s.setParam('oscillator', 0, 'spread', 41);
          if (block === 530) s.setParam('oscillator', 0, 'width', 22);
          const pcm = new Float32Array(n * 2);
          s.render(pcm.subarray(0, n), pcm.subarray(n));
          return { pcm, ended: s.takeEnded() };
        });
        assert.deepEqual(results[0].ended, results[1].ended);
        ids.push(...results[0].ended);
        for (let i = 0; i < n * 2; i++) {
          const x = results[0].pcm[i], y = results[1].pcm[i];
          if (x !== y) different++;
          max = Math.max(max, Math.abs(x - y));
          residual += (x - y) ** 2;
          signal += x ** 2;
          total++;
        }
      }
      assert.deepEqual(ids, [1]);
      for (const s of synths) {
        assert.equal(s.active, 0);
        s.free();
      }
      const relativeRms = Math.sqrt(residual / signal);
      assert.ok(signal > 0 && Number.isFinite(relativeRms));
      rows.push({ rate, wave, copies, total, different, max, relativeRms });
    }
  }
}
console.log(JSON.stringify({ versions: [a, b], rows }, null, 2));
assert.ok(rows.every(r => r.different === 0));
