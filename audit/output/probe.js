// Use the same performance for every run, including the two engine revisions.
// Inject the stereo input before the real master chain to isolate its behavior.
import * as schemas from '../../src/dsl/schemas.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { Parser } from '../../src/dsl/parser.js';
import { _sharedChains } from '../../src/engine/osc-effects.js';
import { AudioEngine } from '../../src/engine/engine.js';
import { _setChosen, engineProblem, loadNewEngine } from '../../src/engine/dsp/next.js';
import url from '../../src/engine/dsp/worklet.js?worker&url';

schemas.initializeChordValues();

function phrase(buffer) {
  const chords = [
    [50, 57, 64, 65],
    [53, 60, 64, 69],
    [46, 53, 60, 62],
    [48, 55, 62, 64],
  ];
  const rate = buffer.sampleRate;
  const left = buffer.getChannelData(0),
    right = buffer.getChannelData(1);
  chords.forEach((chord, bar) => {
    const gain = [0.14, 0.95, 0.25, 0.74][bar];
    chord.forEach((midi, n) => {
      const freq = 440 * 2 ** ((midi - 69) / 12);
      const at = Math.round((0.1 + bar * 0.7 + n * 0.011) * rate);
      for (let i = 0; i < rate * 0.92; i++) {
        const t = i / rate,
          phase = 2 * Math.PI * t * freq;
        const env = Math.min(1, t * 400, (0.92 - t) * 12) * Math.exp(-4 * t);
        const sample = gain * env * (Math.sin(phase) + 0.33 * Math.sin(2 * phase) * Math.exp(-10 * t));
        left[at + i] += sample * (1 - n * 0.1);
        right[at + i] += sample * (0.7 + n * 0.1);
      }
    });
  });
}

function stimulus(ctx, name) {
  const music = name === 'phrase';
  const buffer = ctx.createBuffer(2, Math.round(ctx.sampleRate * (music ? 3.2 : 0.54)), ctx.sampleRate);
  if (music) phrase(buffer);
  else {
    const a = buffer.getChannelData(0),
      b = buffer.getChannelData(1);
    for (let i = Math.floor(ctx.sampleRate * 0.1); i < a.length; i++) {
      const t = i / ctx.sampleRate - 0.1;
      const sine = Math.cos(2 * Math.PI * 220 * t);
      if (name === 'quiet') a[i] = 0.15 * sine;
      else if (name === 'echo') a[i] = t < 0.005 ? 1.7 * sine : 0;
      else if (name === 'tremolo') a[i] = 0.84 * sine;
      else a[i] = (t < 0.001 ? 5 : 0.3) * sine;
      b[i] = -a[i] / 4;
    }
  }
  return buffer;
}

function measure(buffer) {
  let peak = 0,
    overs = 0,
    energy = 0;
  for (let ch = 0; ch < 2; ch++) {
    const channel = buffer.getChannelData(ch);
    for (const v of channel) {
      if (!Number.isFinite(v)) throw Error('Nonfinite sample');
      peak = Math.max(peak, Math.abs(v));
      if (Math.abs(v) > 1) overs++;
      energy += v * v;
    }
  }
  if (!peak) throw Error('Missing signal');
  return { peak, overs, rms: Math.sqrt(energy / (2 * buffer.length)) };
}

async function trial(engine, name, rate, enabled = true) {
  const sweep = name === 'tremolo',
    echo = name === 'echo';
  const store = new InstanceStore();
  const doc = [
    'oscillator tone',
    ...(sweep ? ['lfo wob', '  rate 4', '  depth 100'] : []),
    ...(echo ? ['delay repeat', '  time 100', '  feedback 100', '  mix 100'] : []),
    'master',
    '  volume 100',
    ...(sweep ? ['    modulation wob'] : []),
    ...(echo ? ['  effect repeat'] : []),
    '  limiter ' + (enabled ? 'on' : 'off'),
  ].join('\n');
  const { errors, warnings } = new Parser(schemas, store).parse(doc);
  if (errors.length || warnings.length) throw Error(JSON.stringify({ errors, warnings }));
  const ctx = new OfflineAudioContext(2, Math.round(rate * (name === 'phrase' ? 3.32 : 0.7)), rate);
  _setChosen(engine);
  if (engine !== 'classic' && !(await loadNewEngine(ctx, url))) throw Error(engineProblem());
  const audio = new AudioEngine(ctx, store);
  audio.applySnapshot();
  // Remove the startup ramp to isolate below-threshold gain and peak timing.
  audio.masterGain.gain.cancelScheduledValues(0);
  audio.masterGain.gain.setValueAtTime(1, 0);
  const source = ctx.createBufferSource();
  source.buffer = stimulus(ctx, name);
  source.connect(audio.busIn);
  source.start();
  const out = await ctx.startRendering();
  const onset = (b) => b.getChannelData(0).findIndex((x) => x !== 0);
  const lag = onset(out) - onset(source.buffer);
  const stats = { engine, name, rate, enabled, lag, input: measure(source.buffer), ...measure(out) };
  if (name === 'quiet') {
    let maxError = 0;
    for (let ch = 0; ch < 2; ch++) {
      const src = source.buffer.getChannelData(ch),
        dst = out.getChannelData(ch);
      for (let i = 0; i < src.length; i++) maxError = Math.max(maxError, Math.abs(src[i] - dst[i + lag]));
    }
    stats.maxError = maxError;
  }
  return { stats, out };
}

// This delay belongs to the oscillator. Its tail survives master replacement.
async function switchDuringTail() {
  _setChosen('classic');
  const ctx = new OfflineAudioContext(2, 48000, 48000);
  const store = new InstanceStore(),
    parser = new Parser(schemas, store);
  function parse(enabled) {
    const { errors } = parser.parse(
      [
        'oscillator a',
        '  effect echo',
        '  volume 10',
        '  release 10',
        'delay echo',
        '  time 80',
        '  feedback 100',
        '    modulation l',
        'lfo l',
        '  rate 2',
        '  depth 20',
        'master',
        '  limiter ' + enabled,
      ].join('\n'),
    );
    if (errors.length) throw Error(JSON.stringify(errors));
  }
  parse('on');
  const audio = new AudioEngine(ctx, store);
  const handle = audio.noteOn(60);
  audio.noteOff(handle, { when: 0.15 });
  const [chain] = _sharedChains(ctx).values();
  const delay = chain.processors[0];
  const cap = () => delay.nodes.find((n) => n.curve).curve.at(-1);
  const curve = [cap()];
  const paused = ctx.suspend(0.25);
  const render = ctx.startRendering();
  await paused;
  parse('off');
  audio.applySnapshot();
  curve.push(cap());
  const next = ctx.suspend(0.65);
  await ctx.resume();
  await next;
  parse('on');
  audio.applySnapshot();
  curve.push(cap());
  await ctx.resume();
  const measured = measure(await render);
  return { curve, ...measured };
}

export async function run() {
  const toggle = await switchDuringTail();
  const results = [];
  let take;
  for (const engine of ['classic', 'new', 'synth']) {
    for (const rate of [44100, 48000, 96000]) {
      for (const name of ['quiet', 'transient', 'tremolo', 'echo']) {
        const { stats } = await trial(engine, name, rate);
        results.push(stats);
      }
    }
    results.push((await trial(engine, 'transient', 48000, false)).stats);
    const { stats, out } = await trial(engine, 'phrase', 48000);
    results.push(stats);
    if (engine === 'synth') take = out;
  }
  // Preserve over-range samples for external gain-matched listening renders.
  const a = take.getChannelData(0),
    b = take.getChannelData(1);
  const stereo = new Float32Array(take.length * 2);
  for (let i = 0; i < a.length; i++) {
    stereo[2 * i] = a[i];
    stereo[2 * i + 1] = b[i];
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([stereo]));
  link.download = 'phrase.f32';
  document.body.append(link);
  link.click();
  return { browser: navigator.userAgent, toggle, results };
}
