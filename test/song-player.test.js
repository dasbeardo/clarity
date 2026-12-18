import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { AudioEngine, midiToFrequency } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';

schemas.initializeChordValues();

// Use the real voice gates and transport. Only the Web Audio nodes and
// clock are simulated, so a tick just before a boundary tests lookahead.
function setup(start = 0) {
  const param = () => ({
    value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {},
    setTargetAtTime(value) { this.value = value; },
  });
  const node = { connect() {}, disconnect() {} };
  const clock = {
    currentTime: start, state: 'running', destination: node,
    createGain: () => ({ ...node, gain: param() }),
    createOscillator: () => ({ ...node, frequency: param(), detune: param(), start() {}, stop() {} }),
  };
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const engine = new AudioEngine(clock, store);
  const transport = new Transport(clock);
  engine.setTransport(transport);
  const player = new TrackPlayer(engine);
  const voices = () => [...engine.voices.values()];
  function tick(time) {
    clock.currentTime = start + time;
    for (const voice of voices()) {
      if (voice.endTime <= clock.currentTime) voice.oscillators[0].osc.onended();
    }
    transport._tick();
  }
  function parse(doc) {
    const result = parser.parse('master\n  release 100\noscillator tone\n  release 100\n' + doc);
    expect(result.errors).toEqual([]);
    return result.loop;
  }
  return { player, engine, parse, voices, tick, transport };
}

const loop = `loop dawn
  track sky
    note g4 for 128
  track pulse
    note c3
    note d3
    note e3`;
const score = loop + `
song
  1 beat sky
  1 beat sky pulse
  1 beat sky
  1 beat pulse`;

describe('Song playback', () => {
  it('joins a three-step phrase in phase while a single long note crosses rows', () => {
    const { player, parse, tick, voices, transport } = setup(11);
    const draft = parse(score);
    player.start(draft, 120);
    const [held] = voices();
    expect(voices()).toHaveLength(1);
    expect(held).toMatchObject({ startTime: 11, releaseAt: 12.5 });
    expect(player.songPosition()).toMatchObject({ beat: 0, section: draft.song.sections[0] });
    expect(player.position('pulse').step).toBe(0);
    const hits = new Set();
    for (let i = 0; i < 80; i++) {
      tick(i / 40);
      for (const v of voices()) hits.add(v);
      if (i === 18) {
        expect(voices()[1].startTime).toBe(11.5);
        expect(player.songPosition().section).toBe(draft.song.sections[0]);
      }
      if (i === 20) {
        expect(player.songPosition()).toMatchObject({ beat: 1, section: draft.song.sections[1] });
        expect(player.position('pulse').step).toBe(2);
      }
    }
    expect([...hits].map(v => [v.noteName, v.startTime, v.releaseAt])).toEqual([
      ['g4', 11, 12.5], ['e3', 11.5, 11.75], ['c3', 11.75, 12],
      ['c3', 12.5, 12.75], ['d3', 12.75, 13],
    ]);
    expect(transport.queue).toHaveLength(0);
    expect(player.running).toBe(true);
    tick(2);
    const [tail] = voices();
    expect(player.running).toBe(false);
    expect(player.position('sky')).toBeNull();
    expect(player.songPosition()).toBeNull();
    expect(voices()).toEqual([tail]);
    expect(tail.endTime).toBeGreaterThan(13);
    tick(2.2);
    expect(voices()).toHaveLength(0);
  });

  it('restores common tones of a held chord on entry without a second attack across adjacent rows', () => {
    const { player, parse, tick, voices } = setup();
    player.start(parse(`loop chords
  track air
    note a5 for 16
  track keys
    note g3
      chord sus4 for 2
      chord dominant7 for 8
song
  1 beat air
  1 beat keys
  1 beat keys air`), 120);
    tick(0.45);
    const chord = voices().slice(1);
    expect(chord.map(v => v.frequency)).toEqual([55, 62, 59, 65].map(midiToFrequency));
    expect(chord.every(v => v.startTime === 0.5 && v.releaseAt === 1.5)).toBe(true);
    tick(0.95);
    expect(voices().slice(0, 4)).toEqual(chord);
    expect(voices()[4]).toMatchObject({ noteName: 'a5', startTime: 1, releaseAt: 1.5 });
  });

  it('keeps manual mute independent even when an entrance is already booked', () => {
    const { player, parse, tick, voices } = setup();
    const draft = parse(score);
    player.start(draft, 120);
    tick(0.45);
    expect(voices()).toHaveLength(2);
    player.setMuted('pulse', true);
    expect(voices()).toHaveLength(1);
    tick(0.6);
    player.setMuted('pulse', false);
    expect(voices()[1]).toMatchObject({ noteName: 'e3', startTime: 0.6, releaseAt: 0.75 });
    tick(1.1);
    player.setMuted('pulse', true);
    player.setMuted('pulse', false);
    expect(voices()).toHaveLength(1);
    player.setMuted('pulse', true);
    tick(1.45);
    expect(voices()).toHaveLength(1);
    tick(2.1);
    expect(player.running).toBe(false);
    player.start(draft, 120);
    expect(player.isMuted('pulse')).toBe(true);
    expect(player.songPosition().beat).toBe(0);
  });

  it('remaps rows after source edits, replacing notes and withdrawing bad edits without restarting', () => {
    const { player, parse, tick, voices } = setup();
    player.start(parse(score), 120);
    const [held] = voices();
    const edit = parse('# mix\n' + score.replace('sky pulse', 'pulse sky').replace('note c3', 'note f3'));
    tick(0.67);
    player.queue(edit, 120);
    expect(player.songPending).toBe(false);
    expect(player.songPosition().section.line).toBe(edit.song.sections[1].line);
    expect(player.pendingFor('pulse')).toBe(true);
    expect(voices().at(-1).noteName).toBe('f3');
    player.queue(null);
    expect(player.pendingFor('pulse')).toBe(false);
    expect(voices().at(-1).noteName).toBe('c3');
    player.queue(edit, 120);
    tick(0.75);
    expect(voices()[0]).toBe(held);
    expect(voices().at(-1).noteName).toBe('f3');
    expect(player.pending).toBe(false);
  });

  it('defers changes to the arrangement, tempo and track list to the next play', () => {
    const { player, parse, tick, voices } = setup();
    const draft = parse(score);
    player.start(draft, 120);
    tick(0.1);
    for (const [text, tempo] of [
      [loop, 120], [score, 90], [score.replace('1 beat sky', '4 beats sky'), 120],
      [score.replace('song', '  track extra\n    note c4\nsong'), 120],
    ]) {
      player.queue(parse(text), tempo);
      expect(player.songPending).toBe(true);
      expect(player.songPosition().song).toBe(draft.song);
      expect(player.tempoPending).toBe(false);
      expect(voices()).toHaveLength(1);
    }
    player.queue(draft, 120);
    expect(player.songPending).toBe(false);
    player.start(parse(loop), 120);
    player.queue(draft, 120);
    expect(player.songPending).toBe(true);
    expect(player.songPosition()).toBeNull();
    player.queue(parse(loop), 120);
    expect(player.songPending).toBe(false);
  });

  it('stops only song callbacks and voices, including an entrance booked in advance', () => {
    const { player, parse, tick, voices, engine, transport } = setup();
    const draft = parse(score);
    engine.noteOn(60);
    const [live] = voices();
    const external = transport.schedule(4, () => {});
    player.start(draft, 120);
    tick(0.45);
    expect(voices()).toHaveLength(3);
    player.stop();
    expect(transport.queue).toEqual([external]);
    expect(voices()).toEqual([live]);
    expect(player.songPosition()).toBeNull();
  });

  it('recovers a missed entrance after a stall without replaying past attacks', () => {
    const { player, parse, tick, voices } = setup();
    player.start(parse(loop + '\nsong\n  1 beat pulse\n  2 beats sky pulse'), 120);
    tick(0.67);
    const held = voices().find(v => v.noteName === 'g4');
    expect(held).toMatchObject({ startTime: 0.67, releaseAt: 1.5 });
    expect(voices().filter(v => v.noteName !== 'g4').map(v => v.startTime)).toEqual([0.75]);
    tick(0.88);
    expect(voices().filter(v => v.noteName === 'g4')).toEqual([held]);
  });

  it('restores a missed sustained change inside a part without replaying held or short notes', () => {
    const { player, parse, tick, voices } = setup();
    player.start(parse(`loop dawn
  track sky
    note g4 for 2
    note e4 for 8
  track pulse
    note c3
  track pad
    note f3 for 16
song
  2 bars sky pulse pad`), 120);
    const pad = voices().find(v => v.noteName === 'f3');
    tick(0.175);
    tick(0.375);
    tick(0.525); // the 150 ms gap misses two attacks at 0.5 s
    const recovered = voices().find(v => v.noteName === 'e4');
    expect(recovered).toMatchObject({ startTime: 0.525, releaseAt: 2.5 });
    expect(voices().some(v => v.noteName === 'c3' && v.startTime >= 0.5)).toBe(false);
    tick(0.8);
    expect(voices().filter(v => v.noteName === 'e4')).toEqual([recovered]);
    expect(voices().filter(v => v.noteName === 'f3')).toEqual([pad]);
  });

  it('skips a missed long gate when a repeat leaves less than one beat to play', () => {
    const { player, parse, tick, voices } = setup();
    player.start(parse(`loop dawn
  track sky
    note g4 for 2
    note e4 for 8
song
  2 beats intro: sky
  4 beats verse: sky`), 120);
    tick(0.1);
    player.toggleSectionHold();
    tick(0.375);
    tick(0.525);
    expect(voices().some(v => v.noteName === 'e4')).toBe(false);
    tick(0.925);
    expect(voices().filter(v => v.startTime === 1).map(v => v.noteName)).toEqual(['g4']);
  });

  it('does not expand long songs or run past the end after a stalled tab', () => {
    const { player, parse, tick, voices, transport } = setup();
    player.start(parse(loop + '\nsong\n  4095 bars sky\n  1 bar pulse'), 120);
    expect(transport.queue).toHaveLength(2);
    expect(voices()).toHaveLength(1);
    tick(8193);
    expect(voices()).toHaveLength(0);
    expect(transport.queue).toHaveLength(0);
    expect(player.running).toBe(false);
  });
});
