// /test/playback.html?rehearsal adds a continuous twenty-minute audio check.
// Mono at 16 kHz keeps the offline buffer under 80 MB. No real-time output.
import { parser } from '../src/dsl/parser.js';
import { instanceStore } from '../src/dsl/instance-store.js';
import { AudioEngine } from '../src/engine/engine.js';
import { Transport } from '../src/engine/transport.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { PRESETS } from '../src/presets.js';

const rate = 16000;
const duration = 1200;

// First Light at 100 BPM. Each row gives the width and number of passes.
// The expected score is independent of the player's repeat arithmetic.
function itinerary() {
  const bars = [];
  let score = 0;
  for (const [label, width, passes] of [
    ['intro', 4, 2], ['verse', 8, 12], ['chorus', 8, 12], ['verse', 8, 12],
    ['bridge', 8, 12], ['chorus', 8, 13], ['coda', 4, 1],
  ]) {
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < width; i++) {
        const toggle = !i && passes > 1 && (pass === 0 || pass === passes - 1);
        bars.push({ label, score: score + i, toggle });
      }
    }
    score += width;
  }
  return bars;
}

function inspect(samples) {
  // Check 10 ms windows through the whole take, allowing for the attack.
  const size = rate / 100;
  let peak = 0, gap = 0, longest = 0, tail = 0;
  for (let i = 0; i < samples.length; i += size) {
    let energy = 0;
    for (let j = i; j < i + size; j++) {
      const sample = samples[j];
      energy += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    if (!Number.isFinite(energy)) throw new Error('Invalid samples at ' + i / rate);
    const rms = Math.sqrt(energy / size);
    if (i > .1 * rate && i < duration * rate) {
      gap = rms < .0001 ? gap + 10 : 0;
      longest = Math.max(longest, gap);
    }
    if (i >= samples.length - rate / 2) tail = Math.max(tail, rms);
  }
  if (longest >= 100 || tail > .00001) throw new Error(`Gap ${longest} ms, final RMS ${tail}`);
  return `peak ${peak.toFixed(3)}, longest quiet spell ${longest} ms, final RMS ${tail.toFixed(6)}`;
}

export async function rehearse(log, offline) {
  const doc = PRESETS.find(p => p.name === 'First Light · Full Song').doc;
  const { loop, errors } = parser.parse(doc);
  if (errors.length) throw new Error(JSON.stringify(errors));
  const bars = itinerary();
  const ctx = await offline(duration + 4, rate);
  const engine = new AudioEngine(ctx, instanceStore);
  const transport = new Transport(ctx);
  engine.setTransport(transport);
  engine.applySnapshot();
  const player = new TrackPlayer(engine);
  player.start(loop, 100);
  let voices = 0, queued = 0;
  log('Rendering First Light · 500 bars at 100 BPM');

  // Ten 128-frame blocks per tick, within the standard 100 ms lookahead.
  // Keep just one pending checkpoint, scheduling it before each resume.
  const at = tick => ctx.suspend(tick * 1280 / rate);
  let next = at(1);
  const rendered = ctx.startRendering();
  try {
    for (let tick = 1; tick <= bars.length * 30 + 1; tick++) {
      await next;
      transport._tick();
      const bar = Math.floor(tick / 30);
      if (tick % 30 === 2) {
        const { label, score, toggle } = bars[bar];
        const pos = player.songPosition();
        if (pos?.section.label !== label || Math.floor(pos.beat / 4) !== score) {
          throw new Error(`Expected ${label}, score bar ${score + 1} at bar ${bar + 1}`);
        }
        if (toggle) player.toggleSectionHold();
        if (bar && bar % 100 === 0) log(`Rendered ${bar} bars`);
      }
      // Every eight bars compare the keyboard part, then rest it for one beat.
      switch (tick % 240) {
        case 32: player.previewInstrument('keys', engine.instrumentFor('glass')); break;
        case 36: player.compareInstrument(true); break;
        case 41: player.compareInstrument(false); break;
        case 48: player.cancelInstrument(); break;
        case 92: player.toggleMuteOnBeat('keys'); break;
        case 100:
          if (!player.isMuted('keys')) throw new Error('Missed mute at bar ' + (bar + 1));
          player.toggleMuteOnBeat('keys');
          break;
        case 108:
          if (player.isMuted('keys')) throw new Error('Missed unmute at bar ' + (bar + 1));
          break;
      }
      voices = Math.max(voices, engine.voices.size);
      queued = Math.max(queued, transport.queue.length);
      if (bar === bars.length && tick % 30 === 1) break;
      next = at(tick + 1);
      await ctx.resume();
    }
    if (player.running || transport.queue.length) throw new Error('Clock still running after the coda');
  } finally {
    await ctx.resume();
  }
  const samples = (await rendered).getChannelData(0);
  if (voices >= engine.maxVoices || queued > 8) throw new Error(`Peaks of ${voices} voices and ${queued} callbacks`);
  const summary = inspect(samples);
  log(`PASS  First Light · 20 min · up to ${voices} voices / ${queued} callbacks · ${summary}`);
}
