// Identical scores, clock, drift seed and MIDI overrides through three Wasm builds.
// Render only the synth so master effects cannot mask a change or break a null.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import * as schemas from '../../src/dsl/schemas.js'
import { Parser } from '../../src/dsl/parser.js'
import { InstanceStore } from '../../src/dsl/instance-store.js'
import { buildPatch } from '../../src/engine/synth-patch.js'
import { tempoOf } from '../../src/engine/resolve.js'
import { PRESETS } from '../../src/presets.js'
import { encodeWav } from '../../src/recording.js'
import { engine } from '../oscillators/patches.mjs'

const builds = await Promise.all(['stock', 'lean', 'current'].map(engine))
const output = new URL('../oscillators/runs/music/', import.meta.url)
mkdirSync(output, { recursive: true })
const read = name => readFileSync(new URL(name + '.mix', import.meta.url), 'utf8')
const preset = name => PRESETS.find(p => p.name === name).doc
const rate = 48000
const frame = t => Math.round(rate * t)
const db = x => 20 * Math.log10(x)

function parse(doc) {
  const store = new InstanceStore()
  const { loop, errors, warnings } = new Parser(schemas, store).parse(doc)
  assert.deepEqual([...errors, ...warnings], [])
  return { store, loop }
}

// Keep the entire song, loop and phrase text in sync with the preset.
// Crossing changes the five instrument names, levels and master settings.
function checkArrangement() {
  const original = preset('First Light · Full Song')
  const crossing = read('full/First-Light-Crossing')
  const score = doc => doc.match(/^song\n[\s\S]+?(?=^master$|^instrument )/m)[0]
    .replace(/^    (instrument|volume) .*$/gm, '').trim()
  assert.equal(score(crossing), score(original))
  assert.equal(tempoOf(parse(crossing).store), tempoOf(parse(original).store))
  parse(read('full/Night-Ferry'))
}
checkArrangement()

// Events are [seconds, MIDI key, held seconds, attack velocity].
function lift() {
  const { store, loop } = parse(preset('First Light · Full Song'))
  const melody = loop.tracks.find(t => t.name === 'melody')
  const step = 240 * melody.step / tempoOf(store)
  return melody.phrases.find(p => p.name === 'lift').events
    .filter(e => e.start < 64 && e.midi != null)
    .map(e => [0.08 + step * e.start, e.midi + 24, e.duration * step,
      Math.round(melody.volume * 1.27)])
}

function broken(chords, beat, velocities, hold) {
  return chords.flatMap((keys, bar) => keys.map((midi, i) => [
    0.08 + bar * beat * 4 + i * beat / 2, midi, (hold - i / 2) * beat, velocities[i],
  ]))
}

const linden = broken([
  [50, 57, 64, 65, 69, 76], [46, 53, 60, 62, 65, 69],
  [50, 57, 64, 65, 69, 76], [46, 53, 60, 62, 65, 69],
], 0.48, [86, 49, 53, 70, 62, 93], 3.8)
for (const [i, note] of linden.entries()) note[3] += i < 12 ? -19 : 23

const wire = broken([
  [45, 52, 59, 60, 67, 64, 60, 59], [41, 48, 55, 57, 64, 60, 57, 55],
  [43, 50, 57, 59, 62, 69, 67, 62], [45, 52, 59, 60, 64, 67, 71, 76],
], 0.46, [90, 54, 74, 60, 107, 72, 57, 69], 4.1)
const shoal = [[50, 57, 60, 64], [46, 53, 57, 62], [48, 55, 62, 64], [50, 57, 60, 65]]
  .flatMap((chord, j) => chord.map((midi, i) => [0.12 + j * 2 + 0.025 * i, midi, 1.92, [61, 78, 97, 80][i]]))
const hull = [38, 0, 50, 45, 0, 36, 38, 0, 34, 0, 41, 46, 0, 33, 36, 37,
  38, 0, 50, 0, 45, 0, 43, 41, 36, 0, 43, 0, 48, 0, 33, 0]
  .flatMap((midi, i, line) => midi ? [[0.1 + 0.24 * i, midi, line[i + 1] ? 0.17 : 0.38, [109, 74, 89, 61, 98, 82, 73, 65][i % 8]]] : [])
const filament = [[0, 76, 3], [3, 79, 1], [4, 81, 2], [7, 83, 1], [8, 86, 4], [12, 83, 2], [14, 81, 2],
  [16, 79, 3], [19, 76, 1], [20, 74, 2], [23, 71, 1], [24, 76, 6]]
  .flatMap(([start, midi, length], i) => [0, 1].map(octave =>
    [0.08 + (start + 32 * octave) * 0.142, midi - 12 + 12 * octave, length * 0.133, [93, 60, 77, 66, 105, 75, 64][i % 7]]))
  .sort((a, b) => a[0] - b[0])

const cases = [
  ['filament', read('voices/Filament'), filament, 10],
  ['lift', preset('Plain Lead'), lift(), 10.5],
  ['linden', read('../oscillators/Linden'), linden, 9],
  ['wire', read('voices/Wire-Native'), wire, 8.5],
  ['shoal', read('voices/Shoal'), shoal, 10],
  ['hull', read('voices/Hull'), hull, 8.5],
]

function prepare(doc, notes) {
  const { store } = parse(doc)
  const components = store.getAllComponentsInScope('global')
  const score = notes.map(([when, midi, hold, velocity]) => {
    const resolved = buildPatch({ store, components, scopeKey: 'note_' + midi, env: { midi, velocity }, when })
    assert.ok(resolved, 'Every note must resolve to a Rust patch')
    return { ...resolved, midi, velocity, start: frame(when), end: frame(when + hold) }
  })
  // Note-time envelope and octave overrides may differ. The continuous patch
  // controls and routes must be fixed for the duration of the phrase.
  const controls = p => p.oscillators.map(({ octave, envelope, unison, ...rest }) => rest)
  for (const note of score) {
    assert.deepEqual(controls(note.patch), controls(score[0].patch))
    assert.deepEqual(note.patch.routes, score[0].patch.routes)
    assert.deepEqual(note.patch.modulators, score[0].patch.modulators)
  }
  return score
}

function render({ Synth }, notes, seconds) {
  const s = new Synth(rate, 3127)
  const audio = [new Float32Array(frame(seconds)), new Float32Array(frame(seconds))]
  try {
    s.setPatch(notes[0].patch)
    for (const [i, { midi, velocity, start, end, overrides }] of notes.entries()) {
      s.noteOn(i + 1, 440 * 2 ** ((midi - 69) / 12),
        { frame: start, gain: velocity / 127, midi, velocity, overrides })
      s.noteOff(i + 1, end)
    }
    s.render(...audio)
    const ended = s.takeEnded().sort((a, b) => a - b)
    assert.deepEqual(ended, notes.map((_, i) => i + 1))
    assert.equal(s.active, 0)
    return audio
  } finally {
    s.free()
  }
}

function metrics(channels) {
  let peak = 0, energy = 0
  for (const samples of channels) {
    for (const x of samples) {
      peak = Math.max(peak, Math.abs(x))
      energy += x * x
    }
  }
  assert.ok(Number.isFinite(energy) && energy > 0)
  return { peak, rms: Math.sqrt(energy / (2 * channels[0].length)) }
}

const results = []
for (const [name, doc, melody, seconds] of cases) {
  const score = prepare(doc, melody)
  const [stock, prior, current] = builds.map(b => render(b, score, seconds))
  let differences = 0, residual = 0
  for (let c = 0; c < 2; c++) {
    assert.ok(prior[c].every((x, i) => x === current[c][i]), name + ' changed during optimization')
    for (let i = 0; i < stock[c].length; i++) {
      const d = stock[c][i] - current[c][i]
      if (d !== 0) differences++
      residual += d * d
    }
  }
  const pair = [stock, current]
  const levels = pair.map(metrics)
  const target = Math.min(10 ** (-24 / 20), ...levels.map(t => 0.75 * t.rms / t.peak))
  const gain = levels.map(t => target / t.rms)
  const files = pair.map((audio, i) => {
    const wav = encodeWav(audio.map(x => x.map(v => v * gain[i])), rate)
    writeFileSync(new URL(name + (i ? '-current.wav' : '-stock.wav'), output), wav)
    return Buffer.from(wav)
  })
  const values = 2 * frame(seconds)
  const delta = residual ? db(Math.sqrt(residual / values) / levels[0].rms) : null
  results.push({ name, notes: score.length, seconds, values, differences, deltaDb: delta,
    previousToCurrentDifferences: 0, levels, trimDb: gain.map(db), targetRmsDb: db(target),
    identicalWav: files[0].equals(files[1]) })
  console.log(name, score.length, 'notes', differences, 'values differ from stock', delta)
}
writeFileSync(new URL('results.json', output), JSON.stringify(results, null, 2) + '\n')
