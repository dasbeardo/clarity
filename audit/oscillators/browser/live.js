// The stock synth worklet is the only sound source. A downstream counter discards
// every sample. No user input, microphone, or audible output is needed.
import source from '../../../src/engine/dsp/worklet.js?worker&url'
import { encodePatch, encodeOverrides } from '../../../src/engine/dsp/patch-format.js'
import * as schemas from '../../../src/dsl/schemas.js'
import { InstanceStore } from '../../../src/dsl/instance-store.js'
import { Parser } from '../../../src/dsl/parser.js'
import { buildPatch } from '../../../src/engine/synth-patch.js'
import linden from '../Linden.mix?raw'

const meterSource = `
class AuditMeter extends AudioWorkletProcessor {
 constructor(){
  super()
  this.start=0; this.end=0; this.first=-1; this.gaps=0; this.blocks=0; this.peak=0; this.bad=0
  this.port.onmessage=({data})=>{ this.start=data.start;this.end=data.end;this.repeat=data.repeat }
 }
 process(inputs,outputs){
  for(const c of outputs[0]) c.fill(0)
  if(!this.end)return true
  const x=inputs[0]?.[0]
  if(!x)return true
  let power=0
  for(let i=0;i<x.length;i++){
    const a=Math.abs(x[i])
    if(!Number.isFinite(a))this.bad++
    if(a>0&&this.first<0)this.first=currentFrame+i
    this.peak=Math.max(this.peak,a)
    power+=a*a
  }
  // Repeated attacks hold for 400 ms every 500 ms. Only examine blocks
  // entirely inside each note, allowing a frame for the initial zero.
  const age = currentFrame - this.start
  const into = age % (sampleRate / 2)
  const held = this.repeat ? into > 0 && into + x.length <= sampleRate * .4 : age > sampleRate * .10
  if(held && currentFrame<this.end){
    this.blocks++
    if(power===0)this.gaps++
  }
  if(currentFrame>this.end+sampleRate*1.1){
    this.port.postMessage({first:this.first,gaps:this.gaps,blocks:this.blocks,peak:this.peak,bad:this.bad,lastPower:power})
    this.end=0
  }
  return true
 }
}
registerProcessor('audit-discard',AuditMeter)`

export async function muted(pulse = false, repeat = false) {
  schemas.initializeChordValues()
  const store = new InstanceStore()
  const parsed = new Parser(schemas, store).parse(linden)
  if (parsed.errors.length) throw Error('Bad patch')
  const build = (midi) =>
    buildPatch({
      store,
      components: store.getAllComponentsInScope('global'),
      scopeKey: 'note_c4',
      env: { midi, velocity: 86 },
    })
  const t0 = performance.now()
  const ctx = new AudioContext({ latencyHint: 'interactive', ...(repeat && { sampleRate: 96000 }) })
  const meterURL = URL.createObjectURL(new Blob([meterSource], { type: 'text/javascript' }))
  try {
    await ctx.resume()
    const t1 = performance.now()
    await ctx.audioWorklet.addModule(source)
    const t2 = performance.now()
    await ctx.audioWorklet.addModule(meterURL)
    const meter = new AudioWorkletNode(ctx, 'audit-discard')
    const node = new AudioWorkletNode(ctx, 'hotmix-synth', { numberOfInputs: 0, outputChannelCount: [2] })
    node.connect(meter).connect(ctx.destination)
    const rate = ctx.sampleRate
    const start = Math.round((ctx.currentTime + 0.25) * rate)
    const strikes = repeat ? 6 : 1
    const voices = repeat ? 64 : 14
    const end = start + (repeat ? strikes * rate / 2 : rate * 4)
    const sound = pulse ? {
      drift: 0, oscillators: [{ wave: 'pulse', duty: 50, unison: 8, spread: 9, width: 85, volume: 20 }],
      modulators: [{ kind: 'lfo', rate: 2, depth: 44 }],
      routes: [{ source: 0, target: { oscillator: 0, param: 'duty' }, unit: 'absolute' }],
    } : build(60).patch
    const commands = [['patch', 0, encodePatch(sound)]]
    for (let i = 0; i < voices; i++) {
      const midi = 42 + ((i * 7) % 37)
      const hz = pulse ? 3521 * (1 + i / 10000) : 440 * 2 ** ((midi - 69) / 12)
      const overrides = pulse ? null : encodeOverrides(build(midi).overrides)
      for (let n = 0; n < strikes; n++) {
        const id = n * voices + i + 1
        const at = start + n * rate / 2
        commands.push(['on', id, 0, hz, 0.02, 86, midi, at, overrides])
        if (pulse) {
          commands.push(['glide', id, 7043 + i, start + rate, 0.75])
          commands.push(['glide', id, 1763 + i, start + 2 * rate, 1.4])
        }
        commands.push(repeat ? ['off', id, at + rate * 0.4, 0.02] : ['off', id, end])
      }
    }
    const ended = []
    let timer
    const wait = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('No graph response')), 12000)
      node.onprocessorerror = () => reject(Error('Processor failure'))
      node.port.onmessage = ({ data }) => {
        if (data.ended) ended.push(...data.ended)
      }
      meter.port.onmessage = ({ data }) => resolve(data)
    })
    meter.port.postMessage({ start, end, repeat })
    node.port.postMessage(commands)
    const endAt = performance.now() + 3500
    const churn = () => {
      const t = performance.now()
      while (performance.now() - t < 12) {}
      if (performance.now() < endAt) setTimeout(churn, 38)
    }
    setTimeout(churn, 500)
    const result = await wait.finally(() => clearTimeout(timer))
    return {
      agent: navigator.userAgent,
      rate,
      openMs: t1 - t0,
      addModuleMs: t2 - t1,
      start,
      end,
      ended,
      offset: result.first - start,
      ...result,
    }
  } finally {
    await ctx.close()
    URL.revokeObjectURL(meterURL)
  }
}
