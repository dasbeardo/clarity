import assert from 'node:assert/strict'
import { engine } from './patches.mjs'
import { tone, spectrum, analyze, db, voice, render, peak } from './signals.mjs'

const versions = await Promise.all([engine('stock'), engine('current')])
const rows = [], sweeps = []
for (const rate of [44100, 48000, 96000]) {
  for (const wave of ['sawtooth', 'square', 'pulse']) {
    for (const hz of [439, 1763, 2637, 3521, 7043, 12007, 17011]) {
      const [a, b] = versions.map(v => tone(v, rate, wave, 23, hz))
      if (hz <= rate / 22) {
        assert.deepEqual(a, b)
        rows.push({ rate, wave, hz, exact: true })
        continue
      }
      let k = Math.ceil(rate / (2 * hz))
      if (wave === 'square' && k % 2 === 0) k++
      // Above one third of the rate the square's first odd fold wraps again.
      const results = [a, b].map(x => ({
        ...spectrum(x, hz),
        ...analyze(x, hz, k),
      }))
      const [old, candidate] = results
      const change = db(candidate.fundamental / old.fundamental)
      assert.ok(Math.abs(change) < 0.001, JSON.stringify({ rate, wave, hz, change }))
      assert.ok(candidate.residualDb < old.residualDb, JSON.stringify({ rate, wave, hz }))
      rows.push({ rate, wave, hz, change, old, candidate })
    }
    for (const duty of [1, 23, 50, 99]) {
      const s = voice(versions[1], rate, wave, duty, { envelope: { release: 0.01 } })
      s.noteOn(1, rate / 40)
      s.glide(1, 0.49 * rate, 128, 0.42)
      s.glide(1, rate / 40, rate / 2, 0.42)
      s.noteOff(1, rate)
      const x = render(s, rate / 3)
      s.setParam('oscillator', 0, 'duty', 100 - duty)
      const y = render(s, rate * 0.75)
      assert.equal(s.active, 0)
      s.free()
      const max = Math.max(peak(x), peak(y))
      assert.ok(max > 0 && max < 1)
      sweeps.push({ rate, wave, duty, max })
    }
  }
}
console.log(JSON.stringify({ rows, sweeps }, null, 2))
