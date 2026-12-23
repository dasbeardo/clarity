import { mkdirSync, writeFileSync } from 'node:fs'
import { engine } from './patches.mjs'
import { fileURLToPath } from 'node:url'
import { render, voice, rms, db, peak } from './signals.mjs'
import { encodeWav } from '../../src/recording.js'
import assert from 'node:assert/strict'

const shipped = await engine('stock')
const upper = await engine('current')
const output = fileURLToPath(new URL('./runs/listen', import.meta.url))
mkdirSync(output, { recursive: true })
const rate = 48000
const frequency = midi => 440 * 2 ** ((midi - 69) / 12)

function phrase(engine, wave) {
  const s = voice(engine, rate, wave, 23, {
    envelope: { attack: 0.005, decay: 0.095, sustain: 0.6, release: 0.04 },
  })
  // Time in eighth notes at 120 bpm. A soft pickup, then a high answer.
  const score = [
    [0, 88, 0.75, 0.6], [1, 93, 0.75, 0.82], [2, 97, 1.4, 0.8],
    [3.5, 100, 0.4, 0.55], [4, 105, 1.5, 0.85], [6, 104, 0.85, 0.65],
    [7, 100, 0.75, 0.73], [8, 102, 1.25, 0.88], [9.5, 97, 0.35, 0.51],
    [10, 93, 1.5, 0.7],
  ]
  for (const [i, [at, midi, length, gain]] of score.entries()) {
    s.noteOn(i + 1, frequency(midi), { midi, frame: at * 12000, gain })
    s.noteOff(i + 1, (at + length) * 12000)
  }
  const x = render(s, 3 * rate)
  assert.equal(s.active, 0)
  s.free()
  return x
}

function slide(engine) {
  const s = voice(engine, rate, 'pulse', 23, { envelope: { attack: 0.01, release: 0.055 } })
  s.noteOn(1, frequency(93))
  s.glide(1, frequency(108), 2400, 0.90)
  s.glide(1, frequency(93), 50400, 0.78)
  s.noteOff(1, 90000)
  const x = render(s, 2 * rate)
  assert.equal(s.active, 0)
  s.free()
  return x
}

const result = []
for (const wave of ['sawtooth', 'square', 'pulse', 'slide']) {
  const takes = [shipped, upper].map(engine => wave === 'slide' ? slide(engine) : phrase(engine, wave))
  const gap = 0.5 * rate
  const pair = new Float32Array(2 * takes[0].length + gap)
  const levels = takes.map((take, index) => {
    const gain = 10 ** (-27 / 20) / rms(take)
    const x = take.map(v => v * gain)
    assert.ok(peak(x) < 0.4)
    pair.set(x, index * (x.length + gap))
    return { trimDb: db(gain), rmsDb: db(rms(x)), peak: peak(x) }
  })
  const key = wave === 'slide' ? 'pulse-glide-half-speed' : wave
  writeFileSync(output + '/' + key + '.wav', encodeWav([pair], wave === 'slide' ? rate / 2 : rate))
  result.push({ key, levels, relativeTrimDb: levels[1].trimDb - levels[0].trimDb })
}
writeFileSync(output + '/levels.json', JSON.stringify(result, null, 2) + '\n')
