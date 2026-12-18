import { describe, expect, it, vi } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { PRESETS } from '../src/presets.js';
import { decodeShare, encodeShare } from '../src/share.js';
import { keyboardInstrument } from '../src/track-instruments.js';
import { fakeContext, fakeParam } from './helpers/fake-audio.js';

// Observe exactly what reaches each worklet. h1-render.test exercises the
// processor and actual WASM independently of the control graph.
vi.mock('../src/engine/h1/index.js', () => ({
  createH1: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));

schemas.initializeChordValues();
const daybreak = PRESETS.find(p => p.name === 'Daybreak').doc;
function kit(text = daybreak, maxVoices) {
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store, { maxVoices });
  engine.setTransport(new Transport(ctx));
  const update = doc => {
    const result = parser.parse(doc);
    expect(result.errors).toEqual([]);
    engine.applySnapshot();
    return result;
  };
  const score = update(text);
  const player = new TrackPlayer(engine);
  const notes = () => Array.from(engine.voices.values());
  const play = (instrument, velocity = 127) => {
    const handle = engine.noteOn(60, { instrument, velocity });
    const voice = engine.voices.get(handle.voices[0].voiceId);
    return { handle, voice, source: voice.oscillators[0].osc };
  };
  return { play, ctx, store, engine, player, notes, score, update };
}

describe('Daybreak in the editor engine', () => {
  it('shares two eight-bar tracks, with the sky entering on beat three', async () => {
    const { score, engine, player, notes, ctx } = kit(await decodeShare(await encodeShare(daybreak)));
    expect(score.loop.tracks.map(t => t.length * t.step)).toEqual([8, 8]);
    const beat = 60 / score.loopTempo;
    player.start(score.loop, score.loopTempo);
    expect(notes().map(n => n.instrument)).toEqual(['lantern']);
    ctx.currentTime = 2 * beat - 0.05;
    engine.transport._tick();
    const sky = notes().filter(n => n.instrument === 'mist');
    expect(sky).toHaveLength(3);
    expect(sky[0].startTime).toBeCloseTo(2 * beat);
    expect(sky[0].releaseAt).toBeCloseTo(8 * beat);
    player.stop();
    expect(notes()).toHaveLength(0);
  });

  it('keeps same-pitch loop and keyboard gates independent and updates both held timbres', () => {
    const { play, player, update, score, ctx, notes } = kit(daybreak.replace('note d5', 'note c4'));
    player.start(score.loop, score.loopTempo);
    const scheduled = notes()[0].oscillators[0].osc;
    const bells = play('lantern', 80);
    const mist = play('mist');
    expect(scheduled).toMatchObject({ midi: 60, model: 'kalimba', velocity: 100 / 127 });
    expect(bells.source).toMatchObject({ midi: 60, velocity: 80 / 127, values: [49, 25, 57, 7] });
    expect(bells.voice.voiceGain.gain.value).toBe(1);
    expect(mist.source.values).toEqual([49, 37, 30, 43]);
    ctx.currentTime = 0.12;
    update(daybreak.replace('= 49', '= 72'));
    for (const source of [scheduled, bells.source]) expect(source.refresh).toHaveBeenCalledWith([72, 25, 57, 7]);
    expect(mist.source.refresh).toHaveBeenCalledWith([72, 37, 30, 43]);
    bells.handle.off();
    expect(bells.source.release).toHaveBeenCalledWith(0.12, 2.5);
    expect(scheduled.release).toHaveBeenCalledTimes(1);
    expect(mist.source.release).not.toHaveBeenCalled();
    player.stop();
    expect(mist.source.stop).not.toHaveBeenCalled();
    mist.handle.off();
    bells.source.onended();
    mist.source.onended();
    expect(notes()).toHaveLength(0);
  });

  it('restores a future release when withdrawing an edit and disconnects on steal', () => {
    const { engine, play, notes } = kit(daybreak, 1);
    const { voice, source } = play('mist');
    voice.release(4);
    const undo = voice.bookEarlierRelease(2);
    expect(source.release).toHaveBeenLastCalledWith(2, 2.5);
    undo();
    expect(source.release).toHaveBeenLastCalledWith(4, 2.5);
    expect(source.stop).toHaveBeenLastCalledWith(6.55);
    play('lantern');
    expect(source.stop).toHaveBeenLastCalledWith(0.01);
    source.onended();
    expect(source.output.disconnected).toBe(true);
    expect(engine.bendSource.connections).not.toContain(source.detune);
    expect(notes().map(v => v.instrument)).toEqual(['lantern']);
  });

  it('uses the native contour unless the instrument explicitly shapes it', () => {
    const { play, update } = kit('master\n  attack 500\n  release 30\ninstrument toy\n  voice kalimba');
    const { voice, source } = play('toy');
    expect(voice.oscillators[0].tracker.valueAt(0)).toBe(1);
    voice.release(1);
    expect(source.release).toHaveBeenCalledWith(1, 2.5);
    update('instrument toy\n  attack 500\n  release 100\n  voice aurora\n  pan stage\n    position 30');
    const next = play('toy');
    expect(next.voice.oscillators[0].tracker.valueAt(.25)).toBe(.5);
    expect(next.voice._procs).toHaveLength(1);
    expect(next.voice.release(1)).toBeCloseTo(1.15);
    expect(next.source.model).toBe('aurora');
    expect(source.model).toBe('kalimba');
  });

  it('auditions a standalone voice at the caret, preserving a written global patch', () => {
    const doc = 'instrument toy\n  voice kalimba\n\ninstrument sky\n  voice aurora\n    glow 12';
    const { store, score, update } = kit(doc);
    expect(keyboardInstrument(store, null)).toBe('toy');
    for (const line of [4, 5, 6]) expect(keyboardInstrument(store, score.sourceMap.lineToNode(line))).toBe('sky');
    update(doc + '\noscillator free');
    expect(keyboardInstrument(store, null)).toBeUndefined();
  });
});
