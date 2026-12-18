import { describe, expect, it } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { Transport } from '../src/engine/transport.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();

// As in playback.html, each eighth starts 250 ms after the last.
function play(bass = '') {
  const store = new InstanceStore();
  const { errors } = new Parser(schemas, store).parse(`master
  tempo 120
  chord major
oscillator tone
  release 8
play
  mode arp
  rate 1/8
  gate 50
${bass}`);
  expect(errors).toEqual([]);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store);
  const transport = new Transport(ctx);
  engine.setTransport(transport);
  const handle = engine.noteOn(60);
  function tick(...times) {
    for (const t of times) {
      ctx.currentTime = t;
      transport._tick();
    }
  }
  const voices = () => [...engine.voices.values()];
  return { engine, transport, handle, tick, voices };
}

describe('Arpeggio release on the audio clock', () => {
  it('keeps the intermediate steps, clips the last gate and retires the rhythm bass too', () => {
    const { engine, transport, handle, tick, voices } = play('bass\n  mode root\n  rhythm 1/8');
    handle.off({ when: 0.78 });
    tick(0.2, 0.45, 0.7);
    for (const part of ['chord', 'bass']) {
      const notes = voices().filter(v => v.part === part);
      expect(notes.map(v => v.startTime)).toEqual([0, 0.25, 0.5, 0.75]);
      expect(notes.at(-1).releaseAt).toBe(0.78);
    }
    expect(transport.queue).toEqual([]);
    expect(engine.handles.size).toBe(0);
  });

  it('does not play an attack exactly on the key-up after a stall', () => {
    const { handle, tick, transport, voices } = play();
    transport.schedule(1, when => handle.off({ when }));
    tick(0.825, 0.95, 1.1);
    const late = voices().filter(v => v.startTime >= 1);
    expect(late.every(v => v.outGain.gain.lastTarget === 0)).toBe(true);
    expect(transport.queue).toEqual([]);
  });

  it('skips missed steps and resumes in phase if the key-up is later', () => {
    const { handle, tick, voices } = play();
    handle.off({ when: 1.25 });
    tick(0.825, 0.95, 1.2);
    expect(voices().map(v => v.startTime)).toEqual([0, 1]);
    expect(voices()[1].releaseAt).toBe(1.125);
  });

  it('lets immediate key-up preempt an advance release and cancel the next attack', () => {
    const { handle, tick, transport, voices } = play();
    handle.off({ when: 2 });
    tick(0.18);
    expect(voices()).toHaveLength(2);
    handle.off();
    expect(voices()[1].outGain.gain.lastTarget).toBe(0);
    expect(transport.queue).toEqual([]);
  });
});
