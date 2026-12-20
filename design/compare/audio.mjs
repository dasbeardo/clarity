// Offline comparison of the new engine's mono distortion stage. Use each
// checkout's graph for the routing and its own compiled Rust for the samples.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sampleRate = 48000;
const mix = 50;
const amount = 2;
const load = (root, file) => import(pathToFileURL(join(root, file)).href);
const peak = samples => samples.reduce((p, x) => Math.max(p, Math.abs(x)), 0);

// Two bars at 120 bpm. Sixteenth, MIDI note, strength. Shorter decays on
// higher partials put most of the brightness at the front of each note.
function plucks() {
  const score = [
    [0, 45, .72], [0, 69, 1], [3, 76, .77], [6, 73, .82],
    [8, 50, .68], [8, 78, .94], [11, 76, .66], [13, 73, .85],
    [16, 42, .72], [16, 69, .93], [19, 73, .66], [21, 76, .81],
    [22, 52, .66], [23, 71, .74], [25, 45, .7], [25, 69, 1],
  ];
  const audio = new Float32Array(4 * sampleRate);
  for (const [step, midi, strength] of score) {
    const start = step * sampleRate / 8;
    const hz = 440 * 2 ** ((midi - 69) / 12);
    for (let i = 0; i < .8 * sampleRate; i++) {
      const t = i / sampleRate;
      let x = 0;
      for (let h = 1; h <= 16; h++) {
        x += Math.sin(2 * Math.PI * hz * h * t) * Math.exp(-(5 + h) * t) / Math.sqrt(h);
      }
      audio[start + i] += strength * x * Math.min(1, t / .002, (.8 - t) / .04);
    }
  }
  const scale = .2 / peak(audio);
  return audio.map(x => scale * x);
}

// The test context only records connections. Read the actual delay from
// the clean branch, and fail if either branch is no longer the one modeled.
async function routing(root) {
  const { createProcessor } = await load(root, 'src/engine/component-factory.js');
  const { fakeContext, installFakeWorklet } = await load(root, 'test/helpers/fake-audio.js');
  const { _markLoaded, _setChosen } = await load(root, 'src/engine/dsp/next.js');
  const ctx = fakeContext({ sampleRate });
  _setChosen('new');
  _markLoaded(ctx);
  const restore = installFakeWorklet();
  let graph;
  try {
    const effect = { type: 'distortion', name: 'drive', attributes: { amount, mix } };
    graph = createProcessor(ctx, { getComponent: () => effect }, effect);
    const { input, output } = graph;
    assert.equal(input.connections.length, 2);
    const pre = input.connections.find(n => n.connections[0].name === 'clarity-drive');
    const drive = pre.connections[0];
    const wet = drive.connections[0];
    const clean = input.connections.find(n => n !== pre);
    const delay = clean.kind === 'delay' ? clean : null;
    const dry = delay ? delay.connections[0] : clean;
    assert.equal(dry.connections[0], output);
    assert.equal(wet.connections[0], output);
    assert.equal(drive.parameters.get('amount').value, amount);
    assert.deepEqual([input, pre, output, dry, wet].map(n => n.gain.value), [1, 1, 1, .5, .5]);
    return (delay?.delayTime.value ?? 0) * sampleRate;
  } finally {
    restore();
    graph?.dispose();
  }
}

function render(Drive, samples, dryFrames) {
  const wet = new Float32Array(samples.length);
  const drive = new Drive();
  try {
    drive.process(samples, wet, amount);
  } finally {
    drive.free();
  }
  const mixed = wet.map((x, i) => .5 * (x + (samples[i - dryFrames] ?? 0)));
  return { wet, mixed };
}

// Small-signal response of the mix, in dB relative to the test impulse.
// This excludes the common playback gain and is not a spectrum of the song.
function responseAt(hz, samples) {
  let real = 0, imag = 0;
  for (const [i, x] of samples.entries()) {
    const phase = 2 * Math.PI * i * hz / sampleRate;
    real += x * Math.cos(phase);
    imag -= x * Math.sin(phase);
  }
  return 20 * Math.log10(Math.hypot(real, imag));
}

export async function renderDrive(roots, destination) {
  const { encodeWav } = await load(roots.together, 'src/recording.js');
  const input = plucks();
  const impulse = new Float32Array(64);
  impulse[0] = .001;
  const hz = Array.from({ length: 551 }, (_, i) => i * sampleRate / 2200);
  const response = { sampleRate, mix, amount, hz, dryFrames: {} };
  const clips = {};
  for (const key of ['nick', 'fork', 'together']) {
    const { Drive } = await load(roots[key], 'src/engine/dsp/kernel.js');
    const frames = await routing(roots[key]);
    assert.equal(frames, key === 'nick' ? 0 : 11);
    response.dryFrames[key] = frames;
    const { wet, mixed } = render(Drive, impulse, frames);
    assert.equal(Math.abs(wet[11]), peak(wet));
    const ir = mixed.map(x => x / impulse[0]);
    response[key] = hz.map(f => Number(responseAt(f, ir).toFixed(3)));

    // One gain for every take. Never normalize away the level differences.
    const audio = render(Drive, input, frames).mixed.map(x => 4 * x);
    assert.ok(peak(audio) > 0 && peak(audio) < .9);
    clips[key] = encodeWav([audio], sampleRate);
  }
  assert.ok(response.together[100] - response.nick[100] > 15);
  assert.deepEqual(clips.fork, clips.together);
  assert.notDeepEqual(clips.nick, clips.together);
  for (const [key, wav] of Object.entries(clips)) {
    await writeFile(join(destination, key + '.wav'), wav);
  }
  await writeFile(join(destination, 'response.json'), JSON.stringify(response));
}
