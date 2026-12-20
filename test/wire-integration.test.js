import { describe, expect, it, vi } from 'vitest';
import { PRESETS } from '../src/presets.js';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { fakeContext, fakeParam } from './helpers/fake-audio.js';
import { keyVelocity } from '../src/ui/held-keys.js';
import { encodeShare, decodeShare } from '../src/share.js';

vi.mock('../src/engine/wire/index.js', () => ({
  createWire: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));

schemas.initializeChordValues();
const preset = name => PRESETS.find(p => p.name === name).doc;
function play(text) {
  const ctx = fakeContext();
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const engine = new AudioEngine(ctx, store);
  const update = doc => {
    const result = parser.parse(doc);
    expect(result.errors).toEqual([]);
    engine.applySnapshot();
    return result;
  };
  const score = update(text);
  function key(instrument = 'wire', velocity = 88) {
    const handle = engine.noteOn(60, { instrument, velocity });
    return engine.voices.get(handle.voices[0].voiceId);
  }
  return { ctx, engine, update, score, key };
}

describe('Wire in a score', () => {
  it('round trips all three parts with independent controls and a common downbeat', async () => {
    const { score, key } = play(await decodeShare(await encodeShare(preset('First Light · Wire'))));
    expect(score.loopTempo).toBe(100);
    expect(score.loop.tracks.map(t => t.step * t.length)).toEqual([4,4,4]);
    expect(score.loop.tracks.map(t => key(t.instrument).oscillators[0].osc.values)).toEqual([
      [41,68,8,86], [54,38,29,55], [57,59,50,2],
    ]);
  });

  it('updates a held string from linked controls without replacing its source', () => {
    const text = 'variable hand = 12 [0, 100]\ninstrument wire\n  voice wire\n    damp hand\n    pair hand * 2';
    const { key, update } = play(text);
    const voice = key();
    const source = voice.oscillators[0].osc;
    expect(source.values).toEqual([41,68,12,24]);
    expect(source.velocity).toBeCloseTo(88/127);
    expect(voice.voiceGain.gain.value).toBe(1);
    update(text.replace('12', '65'));
    expect(source.refresh).toHaveBeenLastCalledWith([41,68,65,100]);
    expect(voice.oscillators[0].osc).toBe(source);
    expect(source.stop).not.toHaveBeenCalled();
  });

  it('reserves fade slots, leaves the oscillator alone and retires every string on panic', () => {
    const { engine, key } = play(preset('Wire') + '\noscillator sine\n  wave sine\n');
    const plain = key(null);
    const chord = Array.from({ length: 24 }, () => key());
    chord[3].release(0);
    const next = key();
    expect(engine.voices.has(chord[3].id)).toBe(false);
    expect(engine.voices.has(plain.id)).toBe(true);
    expect(engine.voices.size).toBe(25);
    expect(chord[0].released).toBe(false);
    engine.panic();
    expect(engine.voices.size).toBe(0);
    expect(next.oscillators[0].osc.stop).toHaveBeenCalledOnce();
  });

  it('leaves usable velocity at the top and reaches maximum before the bottom edge', () => {
    expect([-1,0,.49,.94,1,1.5].map(keyVelocity)).toEqual([51,51,89,127,127,127]);
  });
});
