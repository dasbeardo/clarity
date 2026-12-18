import { describe, expect, it } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();

const tracks = `oscillator main
instrument horn
  oscillator brass
loop day
  track sky
    note g4 for 128
  track pulse
    note c3
    note d3
    note e3
  track keys
    phrase verse
      note b4
      note b5
      note b6
    phrase chorus
      note f3 for 12
song`;

const score = tracks + `
  1 beat sky pulse keys.verse
  1 beat verse: sky pulse keys
  1 beat verse: sky keys
  1 beat chorus: sky pulse keys
  1 beat verse: sky pulse keys`;

function play(doc = score, { tempo = 120, origin = 0, lookahead = 0.1 } = {}) {
  const clock = fakeContext();
  clock.currentTime = origin;
  const engine = new AudioEngine(clock, new InstanceStore());
  const transport = new Transport(clock, { lookahead });
  engine.setTransport(transport);
  const player = new TrackPlayer(engine);
  function parse(text) {
    const { loop, errors } = new Parser(schemas, engine.store).parse(text);
    expect(errors).toEqual([]);
    return loop;
  }
  const loop = parse(doc);
  player.start(loop, tempo);
  const tick = t => {
    clock.currentTime = origin + t;
    transport._tick();
  };
  // Keep finished voices for inspection, except those actively withdrawn.
  const voices = () => [...engine.voices.values()];
  return { player, engine, transport, tick, voices, parse, loop };
}

describe('Hold the current section', () => {
  it.each([0.1, 2])('repeats adjacent verse rows, preserves phase and releases into the chorus (%ss lookahead)', lookahead => {
    const { player, tick, voices, transport, loop } = play(score, { lookahead });
    const before = JSON.stringify(loop);
    for (let i = 1; i <= 180; i++) {
      tick(i / 40);
      if (i === 58 || i === 139) player.toggleSectionHold();
      if (i === 60 || i === 100) {
        expect(player.songPosition()).toMatchObject({
          beat: 1, elapsed: i / 20, hold: { start: 1, beats: 2 }, section: { label: 'verse' },
        });
        expect(player.position('pulse').event.pitch).toBe('e3');
        expect(player.position('keys').event.pitch).toBe('b6');
      }
      if (i === 140) expect(player.songPosition()).toMatchObject({
        beat: 3, elapsed: 7, hold: null, section: { label: 'chorus' },
      });
    }
    expect(voices().filter(v => v.noteName === 'f3').map(v => v.startTime)).toEqual([3.5]);
    expect(voices().filter(v => v.noteName === 'g4').map(v => [v.startTime, v.releaseAt])).toEqual([
      [0, 1.5], [1.5, 2.5], [2.5, 4.5],
    ]);
    expect(player.running).toBe(false);
    expect(transport.queue).toHaveLength(0);
    expect(JSON.stringify(loop)).toBe(before);
  });

  it('undoes a last-moment jump without reattacking a held note', () => {
    const { player, voices, tick } = play();
    const [held] = voices();
    tick(1.45);
    player.toggleSectionHold();
    expect(held.releaseAt).toBe(1.5);
    expect(held.oscillators[0].osc.stops.at(-1)).toBe(held.endTime);
    tick(1.499);
    player.toggleSectionHold();
    expect(held.releaseAt).toBe(2.5);
    expect(held.oscillators[0].osc.stops.at(-1)).toBe(held.endTime);
    expect(voices().filter(v => v.noteName === 'g4')).toEqual([held]);
    expect(voices().filter(v => v.startTime === 1.5).map(v => v.noteName).sort()).toEqual(['c3', 'f3']);
  });

  it('holds a single unlabeled row, even with every part muted across a long stall', () => {
    const { player, tick, voices, transport } = play(tracks + '\n  1 beat sky\n  1 beat keys.chorus');
    player.toggleSectionHold();
    for (const name of ['sky', 'pulse', 'keys']) player.setMuted(name, true);
    tick(50.2);
    expect(player.songPosition().hold).toEqual({ start: 0, beats: 1 });
    expect(player.songPosition().beat).toBeCloseTo(0.4);
    expect(transport.queue).toHaveLength(0);
    player.toggleMuteOnBeat('sky');
    player.setMuted('keys', false);
    tick(50.55);
    expect(voices()).toMatchObject([{ startTime: 50.5, releaseAt: 51, noteName: 'g4' }]);
    player.toggleSectionHold();
    tick(50.95);
    expect(voices().at(-1)).toMatchObject({ startTime: 51, releaseAt: 51.5, noteName: 'f3' });
    tick(51.5);
    expect(player.running).toBe(false);
  });

  it('rejoins the current pass after missed windows and counts repeated holds from the original clock', () => {
    const beat = 60 / 137;
    const { player, voices, tick } = play(score, { tempo: 137, origin: 17 });
    tick(1.2 * beat);
    player.toggleSectionHold();
    tick(10001.2 * beat);
    expect(player.songPosition().beat).toBeCloseTo(1.2);
    expect(voices().filter(v => v.noteName === 'g4').at(-1).startTime).toBeCloseTo(17 + 10001.2 * beat);
    player.toggleSectionHold();
    tick(10003.1 * beat);
    player.toggleSectionHold();
    tick(10006 * beat);
    expect(player.songPosition()).toMatchObject({ beat: 3, elapsed: 10006, hold: { start: 3, beats: 1 } });
    player.toggleSectionHold();
    tick(10008 * beat);
    expect(player.running).toBe(false);
  });

  it('retains the candidate through Keep while deferring edits to the arrangement', () => {
    const { player, engine, tick, voices, parse } = play();
    const assigned = score.replace('track sky', 'track sky\n    instrument horn');
    tick(0.8);
    player.previewInstrument('sky', engine.instrumentFor('horn'));
    player.toggleSectionHold();
    tick(1.48);
    player.compareInstrument(true);
    player.keepInstrument();
    player.queue(parse(assigned), 120);
    tick(1.6);
    const horn = voices().find(v => v.instrument === 'horn' && v.startTime === 1.5);
    expect(horn).toMatchObject({ releaseAt: 2.5, audible: true });
    player.queue(parse(assigned.replace('1 beat chorus:', '1 bar chorus:')), 100);
    expect(player.songPending).toBe(true);
    player.toggleSectionHold();
    expect(horn.releaseAt).toBe(3.5);
    tick(3.5);
    expect(player.running).toBe(false);
  });

  it('holds the final row until released and never carries a pending jump or mute into replay', () => {
    const { player, loop, tick, transport } = play();
    tick(2.45);
    player.toggleSectionHold();
    tick(2.95);
    player.toggleMuteOnBeat('sky');
    expect(player.mutePending('sky')).toBe(true);
    player.toggleSectionHold();
    expect(player.mutePending('sky')).toBe(false);
    tick(3);
    expect(player.running).toBe(false);
    expect(player.isMuted('sky')).toBe(false);
    player.start(loop, 120);
    player.toggleSectionHold();
    player.stop();
    player.toggleSectionHold();
    expect(player.holdingSection).toBe(false);
    expect(transport.queue).toHaveLength(0);
    player.start(loop, 120);
    expect(player.songPosition()).toMatchObject({ beat: 0, elapsed: 0, hold: null });
  });
});
