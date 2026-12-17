import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { AudioEngine, midiToFrequency } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';

schemas.initializeChordValues();

// Use the native player, parser and voice envelopes. Only the underlying
// Web Audio clock and oscillator nodes are simulated.
function play(doc, lookahead = 0.1) {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = { connect() {}, disconnect() {} };
  const clock = {
    currentTime: 0, state: 'running', destination: node,
    createGain: () => ({ ...node, gain: param() }),
    createOscillator: () => ({ ...node, frequency: param(), detune: param(), start() {}, stop() {} }),
  };
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const engine = new AudioEngine(clock, store);
  const transport = new Transport(clock, { lookahead });
  engine.setTransport(transport);
  const player = new TrackPlayer(engine);
  const parse = text => {
    const result = parser.parse(text + '\noscillator air\ninstrument bell\n  oscillator chime');
    expect(result.errors).toEqual([]);
    return result.loop;
  };
  player.start(parse(doc), 120);
  const tick = t => {
    clock.currentTime = t;
    transport._tick();
  };
  // Keep completed voices around to inspect their scheduled releases.
  const voices = () => [...engine.voices.values()];
  return { player, parse, tick, voices, transport };
}

const loop = `loop light
  track sky
    note g4 for 128
  track keys
    volume 60
    instrument bell
    phrase verse
      note c4
      note d4
      note e4
    phrase chorus
      note f4 for 5`;

const song = loop + `
song
  1 beat sky
  1 beat verse: sky keys
  1 beat chorus: sky keys.verse
  1 beat chorus: sky keys
  1 beat sky
  1 beat sky keys.chorus
  1 beat verse: sky keys`;

describe('Named phrase playback', () => {
  it.each([0.1, 4])('starts on entry, continues the same phrase and clips at changes (%ss lookahead)', lookahead => {
    const { player, tick, voices, transport } = play(song, lookahead);
    expect(player.position('keys')).toBeNull();
    for (let i = 1; i <= 140; i++) {
      tick(i / 40);
      if (i === 40) expect(player.position('keys')).toMatchObject({
        loop: { name: 'keys', phraseName: 'verse', length: 3 }, event: { pitch: 'e4' }, step: 2,
      });
      if (i === 60) expect(player.position('keys')).toMatchObject({
        loop: { name: 'keys', phraseName: 'chorus', length: 5 }, event: { pitch: 'f4' }, step: 0,
      });
      if (i === 80) expect(player.position('keys')).toBeNull();
    }
    const keys = voices().filter(v => v.instrument === 'bell');
    expect(keys.every(v => v.velocity === 76)).toBe(true);
    expect(keys.map(v => [v.noteName, v.startTime, v.releaseAt])).toEqual([
      ['c4', .5, .75], ['d4', .75, 1], ['e4', 1, 1.25], ['c4', 1.25, 1.5],
      ['f4', 1.5, 2], ['f4', 2.5, 3], ['c4', 3, 3.25], ['d4', 3.25, 3.5],
    ]);
    expect(voices().filter(v => !v.instrument)).toMatchObject([{ noteName: 'g4', startTime: 0, releaseAt: 3.5 }]);
    expect(player.running).toBe(false);
    expect(transport.queue).toHaveLength(0);
  });

  it('preserves ties on adjacent rows and restarts a different phrase even on the same root', () => {
    const { voices } = play(`song
  1 beat verse: keys
  1 beat keys
  1 beat keys.chorus
loop coast
  track keys
    phrase verse
      note g3
        chord sus4 for 2
        chord dominant7 for 8
    phrase chorus
      note g3 for 8`, 2);
    const roots = voices().filter(v => v.frequency === midiToFrequency(55));
    expect(roots.map(v => [v.startTime, v.releaseAt])).toEqual([[0, 1], [1, 1.5]]);
  });

  it('keeps silent phrases silent even when the default is empty', () => {
    const { player, tick, voices } = play(`loop dusk
  track keys
    phrase blank
    phrase sound
      note e4 for 8
song
  1 beat keys
  1 beat keys.sound
  1 beat keys.blank`);
    expect(player.position('keys')).toBeNull();
    tick(.45);
    expect(voices()).toMatchObject([{ noteName: 'e4', startTime: .5, releaseAt: 1 }]);
    tick(.55);
    expect(player.position('keys').loop.phraseName).toBe('sound');
    tick(1);
    expect(player.position('keys')).toBeNull();
  });

  it('withdraws prebooked changes and rejoins a muted track at the correct phrase and step', () => {
    const { player, tick, voices } = play(song);
    tick(1.45);
    expect(voices().at(-1).noteName).toBe('f4');
    player.setMuted('keys', true);
    expect(voices().map(v => v.noteName)).toEqual(['g4']);
    tick(1.75);
    player.setMuted('keys', false);
    expect(voices().at(-1)).toMatchObject({ startTime: 1.75, releaseAt: 2, noteName: 'f4' });
    expect(player.position('keys').step).toBe(1);
    player.stop();
    tick(2.6);
    expect(voices()).toEqual([]);
  });

  it('defers a new song selection but preserves a pending entrance after a parse error', () => {
    const { player, tick, parse, voices } = play(song);
    tick(.1);
    player.queue(parse(song.replace('verse: sky keys', 'chorus: sky keys')), 120);
    expect(player.songPending).toBe(true);
    player.queue(null);
    tick(.45);
    expect(voices().at(-1)).toMatchObject({ noteName: 'c4', startTime: .5 });
    player.queue(parse('# moved\n' + song), 120);
    expect(player.songPending).toBe(false);
    tick(.5);
    expect(player.position('keys').event.line).toBe(9);
  });

  it('replaces an edited phrase in lookahead without touching the other track', () => {
    const { player, tick, parse, voices } = play(song);
    const [held] = voices();
    tick(1.45);
    const edit = parse(song.replace('note f4', 'note a4'));
    player.queue(edit, 120);
    expect(player.pendingFor('keys')).toBe(true);
    expect(voices().at(-1).noteName).toBe('a4');
    player.queue(null);
    expect(voices().at(-1).noteName).toBe('f4');
    player.queue(edit, 120);
    tick(1.5);
    expect(player.position('keys').event.pitch).toBe('a4');
    expect(voices().filter(v => v.startTime === 1.5)).toMatchObject([{ noteName: 'a4', releaseAt: 2 }]);
    expect(voices()[0]).toBe(held);
  });

  it('free loops use the first phrase and keep the source in sync across edits', () => {
    const { player, parse, tick, voices } = play(loop);
    player.queue(parse('# shifted\n' + loop), 120);
    expect(player.position('keys').loop.phraseName).toBe('verse');
    tick(.68);
    player.queue(parse(loop.replace('note c4', 'note b3')), 120);
    tick(.75);
    expect(player.position('keys').event.pitch).toBe('b3');
    expect(voices().at(-1).noteName).toBe('b3');
  });
});
