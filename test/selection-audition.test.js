import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { selectionLine, selectionSpan } from '../src/editor/selection-audition.js';
import { AudioEngine, midiToFrequency } from '../src/engine/engine.js';
import { createSelectionPlayer } from '../src/engine/selection-player.js';
import { Transport } from '../src/engine/transport.js';
import { PRESETS } from '../src/presets.js';
import { fakeContext, fakeParam } from './helpers/fake-audio.js';

vi.mock('../src/engine/wire/index.js', () => ({
  createWire: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));

schemas.initializeChordValues();
const light = PRESETS.find(p => p.name === 'First Light · Wire').doc;
const five = 'note g4 for 2\n    rest\n    note a4 for 2';

function setup(text, prepare = () => true) {
  const store = new InstanceStore();
  const { loop, loopTempo: tempo, errors } = new Parser(schemas, store).parse(text);
  expect(errors).toEqual([]);
  const track = loop.tracks?.[0] ?? loop;
  const state = EditorState.create({ doc: text });
  function select(part, backwards = false) {
    const from = text.indexOf(part);
    expect(from).toBeGreaterThanOrEqual(0);
    const to = from + part.length;
    return state.update({ selection: backwards ? { anchor: to, head: from } : { anchor: from, head: to } }).state;
  }
  const span = part => selectionSpan(select(part), track);
  const clock = fakeContext();
  const engine = new AudioEngine(clock, store);
  const transport = new Transport(clock);
  engine.setTransport(transport);
  engine.applySnapshot();
  const player = createSelectionPlayer(engine, prepare);
  function tick(time) {
    clock.currentTime = time;
    transport._tick();
    return player.tick();
  }
  const voices = () => [...engine.voices.values()];
  return { track, tempo, engine, transport, select, span, player, tick, voices };
}

describe('Hear selection', () => {
  it('matches whole event lines, backwards drags, accidentals, comments and a final newline', () => {
    const text = 'loop duo\n  track a\n    note c#4\n    # space\n\n    rest for 2 # gap\n  track b\n    note e3';
    const { track, select, span } = setup(text);
    const range = 'note c#4\n    # space\n\n    rest for 2';
    expect(span(range)).toMatchObject({ steps: 3, offset: 0 });
    expect(selectionSpan(select(range, true), track)).toMatchObject({ steps: 3 });
    expect(span(range + ' # gap\n')).toMatchObject({ steps: 3 });
    expect(selectionLine(select(range + ' # gap\n'))).toBe(6);
    for (const invalid of ['', 'note c#', 'ote c#4', 'rest for 2', 'track a\n    note c#4',
      range + ' # gap\n  track b\n    note e3']) expect(span(invalid)).toBeNull();
  });

  it('declines settings, held-root changes and named phrases', () => {
    expect(setup('loop x\n  note a3\n  step 1/8\n  note f4').span('note a3\n  step 1/8\n  note f4')).toBeNull();
    expect(setup('loop x\n  note a3\n    chord minor').span('chord minor')).toBeNull();
    expect(setup('loop x\n  track a\n    phrase aa\n      note a3').span('note a3')).toBeNull();
  });

  it('plays the five First Light steps once at 100 bpm, with the written Wire settings and level', async () => {
    const { player, track, tempo, span, tick, voices, transport } = setup(light);
    const take = span(five);
    expect(take).toMatchObject({ offset: 2, steps: 5 });
    expect(await player.start(take, tempo)).toBe(true);
    expect(tick(0)).toBe(track.events[1]);
    expect(voices()[0].oscillators[0].osc.values).toEqual([41, 68, 8, 86]);
    expect(voices()[0].oscillators[0].osc.velocity).toBeCloseTo(102 / 127);
    expect(tick(.3)).toBe(track.events[2]);
    expect(tick(.45)).toBe(track.events[3]);
    expect(voices().map(v => v.frequency)).toEqual([67, 69].map(midiToFrequency));
    expect(voices()[0].startTime).toBe(0);
    expect(voices()[0].releaseAt).toBeCloseTo(.3);
    expect(voices()[1].startTime).toBeCloseTo(.45);
    expect(voices()[1].releaseAt).toBeCloseTo(.75);
    expect(tick(.75)).toBeNull();
    expect(player.active).toBe(false);
    expect(transport.queue).toHaveLength(0);
    tick(20);
    expect(voices()).toHaveLength(2); // natural tails remain owned by the engine
  });

  it('uses master leading across the cut and stops only its own voices and scheduled attacks', async () => {
    const { player, tempo, span, engine, transport, tick, voices } = setup(
      'oscillator main\nmaster\n  leading on\n  tempo 120\nloop phrase\n  note c4 chord major\n  note f4 chord major\n  note d4');
    engine.noteOn(36);
    await player.start(span('note f4 chord major\n  note d4'), tempo);
    expect(voices().slice(1).map(v => v.frequency).sort()).toEqual([60, 65, 69].map(midiToFrequency).sort());
    tick(.2); // the next note is inside lookahead
    expect(voices().at(-1).startTime).toBe(.25);
    player.stop();
    expect(voices().map(v => v.frequency)).toEqual([midiToFrequency(36)]);
    expect(transport.queue).toHaveLength(0);
    expect(tick(10)).toBeNull();
  });

  it('keeps the leading rest even when the entire loop fits inside one lookahead', async () => {
    const { player, span, tempo, tick, voices, transport } = setup(
      'oscillator lead\nmaster\n  tempo 240\nloop quick\n  step 1/32\n  rest\n  note c4');
    await player.start(span('rest\n  note c4'), tempo);
    expect(tick(0).midi).toBeNull();
    expect(voices()).toHaveLength(1);
    expect(voices()[0]).toMatchObject({ startTime: 1 / 32, releaseAt: 1 / 16 });
    expect(transport.queue).toHaveLength(0);
    expect(tick(20)).toBeNull();
    expect(voices()).toHaveLength(1);
  });

  it('allows a retry after voice preparation fails', async () => {
    const prepare = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
    const { player, span, tempo, voices } = setup(light, prepare);
    expect(await player.start(span(five), tempo)).toBe(false);
    expect(player.active).toBe(false);
    expect(voices()).toHaveLength(0);
    expect(await player.start(span(five), tempo)).toBe(true);
    expect(voices()).toHaveLength(1);
  });

  it('never revives a cancelled or superseded voice download', async () => {
    const resolve = [];
    const { player, span, tempo, voices } = setup(light, () => new Promise(done => resolve.push(done)));
    const first = player.start(span(five), tempo);
    const next = player.start(span('note a4 for 2'), tempo);
    resolve[0](true);
    await first;
    expect(voices()).toHaveLength(0);
    expect(player.active).toBe(true);
    player.stop();
    resolve[1](true);
    await next;
    expect(voices()).toHaveLength(0);
    expect(player.active).toBe(false);
  });
});

it('ignores an inverted range while a document is being replaced', () => {
  const doc = EditorState.create({ doc: light }).doc;
  const range = { from: doc.length, to: 0 };
  expect(selectionSpan({ doc, selection: { main: range, ranges: [range] } }, {})).toBeNull();
});
