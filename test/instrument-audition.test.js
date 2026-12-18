import { describe, expect, it } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { PRESETS } from '../src/presets.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();

const score = `oscillator air
instrument bell
  oscillator chime
loop light
  track lead
    instrument bell
    note g4 for 16
  track low
    instrument bell
    note c2 for 16`;
const sound = 'instrument horn\n  oscillator brass\n    wave sawtooth';
const assign = text => text.replace('    instrument bell', '    instrument horn') + '\n' + sound;

// Exercise the real parser and scheduler against a manually advanced clock.
function kit(text = score, maxVoices) {
  const clock = fakeContext();
  const engine = new AudioEngine(clock, new InstanceStore(), { maxVoices });
  const transport = new Transport(clock);
  engine.setTransport(transport);
  const player = new TrackPlayer(engine);
  function parse(doc, store = engine.store) {
    const { loop, errors } = new Parser(schemas, store).parse(doc);
    expect(errors).toEqual([]);
    return loop;
  }
  const voices = () => [...engine.voices.values()];
  function tick(time) {
    clock.currentTime = time;
    for (const voice of voices()) if (voice.endTime <= time) voice.oscillators[0].osc.onended();
    transport._tick();
  }
  const store = new InstanceStore();
  parse(text + '\n' + sound, store);
  const patch = { store, scopeKey: 'instrument_horn', name: 'horn' };
  return { player, engine, transport, tick, voices, parse, patch, loop: parse(text) };
}

describe('Live instrument audition', () => {
  it('compares without restarting First Light’s 16-bar G or disturbing the keys', () => {
    const song = PRESETS.find(p => p.name === 'First Light').doc;
    const { engine, player, voices, loop, patch, tick } = kit(song);
    player.start(loop, 100);
    const original = voices().find(v => v.instrument === 'haze');
    const band = voices().filter(v => v !== original);
    tick(0.25);
    player.previewInstrument('horizon', patch);
    const trial = voices().at(-1);
    expect(trial).toMatchObject({ instrument: 'horn', startTime: 0.25, releaseAt: 38.4, audible: true });
    expect(engine.activeVoiceInfo()).toHaveLength(band.length + 1);
    expect(original.outGain.gain.lastTarget).toBe(0);
    expect(trial.outGain.gain.lastTarget).toBe(1);
    tick(0.254);
    player.compareInstrument(true);
    expect(original.outGain.gain.lastTarget).toBe(1);
    expect(trial.outGain.gain.lastTarget).toBe(0);
    expect(trial._outTracker.valueAt(0.254)).toBeCloseTo(0.5);
    tick(0.5);
    player.compareInstrument(false);
    expect(trial.outGain.gain.lastTarget).toBe(1);
    player.cancelInstrument();
    expect(voices()).toEqual([...band, original]);
    expect(original).toMatchObject({ startTime: 0, releaseAt: 38.4, audible: true });
  });

  it('leaves every other First Light attack and release intact for an entire performance', () => {
    const song = PRESETS.find(p => p.name === 'First Light · Full Song').doc;
    const changed = song.replace('    instrument haze', '    instrument horn') + '\n' + sound;
    function accompaniment(browse) {
      const { player, engine, loop, tick, voices, patch, parse } = kit(song);
      const heard = new Set();
      let horn = false;
      player.start(loop, 100);
      const end = loop.song.beats * 60 / 100;
      // 25 ms transport ticks. Try every two beats, alternate Keep and Cancel.
      for (let i = 1; i <= end * 40; i++) {
        tick(i / 40);
        if (browse && i > 48 && i < end * 40) {
          if (i % 48 === 0) player.previewInstrument('horizon', horn ? engine.instrumentFor('haze') : patch);
          if (i % 48 === 12) player.compareInstrument(true);
          if (i % 48 === 16) player.compareInstrument(false);
          if (i % 96 === 24) {
            horn = !horn;
            player.keepInstrument();
            player.queue(parse(horn ? changed : song), 100);
            expect(player.pending).toBe(false);
          }
          if (i % 96 === 72) player.cancelInstrument();
        }
        for (const v of voices()) if (v.instrument !== 'haze' && v.instrument !== 'horn') heard.add(v);
      }
      expect(player.running).toBe(false);
      expect(engine.transport.queue).toEqual([]);
      return Array.from(heard, v => [v.startTime, v.releaseAt, v.instrument, v.noteName]);
    }
    const baseline = accompaniment(false);
    expect(baseline.length).toBeGreaterThan(0);
    expect(accompaniment(true)).toEqual(baseline);
  });

  it('keeps a sounding candidate across the assignment and leaves shared patches and keys alone', () => {
    const { player, engine, loop, voices, patch, parse, tick } = kit();
    player.start(loop, 120);
    const [, low] = voices();
    engine.noteOn(67, { instrument: 'bell' });
    const keyboard = voices().at(-1);
    tick(0.5);
    player.previewInstrument('lead', patch);
    const trial = voices().at(-1);
    expect(engine.store.getTriggersByType('instrument')).toEqual(['instrument_bell']);
    player.compareInstrument(true);
    player.keepInstrument();
    const next = parse(assign(score));
    engine.applySnapshot();
    player.queue(next, 120);
    expect(player.pending).toBe(false);
    expect(voices()).toEqual([low, keyboard, trial]);
    expect(voices().every(v => v.audible)).toBe(true);
    expect(player.position('lead').loop).toBe(next.tracks[0]);
    tick(3.95);
    const nextAttack = voices().filter(v => v.startTime === 4);
    expect(nextAttack.map(v => [v.noteName, v.instrument]).sort()).toEqual([['c2', 'bell'], ['g4', 'horn']]);
  });

  it('carries a pending tempo gate through Keep, including its undo in lookahead', () => {
    const { player, loop, voices, tick, patch, parse } = kit();
    player.start(loop, 120);
    player.queue(loop, 100);
    tick(1.95);
    player.previewInstrument('lead', patch);
    const trial = voices().find(v => v.instrument === 'horn');
    expect(trial.releaseAt).toBe(2);
    player.keepInstrument();
    const next = parse(assign(score));
    player.queue(next, 100);
    expect(player.tempoPending).toBe(true);
    expect(voices().filter(v => v.startTime === 2)).toHaveLength(2);
    player.queue(next, 120);
    expect(voices().filter(v => v.startTime === 2)).toHaveLength(0);
    expect(trial.releaseAt).toBe(4);
    expect(player.pending).toBe(false);
  });

  it('waits for the right phrase, respects mute and exits with the song', () => {
    const text = score.replace('    note g4 for 16',
      '    phrase day\n      note g4 for 16\n    phrase night\n      note d4 for 16') +
      '\nsong\n  1 beat low\n  1 beat lead.night low\n  1 beat low\n  1 beat lead.day';
    const { player, loop, tick, voices, patch, parse, transport } = kit(text);
    player.start(loop, 120);
    player.setMuted('lead', true);
    player.previewInstrument('lead', patch);
    tick(0.45);
    player.setMuted('lead', false);
    const trial = () => voices().filter(v => v.instrument === 'horn');
    expect(trial()).toMatchObject([{ startTime: 0.5, noteName: 'd4', releaseAt: 1 }]);
    tick(0.7);
    player.setMuted('lead', true);
    expect(trial()).toEqual([]);
    tick(1.2);
    player.setMuted('lead', false);
    expect(trial()).toEqual([]);
    tick(1.45);
    expect(trial()).toMatchObject([{ startTime: 1.5, noteName: 'g4', releaseAt: 2 }]);
    const [booked] = trial();
    player.keepInstrument();
    player.queue(parse(assign(text)), 120);
    expect(player.pending).toBe(false);
    expect(trial()).toEqual([booked]);
    tick(2);
    expect(player.running).toBe(false);
    expect(transport.queue).toEqual([]);
  });

  it('limits browsing to one extra part, even when jumping tracks or returning to global', () => {
    const { player, engine, loop, tick, voices, patch, transport } = kit();
    player.start(loop, 120);
    const original = voices();
    for (let i = 1; i <= 12; i++) {
      tick(i / 20);
      player.previewInstrument(i % 3 ? 'lead' : 'low', i % 2 ? patch : null);
      expect(voices()).toHaveLength(3);
      expect(transport.queue).toHaveLength(3);
      expect(engine.activeVoiceInfo()).toHaveLength(2);
    }
    expect(voices().at(-1).instrument).toBeNull();
    player.queue(null);
    expect(voices()).toEqual(original);
    expect(original.every(v => v.audible)).toBe(true);
    player.previewInstrument('lead', patch);
    player.stop();
    expect(voices()).toEqual([]);
    expect(transport.queue).toEqual([]);
  });

  it('gives live keys priority over the silent comparison at the voice limit', () => {
    const { player, engine, loop, voices, patch, tick } = kit(score, 3);
    player.start(loop, 120);
    const [, low] = voices();
    tick(0.4);
    player.previewInstrument('lead', patch);
    const trial = voices().at(-1);
    engine.noteOn(74);
    const keyboard = voices().at(-1);
    expect(voices()).toEqual([low, trial, keyboard]);
    player.cancelInstrument();
    expect(voices()).toContain(keyboard);
    expect(voices()).toContain(low);
    expect(voices().at(-1)).toMatchObject({ audible: true, noteName: 'g4', instrument: 'bell', releaseAt: 4 });
  });

  it('plays an external patch through the keyboard and stopped taps without editing the score', () => {
    const { player, engine, loop, voices, patch } = kit();
    const [track] = loop.tracks;
    const tap = choice => player.audition(track, track.events[0], 120, choice);
    engine.noteOn(65, { instrument: patch });
    const [held] = voices();
    tap(patch);
    expect(voices().map(v => v.oscillators[0].osc.type)).toEqual(['sawtooth', 'sawtooth']);
    tap(null);
    expect(voices().at(-1).instrument).toBeNull();
    tap(undefined);
    expect(voices().at(-1).instrument).toBe('bell');
    player.cancelInstrument();
    expect(voices()).toEqual([held]);
    expect(held.releaseAt).toBe(Infinity);
  });
});
