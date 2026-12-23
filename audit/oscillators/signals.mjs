import assert from 'node:assert/strict'

export function voice(engine, rate, wave, duty, extra = {}) {
  const s = new engine.Synth(rate, 37)
  s.setPatch({ drift: 0, oscillators: [{ wave, duty, volume: 40, ...extra }] })
  return s
}

export function render(s, n) {
  const x = new Float32Array(n)
  s.render(x, new Float32Array(n))
  assert.ok(x.every(Number.isFinite))
  return x
}

export function tone(engine, rate, wave, duty, hz, n = rate) {
  const s = voice(engine, rate, wave, duty)
  s.noteOn(1, hz)
  if (n === rate) render(s, rate) // skip initial gain ramp in steady-state bins
  const x = render(s, n)
  s.free()
  return x
}

export const rms = x => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length)
export const db = ratio => 20 * Math.log10(Math.max(1e-7, ratio))
export const peak = x => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0)

function bin(x, hz) {
  const step = 2 * Math.PI * hz / x.length
  let re = 0, im = 0
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos(i * step)
    im -= x[i] * Math.sin(i * step)
  }
  return Math.hypot(re, im) * 2 / x.length
}

export function analyze(x, hz, k) {
  const rate = x.length
  const fundamental = bin(x, hz)
  const fold = Math.abs(rate - k * hz)
  assert.ok(fold > 0 && fold < rate / 2 && fold % hz !== 0)
  // Also measure the strongest fold in the more audible 0–10 kHz region.
  // Skip duplicate bins and wanted harmonics. One second of integer pitch.
  const bins = new Set()
  for (let i = 1; i <= 240; i++) {
    const f = i * hz % rate
    const reflected = Math.min(f, rate - f)
    if (reflected % hz !== 0 && reflected < 10000) bins.add(reflected)
  }
  const low = [...bins].map(f => ({ hz: f, db: db(bin(x, f) / fundamental) })).sort((a,b) => b.db - a.db)[0]
  return { fundamental, foldHz: fold, foldDb: db(bin(x, fold) / fundamental), below10k: low, rms: rms(x), peak: peak(x) }
}

// A one-second, integer-Hz tone. Subtract the power of all wanted bins
// from total mean-square. Include DC in the remaining energy.
export function spectrum(x, hz) {
  let wanted = 0
  const harmonics = []
  for (let f = hz; f < x.length / 2; f += hz) {
    const amplitude = bin(x, f)
    harmonics.push(amplitude)
    wanted += amplitude * amplitude / 2
  }
  const remainder = Math.max(0, rms(x) ** 2 - wanted)
  return { harmonics, residualDb: db(Math.sqrt(2 * remainder) / harmonics[0]) }
}
