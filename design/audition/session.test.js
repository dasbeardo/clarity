import { afterEach, describe, expect, it, vi } from 'vitest';
import { names, Session } from './session.js';
import { Player } from './player.js';
import { fakeContext, fakeParam } from '../../test/helpers/fake-audio.js';

vi.mock('../../src/engine/h1/index.js', () => ({
  prepareH1: async () => {},
  createH1: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));

describe('audition study', () => {
  it('restores a trial on cancel or changing tracks without modifying the document', () => {
    const s = new Session();
    const before = s.text;
    s.try('felt');
    expect(s.parts).toEqual(['felt', 'mist']);
    s.comparing = true;
    expect(s.parts).toEqual(['lantern', 'mist']);
    expect(s.keys).toBe('felt');
    s.cancel();
    expect(s.keys).toBe('lantern');
    s.try('glass');
    s.select(0, 1);
    expect(s.parts).toEqual(['lantern', 'mist']);
    expect(s.text).toBe(before);
    expect(s.history).toHaveLength(0);
  });

  it('lets the keys play a different instrument until it joins the loop', () => {
    const s = new Session();
    s.select(1, 0);
    s.try('tines');
    expect(s.keys).toBe('tines');
    expect(s.parts[0]).toBe('lantern');
    s.inLoop = true;
    expect(s.parts[0]).toBe('tines');
    s.try('lantern');
    s.try('glass');
    expect(s.parts[0]).toBe('glass');
    s.select(2, 1);
    expect(s.parts[0]).toBe('lantern');
    expect(s.inLoop).toBe(false);
  });

  it('remembers the last pad after release until Keep', () => {
    const s = new Session();
    s.select(2, 1);
    s.try('lantern');
    s.comparing = true;
    expect(s.parts[1]).toBe('lantern');
    s.comparing = false;
    expect(s.parts[1]).toBe('mist');
    s.keep();
    expect(s.parts).toEqual(['lantern', 'lantern']);
  });

  it('keeps a new definition once and undoes each assignment with its definition', () => {
    const s = new Session();
    const original = s.text;
    s.try('glass');
    s.keep();
    const first = s.text;
    s.select(0, 1);
    s.try('glass');
    s.keep();
    expect(s.parts).toEqual(['glass', 'glass']);
    expect(s.text.match(/^instrument glass$/gm)).toHaveLength(1);
    s.try('felt');
    s.keep();
    expect(s.parts).toEqual(['glass', 'felt']);
    s.undo();
    s.undo();
    expect(s.text).toBe(first);
    s.undo();
    expect(s.text).toBe(original);
  });

  it('round-trips all 25 melody and chord combinations', () => {
    for (const lead of names) {
      for (const harmony of names) {
        const s = new Session();
        const start = s.text;
        s.try(lead);
        s.keep();
        s.select(0, 1);
        s.try(harmony);
        s.keep();
        expect(s.parts).toEqual([lead, harmony]);
        while (s.history.length) s.undo();
        expect(s.text).toBe(start);
      }
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('compares a held chord without changing its gates or restarting the melody', async () => {
    vi.useFakeTimers();
    const ctx = fakeContext();
    vi.stubGlobal('AudioContext', function () { return ctx; });
    const s = new Session();
    const audio = new Player();
    await audio.startAudio();
    s.select(0, 1);
    audio.start(s);
    const advance = time => {
      while (ctx.currentTime < time) {
        ctx.currentTime = Math.min(time, ctx.currentTime + .025);
        audio.engine.transport._tick();
      }
    };
    advance(1.7);
    const notes = () => [...audio.engine.voices.values()].filter(v => v.instrument === 'mist');
    const chord = notes();
    expect(chord).toHaveLength(3);
    const lead = audio.players[0].get('lantern');
    s.try('glass');
    audio.update(s);
    const trial = audio.players[1].get('glass');
    const original = audio.players[1].get('mist');
    expect(trial.fader.gain.lastTarget).toBe(1);
    expect(trial.on).toBe(true);
    expect(original.on).toBe(false);
    const joined = [...audio.engine.voices.values()].filter(v => v.instrument === 'glass');
    expect(joined).toHaveLength(3);
    for (const v of [...chord, ...joined]) expect(v.releaseAt).toBeCloseTo(8 * 60 / 92);
    advance(2);
    s.comparing = true;
    audio.update(s);
    expect(original.on).toBe(true);
    expect(trial.fader.gain.lastTarget).toBe(0);
    expect(trial.on).toBe(false);
    expect(notes().map(v => v.id)).toEqual(chord.map(v => v.id));
    advance(2.4);
    s.comparing = false;
    audio.update(s);
    s.keep();
    audio.update(s);
    expect(audio.players[0].get('lantern')).toBe(lead);
    expect(audio.players[1].get('glass')).toBe(trial);
    expect(audio.players[1].size).toBe(1);
    expect(audio.position).toBeCloseTo(2.4 / audio.period);
    audio.stop();
    expect(audio.engine.voices.size).toBe(0);
  });
});
