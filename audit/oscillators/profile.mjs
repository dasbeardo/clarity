// Run against a release build retaining function names for attribution.
// Inlining makes the enclosing function's own time include its inlined callees.
import { Session } from 'node:inspector/promises';
import { engine, chord } from './patches.mjs';

const { Synth } = await engine(process.argv[2] || 'profile');
const synth = chord(Synth, { kind: 'Linden', rate: 96000, voices: 64 });
const left = new Float32Array(128), right = new Float32Array(128);
function step() {
  synth.render(left, right);
  synth.takeEnded();
}
for (let i = 0; i < 256; i++) step();
const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.setSamplingInterval', { interval: 200 });
await session.post('Profiler.start');
for (let i = 0; i < 2400; i++) step();
const { profile } = await session.post('Profiler.stop');
session.disconnect();
synth.free();
const counts = {};
for (const { callFrame, hitCount } of profile.nodes) {
  const name = callFrame.functionName;
  if (hitCount) counts[name] = (counts[name] || 0) + hitCount;
}
console.log(JSON.stringify({ samples: profile.samples.length, counts }, null, 2));
