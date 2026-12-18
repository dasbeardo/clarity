import { describe, expect, it } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();

const score = `oscillator main
instrument horn
  oscillator brass
loop signal
  track long
    note g4 for 16
  track pulse
    note c3
    note d3
    note e3
    note f3`;

function rig(text = score) {
  const clock = fakeContext();
  const engine = new AudioEngine(clock, new InstanceStore());
  const transport = new Transport(clock);
  engine.setTransport(transport);
  const player = new TrackPlayer(engine);
  const voices = () => [...engine.voices.values()];
  function parse(doc) {
    const { loop, errors } = new Parser(schemas, engine.store).parse(doc);
    expect(errors).toEqual([]);
    return loop;
  }
  function tick(time) {
    clock.currentTime = time;
    for (const v of voices()) if (v.endTime <= time) v.oscillators[0].osc.onended();
    transport._tick();
  }
  return { clock, engine, transport, player, tick, voices, parse, loop: parse(text) };
}

const bus = voice => voice.outGain.connections[0].gain;

describe('Mute on the next beat', () => {
  it('books the fade and the remaining gate against the audio clock before a stalled tick', () => {
    const { player, loop, engine, clock, voices, tick } = rig();
    clock.currentTime = 7;
    player.start(loop, 120);
    engine.noteOn(64);
    const [held, pulse, live] = voices();
    tick(7.1);
    player.toggleMuteOnBeat('long');
    expect(player.isMuted('long')).toBe(false);
    expect(player.mutePending('long')).toBe(true);
    expect(bus(held).events).toEqual([['set', 1, 7.5], ['ramp', 0, 7.508]]);
    expect(bus(pulse).events).toEqual([]);
    expect(bus(live).events).toEqual([]);
    tick(7.72);
    expect(player.isMuted('long')).toBe(true);
    expect(player.mutePending('long')).toBe(false);
    expect(voices()).not.toContain(held);
    player.toggleMuteOnBeat('long');
    expect(player.isMuted('long')).toBe(true);
    const rejoin = voices().find(v => v.noteName === 'g4');
    expect(rejoin).toMatchObject({ startTime: 8, releaseAt: 11 });
    tick(8.2);
    expect(player.isMuted('long')).toBe(false);
    expect(voices().filter(v => v.noteName === 'g4')).toEqual([rejoin]);
    expect(voices()).toContain(live);
  });

  it('reverses a tap inside lookahead, preserves the held voice and rebooks the exact attack once', () => {
    const { player, loop, tick, voices, transport } = rig();
    player.start(loop, 120);
    tick(0.499);
    const [held] = voices();
    const booked = voices().find(v => v.startTime === 0.5);
    for (let i = 0; i < 8; i++) {
      player.toggleMuteOnBeat('long');
      player.toggleMuteOnBeat('pulse');
    }
    expect(booked.outGain.gain.lastTarget).toBe(0);
    expect(bus(held).events.at(-1)).toEqual(['cancel', 0.5]);
    expect(player.mutePending('long')).toBe(false);
    tick(0.5);
    expect(voices()).toContain(held);
    expect(voices().filter(v => v.startTime === 0.5)).toHaveLength(1);
    expect(transport.queue).toHaveLength(2);
  });

  it('withdraws a booked unmute and gives immediate commands precedence', () => {
    const { player, loop, tick, voices } = rig();
    player.toggleMuteOnBeat('long');
    player.start(loop, 120);
    player.toggleMuteOnBeat('long');
    tick(0.499);
    player.toggleMuteOnBeat('long');
    tick(0.6);
    expect(player.isMuted('long')).toBe(true);
    expect(voices().some(v => v.noteName === 'g4')).toBe(false);
    player.toggleMuteOnBeat('long');
    player.setMuted('long', false);
    player.toggleMuteOnBeat('pulse');
    player.clearMutes();
    tick(1.1);
    expect(voices().filter(v => v.noteName === 'g4')).toMatchObject([{ startTime: 0.6 }]);
    expect(player.isMuted('pulse')).toBe(false);
    expect(player.mutePending('pulse')).toBe(false);
  });

  it('keeps both takes on the same gate when comparing and committing a new sound', () => {
    const { player, loop, parse, tick, voices, engine } = rig();
    player.start(loop, 120);
    player.toggleMuteOnBeat('long');
    tick(0.3);
    player.previewInstrument('long', engine.instrumentFor('horn'));
    player.compareInstrument(true);
    tick(0.6);
    expect(voices().some(v => v.noteName === 'g4')).toBe(false);
    player.toggleMuteOnBeat('long');
    player.compareInstrument(false);
    player.keepInstrument();
    player.queue(parse(score.replace('track long', 'track long\n    instrument horn')), 120);
    tick(1);
    expect(voices().filter(v => v.noteName === 'g4')).toMatchObject([
      { startTime: 1, releaseAt: 4, instrument: 'horn', audible: true },
    ]);
  });

  it('replaces an armed return when its notes change, then follows the new tempo grid', () => {
    const { player, loop, tick, voices, parse } = rig();
    player.setMuted('pulse', true);
    player.start(loop, 120);
    tick(1.6);
    player.toggleMuteOnBeat('pulse');
    player.queue(parse(score.replace('note c3', 'note a3')), 100);
    tick(2);
    expect(voices().filter(v => v.startTime === 2 && v.noteName !== 'g4')).toMatchObject([{ noteName: 'a3' }]);
    player.toggleMuteOnBeat('pulse');
    tick(2.55);
    expect(player.mutePending('pulse')).toBe(true);
    expect(voices().some(v => v.startTime === 2.6)).toBe(false);
    tick(2.6);
    expect(player.isMuted('pulse')).toBe(true);
  });

  it('respects song gaps and discards pending actions on stop and at the final beat', () => {
    const { player, loop, tick, voices, transport } = rig(score + '\nsong\n  2 beats pulse\n  1 beat long');
    player.setMuted('long', true);
    player.start(loop, 120);
    player.toggleMuteOnBeat('long');
    tick(0.55);
    expect(player.isMuted('long')).toBe(false);
    expect(voices().some(v => v.noteName === 'g4')).toBe(false);
    tick(0.95);
    expect(voices().at(-1)).toMatchObject({ noteName: 'g4', startTime: 1, releaseAt: 1.5 });
    tick(1.1);
    player.toggleMuteOnBeat('long');
    expect(player.mutePending('long')).toBe(false);
    tick(1.5);
    expect(player.running).toBe(false);
    player.start(loop, 120);
    player.toggleMuteOnBeat('pulse');
    player.stop();
    expect(transport.queue).toEqual([]);
    expect(player.isMuted('pulse')).toBe(false);
    expect(player.mutePending('pulse')).toBe(false);
  });
});
