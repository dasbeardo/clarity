import * as schemas from '../../../src/dsl/schemas.js'
import { InstanceStore } from '../../../src/dsl/instance-store.js'
import { Parser } from '../../../src/dsl/parser.js'
import { AudioEngine } from '../../../src/engine/engine.js'
import { tempoOf } from '../../../src/engine/resolve.js'
import { Transport } from '../../../src/engine/transport.js'
import { TrackPlayer } from '../../../src/engine/track-player.js'
import {
  chosenEngine,
  engineProblem,
  loadNewEngine,
  usesNewEngine,
  usesSynth,
} from '../../../src/engine/dsp/next.js'
import workletUrl from '../../../src/engine/dsp/worklet.js?worker&url'
import ferry from './Night-Ferry.mix?raw'
import crossing from './First-Light-Crossing.mix?raw'
import { PRESETS } from '../../../src/presets.js'
import { encodeWav } from '../../../src/recording.js'

const rate = 48000
const tailSeconds = 4
// Observe the voice that actually started. A loaded synth can still delegate
// individual notes to the graph, which may itself use worklet processors.
class RenderEngine extends AudioEngine {
  byInstrument = {}
  hosts = new Set()
  maxActive = 0
  resumesRequested = 0

  // In the app a gesture can wake a suspended context. Here suspension is
  // a test barrier. Resuming from voiceOn races the rest of this tick.
  _resumeIfNeeded() {
    if (this.audioContext.state === 'suspended') this.resumesRequested++
  }

  voiceOn(name, frequency, options) {
    const id = super.voiceOn(name, frequency, options)
    const voice = this.voices.get(id)
    if (!voice) throw new Error('Missing voice for ' + name)
    const counts = (this.byInstrument[options.patch?.name ?? 'linden'] ??= { synth: 0, graph: 0 })
    if (voice.synthId != null) {
      counts.synth++
      this.hosts.add(voice.host)
    } else {
      counts.graph++
    }
    this.maxActive = Math.max(this.maxActive, this.voices.size)
    return id
  }

  flush() {
    // Hand off commands before offline rendering resumes, including at frame zero.
    for (const host of this.hosts) host.flush()
  }
}

// Measure the unclamped, unnormalised output. Look for dropouts only inside
// the score, then report the loudest sample in the last half-second of tail.
function measure([left, right], scoreFrames) {
  let peak = 0,
    tailPeak = 0,
    clippedSamples = 0,
    energy = 0
  let gap = 0,
    longestQuietMs = 0
  const block = rate / 100
  for (let i = 0; i < left.length; i += block) {
    let sum = 0
    const end = Math.min(i + block, left.length)
    for (let j = i; j < end; j++) {
      const l = left[j],
        r = right[j]
      sum += l * l + r * r
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      if (j >= left.length - rate / 2) tailPeak = Math.max(tailPeak, Math.abs(l), Math.abs(r))
      if (Math.abs(l) > 1) clippedSamples++
      if (Math.abs(r) > 1) clippedSamples++
    }
    if (!Number.isFinite(sum)) throw new Error('Invalid audio near frame ' + i)
    energy += sum
    if (i >= rate / 10 && end <= scoreFrames) {
      gap = sum < 1e-8 * 2 * block ? gap + 10 : 0
      longestQuietMs = Math.max(longestQuietMs, gap)
    }
  }
  if (!peak) throw new Error('Silent render')
  return { peak, rms: Math.sqrt(energy / (2 * left.length)), clippedSamples, longestQuietMs, tailPeak }
}

const songs = new Map([
  ['crossing', { name: 'First Light Crossing', doc: crossing, expected: 650 }],
  ['ferry', { name: 'Night Ferry', doc: ferry, expected: 768 }],
  ['light', { name: 'First Light', doc: PRESETS.find(s => s.name === 'First Light · Full Song').doc, expected: 650 }],
])

export async function renderSong(key) {
  const { name, doc, expected } = songs.get(key)
  schemas.initializeChordValues()
  const store = new InstanceStore()
  const parser = new Parser(schemas, store)
  const { loop, errors, warnings } = parser.parse(doc)
  if (errors.length || warnings.length) throw new Error(JSON.stringify({ errors, warnings }))
  const bpm = tempoOf(store)
  const scoreSeconds = (loop.song.beats * 60) / bpm
  const scoreFrames = Math.round(scoreSeconds * rate)
  const ctx = new OfflineAudioContext(2, scoreFrames + tailSeconds * rate, rate)
  const selected = chosenEngine()
  const requested = new URLSearchParams(location.search).get('engine')
  if (requested && requested !== selected) throw new Error('Engine selection mismatch: ' + requested)
  if (selected !== 'classic') {
    if (
      !(await loadNewEngine(ctx, workletUrl)) ||
      !usesNewEngine(ctx) ||
      usesSynth(ctx) !== (selected === 'synth')
    ) {
      throw new Error(engineProblem() || 'Engine unavailable: ' + selected)
    }
  }
  const engine = new RenderEngine(ctx, store)
  const transport = new Transport(ctx)
  engine.setTransport(transport)
  engine.applySnapshot()
  const player = new TrackPlayer(engine)
  player.start(loop, bpm)
  engine.flush()

  // Thirty 128-frame blocks = 80 ms, inside the 100 ms lookahead. Suspend
  // once beyond the coda, then let every release and the room decay freely.
  const step = 30 * 128
  let movingTicks = 0,
    maxAdvance = 0
  let next = ctx.suspend(128 / rate)
  const rendering = ctx.startRendering()
  try {
    await next
    next = ctx.suspend(step / rate)
    await ctx.resume()
    for (let frame = step; ; frame += step) {
      await next
      const before = ctx.currentTime
      transport._tick()
      engine.flush()
      const advance = Math.round(rate * (ctx.currentTime - before))
      if (advance > 0) movingTicks++
      maxAdvance = Math.max(maxAdvance, advance)
      if (advance) throw Error('Offline clock advanced during a suspended tick')
      if (frame > scoreFrames) break
      next = ctx.suspend((frame + step) / rate)
      await ctx.resume()
    }
    if (player.running || transport.queue.length) throw new Error('Clock still running after the coda')
  } finally {
    await ctx.resume()
  }
  const audio = await rendering
  const handlesAtRead = engine.voices.size // Main-thread callbacks may still be pending.
  const channels = [audio.getChannelData(0), audio.getChannelData(1)]
  const { byInstrument, maxActive } = engine
  const routes = Object.values(byInstrument)
  const synthAttacks = routes.reduce((n, r) => n + r.synth, 0)
  const graphAttacks = routes.reduce((n, r) => n + r.graph, 0)
  const diagnostics = {
    engine: selected,
    name,
    handlesAtRead,
    resumeAttempts: engine.resumesRequested,
    movingTicks,
    maxAdvance,
    sampleRate: rate,
    bpm,
    scoreSeconds,
    duration: audio.duration,
    sections: loop.song.sections.map(({ label, start }) => ({ label, startSeconds: (start * 60) / bpm })),
    attacks: synthAttacks + graphAttacks,
    synthAttacks,
    graphAttacks,
    byInstrument,
    maxActive,
    ...measure(channels, scoreFrames),
  }
  if (diagnostics.attacks !== expected) {
    throw new Error(name + ' started ' + diagnostics.attacks + ' voices, expected ' + expected)
  }

  if (selected === 'synth' && key !== 'light' && graphAttacks) {
    throw new Error(name + ' unexpectedly sent ' + graphAttacks + ' notes to the browser graph')
  }

  // Preserve the master level unless the WAV writer would clamp the signal.
  const trim = diagnostics.peak > 1 ? 0.98 / diagnostics.peak : 1
  if (trim !== 1) {
    for (const channel of channels) {
      for (let i = 0; i < channel.length; i++) channel[i] *= trim
    }
  }
  diagnostics.trimDb = 20 * Math.log10(trim)
  diagnostics.exportPeak = diagnostics.peak * trim
  const wav = new Blob([encodeWav(channels, rate)], { type: 'audio/wav' })
  return { wav, diagnostics }
}

const key = new URLSearchParams(location.search).get('song') || 'ferry'
const button = document.querySelector('#render')
const status = document.querySelector('#status')
const output = document.querySelector('#diagnostics')
const download = document.querySelector('#wav')
if (songs.has(key)) {
  document.querySelector('h1').textContent = songs.get(key).name
  status.textContent = 'Ready'
  button.disabled = false
} else {
  status.textContent = 'Error'
  output.textContent = 'Choose ?engine=synth&song=ferry, ?engine=synth&song=light or ?engine=synth&song=crossing.'
}

button.addEventListener('click', async () => {
  button.disabled = true
  status.textContent = 'Rendering'
  output.textContent = ''
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href)
  download.removeAttribute('href')
  download.hidden = true
  try {
    const { wav, diagnostics } = await renderSong(key)
    download.download = diagnostics.name.replaceAll(' ', '-') + '.wav'
    download.href = URL.createObjectURL(wav)
    download.hidden = false
    output.textContent = JSON.stringify(diagnostics, null, 2)
    status.textContent = 'Ready to download'
  } catch (error) {
    status.textContent = 'Error'
    output.textContent = JSON.stringify({ error: String(error) }, null, 2)
  } finally {
    button.disabled = false
  }
})
