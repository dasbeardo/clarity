// The named instruments and per-input note ownership meet mono playing,
// synced arpeggios, pressure and chord keys here. No browser audio is needed.
import { describe, expect, it, vi } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { formatDocument } from '../src/editor/format.js';
import { AudioEngine } from '../src/engine/engine.js';
import { fakeContext, fakeParam, manualTransport } from './helpers/fake-audio.js';

const { source } = vi.hoisted(() => ({
  source: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));
vi.mock('../src/engine/wire/index.js', () => ({ createWire: source }));
vi.mock('../src/engine/h1/index.js', () => ({ createH1: source }));

schemas.initializeChordValues();

function setup(text) {
  const ctx = fakeContext();
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  expect(parser.parse(text).errors).toEqual([]);
  const engine = new AudioEngine(ctx, store);
  const transport = manualTransport(ctx);
  engine.setTransport(transport);
  const sounding = handle => handle.voices.map(v => engine.voices.get(v.voiceId));
  return { ctx, engine, transport, store, sounding };
}

describe('playing a modeled instrument', () => {
  it.each(['wire', 'kalimba', 'aurora'])('keeps a held %s across a mono glide and return', model => {
    const { ctx, engine, sounding } = setup(
      'master\n  voices mono\n  glide 120\n  velocity full\ninstrument lead\n  voice ' + model,
    );
    const instrument = engine.instrumentFor('lead');
    const first = engine.noteOn(60, { instrument, source: 'a', velocity: 42 });
    const [voice] = sounding(first);
    const osc = voice.oscillators[0].osc;
    expect(osc.velocity).toBe(1);

    ctx.currentTime = 0.5;
    const second = engine.noteOn(72, { instrument, source: 'b' });
    expect(sounding(second)).toEqual([voice]);
    expect(voice.source).toBe('b');
    const slide = ctx.nodesOf('constant').find(n => n !== engine.bendSource && n.connections.includes(osc.detune));
    expect(slide.offset.lastTarget).toBeCloseTo(1200);
    expect(slide.offset.events.at(-1)[2]).toBeCloseTo(0.62);

    // Returning during the slide should begin at its actual halfway pitch.
    ctx.currentTime = 0.56;
    second.off();
    engine.cutSource('b');
    expect(voice.source).toBe('a');
    expect(voice.released).toBe(false);
    expect(slide.offset.events.at(-2)[1]).toBeCloseTo(600);
    expect(slide.offset.lastTarget).toBeCloseTo(0);
    first.off();
    expect(osc.release).toHaveBeenCalledOnce();
    expect(osc.stop).toHaveBeenCalledOnce();
    osc.onended();
    expect(slide.stops).toHaveLength(1);
  });

  it('keeps the wheel independent of a new string sliding into pitch', () => {
    const { ctx, engine, sounding } = setup('master\n  glide 100\ninstrument keys\n  voice wire');
    engine.noteOn(60, { instrument: 'keys' }).off();
    ctx.currentTime = 1;
    const [voice] = sounding(engine.noteOn(72, { instrument: 'keys' }));
    const osc = voice.oscillators[0].osc;
    const slide = ctx.nodesOf('constant').find(n => n !== engine.bendSource && n.connections.includes(osc.detune));
    expect(slide.offset.events.at(-2)[1]).toBeCloseTo(-1200);
    expect(slide.offset.events.at(-1)).toEqual(['ramp', 0, 1.1]);
    engine.setBend(0.5);
    expect(engine.bendSource.connections).toContain(osc.detune);
    expect(slide.offset.lastTarget).toBe(0);
  });

  it('keeps source ownership and shared strings through a chord change', () => {
    const { engine, sounding, ctx } = setup('master\n  chord major\nkey 1\n  chord minor\ninstrument keys\n  voice wire');
    const instrument = engine.instrumentFor('keys');
    const c = engine.noteOn(60, { instrument, source: 'keyboard' });
    const [root, third, fifth] = sounding(c);
    ctx.currentTime = 0.2;
    const cm = engine.noteOn(60, { instrument, from: c, chordScopes: ['key_1'] });
    const next = sounding(cm);
    expect(next[0]).toBe(root);
    expect(next[2]).toBe(fifth);
    expect(next[1]).not.toBe(third);
    expect(third.released).toBe(true);
    expect(next.map(v => v.source)).toEqual(['keyboard', 'keyboard', 'keyboard']);
  });

  it('revoices a chord without stranding the key’s pressure input', () => {
    const { ctx, engine } = setup('oscillator lead\n  pitch 0\n    modulation pressure\nmaster\n  chord major\nkey 1\n  chord minor');
    const c = engine.noteOn(60);
    engine.setPressure(0.8, 60);
    const input = c.pressureNode;
    expect(input).toBeTruthy();
    ctx.currentTime = 0.12;
    const cm = engine.noteOn(60, { from: c, chordScopes: ['key_1'] });
    expect(cm.pressureNode).toBe(input);
    expect(cm.pressure).toBe(0.8);
    expect(input.connections).toHaveLength(4); // three major tones plus the new third
    engine.panic();
    expect(input.stops).toHaveLength(1);
  });

  it('switches to a fresh string outside the four-octave bend range', () => {
    const { engine, sounding } = setup('master\n  voices mono\ninstrument keys\n  voice wire');
    const first = engine.noteOn(36, { instrument: 'keys' });
    const [low] = sounding(first);
    const [high] = sounding(engine.noteOn(96, { instrument: 'keys' }));
    expect(high).not.toBe(low);
    expect(high.oscillators[0].osc.midi).toBe(96);
    expect(low.released).toBe(true);
  });
});

describe('a synced tap before the first step', () => {
  const arp = 'master\n  tempo 120\noscillator tone\nplay\n  mode arp\n  rate 1/8';
  it('keeps the first synced step even when it is inside the audio lookahead', () => {
    const { ctx, engine, transport, sounding } = setup(arp);
    ctx.currentTime = 0.16;
    const key = engine.noteOn(60);
    transport.fireNext();
    ctx.currentTime = 0.18;
    key.off();
    const [voice] = sounding(key);
    expect(voice.startTime).toBe(0.25);
    expect(voice._hardStopped).toBeFalsy();
    expect(transport.queue).toHaveLength(0);
  });

  it('withdraws a synced tap inside lookahead on All Notes Off', () => {
    const { ctx, engine, transport, sounding } = setup(arp);
    ctx.currentTime = 0.16;
    const key = engine.noteOn(60);
    transport.fireNext();
    key.off();
    engine.allOff();
    expect(sounding(key)[0]._hardStopped).toBe(true);
  });

  it('lets All Sound Off withdraw only that input’s waiting tap', () => {
    const { ctx, engine, transport } = setup(arp);
    ctx.currentTime = 0.08;
    engine.noteOn(60, { source: 'a' }).off();
    engine.noteOn(64, { source: 'b' }).off();
    engine.cutSource('a');
    expect(transport.queue).toHaveLength(1);
    transport.fireNext();
    expect([...engine.voices.values()].map(v => v.source)).toEqual(['b']);
  });

  it.each(['panic', 'allOff'])('%s prevents a late attack', action => {
    const { ctx, engine, transport } = setup(arp);
    ctx.currentTime = 0.08;
    engine.noteOn(60).off();
    expect(transport.queue).toHaveLength(1);
    engine[action]();
    expect(transport.queue).toHaveLength(0);
  });
});

it('formats instrument controls by model and preserves unknown settings', () => {
  const text = 'instrument keys\n voice wire\n  pair 15\n  damp 82\n release 300\n';
  const formatted = formatDocument(text);
  expect(formatted).toBe('instrument keys\n  voice wire\n    pair 15\n    damp 82\n  release 300\n');
  expect(formatDocument(formatted)).toBe(formatted);
  expect(formatDocument('instrument keys\n  voice wire\nglow 15')).toMatch(/\nglow 15/);
  const { store } = setup(formatted);
  expect(store.getTriggerAttribute('instrument_keys', 'release')).toBe(300);
});
