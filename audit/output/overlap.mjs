// Run this standalone probe from the project root with node audit/output/overlap.mjs.
// Fake audio clock and message ports, real parser, host and Wasm, no speaker output.
import assert from 'node:assert/strict';
import * as S from '../../src/dsl/schemas.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { Parser } from '../../src/dsl/parser.js';
import { AudioEngine } from '../../src/engine/engine.js';
import { LoopPlayer } from '../../src/engine/loop-player.js';
import { Transport } from '../../src/engine/transport.js';
import { fakeContext, installFakeWorklet } from '../../test/helpers/fake-audio.js';
import { _setChosen, _markLoaded } from '../../src/engine/dsp/next.js';
import { addDecoded } from '../../src/engine/samples.js';
const out = console.log;
console.log = () => {};
S.initializeChordValues();
globalThis.sampleRate = 48000;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = {};
  }
};
let Processor;
globalThis.registerProcessor = (n, k) => {
  if (n === 'hotmix-synth') Processor = k;
};
await import('../../src/engine/dsp/worklet.js');
const uninstall = installFakeWorklet();
_setChosen('synth');
addDecoded(
  '3f9a2c1e',
  'bell.wav',
  Float32Array.from({ length: 48000 }, (_, i) => Math.sin((i * 2 * Math.PI * 300) / 48000)),
);
for (const [kind, instrument] of [
  ['sample', 'sample bell\n  file bell.wav #3f9a2c1e\n  repeat on'],
  ['pulse', 'oscillator tone\n  wave pulse\n  duty 20'],
]) {
  globalThis.currentFrame = 0;
  const store = new InstanceStore(),
    parser = new Parser(S, store),
    ctx = fakeContext();
  _markLoaded(ctx);
  const doc =
    instrument +
    '\n  unison 2\n  spread 10\n    modulation velocity\n    modulation key\n  volume 45\n  release 10\nmaster\n  balance on\nloop test\n  quantize 50\n  note c3 for 4 velocity 100\n  note c4 chord major7 at 2 late 0.4 for 1.5 velocity 64';
  const res = parser.parse(doc);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.warnings, []);
  const e = new AudioEngine(ctx, store),
    tr = new Transport(ctx);
  e.setTransport(tr);
  e.applySnapshot();
  const lp = new LoopPlayer(e);
  const oldRandom = Math.random;
  let p;
  try {
    Math.random = () => 37 / 2 ** 52;
    p = new Processor();
  } finally {
    Math.random = oldRandom;
  }
  const sent = [],
    done = [];
  lp.start(res.loop, 120);
  const h = e._synthHost;
  h.node.port.postMessage = (data) => {
    sent.push(...data);
    p.port.onmessage({ data });
  };
  p.port.postMessage = (data) => {
    done.push(...data.ended);
    h._receive(data);
  };
  let peak = 0;
  for (let i = 0; i < 385; i++) {
    ctx.currentTime = globalThis.currentFrame / sampleRate;
    if (i === 280) lp.stop();
    tr._tick();
    h.flush();
    const pair = [new Float32Array(128), new Float32Array(128)];
    p.process([], [pair]);
    for (const ch of pair) for (const x of ch) peak = Math.max(peak, Math.abs(x));
    globalThis.currentFrame += 128;
  }
  const notes = sent.filter((x) => x[0] === 'on');
  assert.equal(notes.length, 5);
  assert.equal(notes[0][4], 100 / 127);
  for (const n of notes.slice(1)) {
    assert.equal(n[4], 64 / 127 / 2);
    assert.equal(n[7], 14400);
  }
  assert.equal(new Set(notes.map((n) => n[2])).size, 5);
  assert.equal(sent.filter((x) => x[0] === 'sample').length, kind === 'sample' ? 1 : 0);
  assert(peak > 0 && Number.isFinite(peak));
  assert.equal(h.notes.size, 0);
  assert.equal(done.length, 5);
  assert.equal(new Set(done).size, 5);
  out({ kind, peak, complete: done.length, slots: h.slots.size, started: notes.map((n) => [n[4], n[7]]) });
  h.dispose();
}
uninstall();
