import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { _markLoaded, _setChosen, usesNewEngine, DRIVE_LATENCY } from '../src/engine/dsp/next.js';
import { fakeContext, manualTransport, installFakeWorklet } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };
const lines = (...l) => l.join('\n');

let uninstall;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  uninstall = installFakeWorklet();
});
afterEach(() => {
  uninstall();
  _setChosen('new');
});

function setup(doc, { loaded = true, engine = 'new' } = {}) {
  _setChosen(engine);
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  parser.parse(doc);
  const ctx = fakeContext();
  if (loaded) _markLoaded(ctx);
  const audio = new AudioEngine(ctx, store);
  audio.setTransport(manualTransport(ctx));
  audio.applySnapshot();
  return { ctx, engine: audio, store, parser };
}

const kinds = (ctx) => ctx.created.map(n => n.kind);

const MASTER_FX = lines(
  'master',
  '  filter warm',
  '  effect room',
  'lowpass warm',
  '  frequency 1200',
  '  resonance 6',
  'reverb room',
  '  decay 2500',
  '  mix 30',
  'oscillator tone',
  '  wave sawtooth',
);

it.each(['new', 'classic'])('restores omitted processor values in place on %s', engineName => {
  const bare = lines('oscillator tone', 'master', '  filter tonefilter', '  effect echo', 'lowpass tonefilter', 'delay echo');
  const initial = bare.replace('delay echo', lines('  frequency 150', '  resonance 10',
    'delay echo', '  time 120', '  feedback 75', '  mix 24'));
  const { parser, engine } = setup(initial, { engine: engineName });
  const [{ processor: filter }, { processor: delay }] = engine.busProcessors;
  expect(filter.params.frequency.value).toBe(150);
  expect(delay.params.feedback.value).toBeCloseTo(0.75);
  expect(parser.parse(bare).errors).toEqual([]);
  expect(engine.applySnapshot()).toBe(false);
  expect(filter.params.frequency.lastTarget).toBe(20000);
  expect(filter.params.resonance.lastTarget).toBe(1);
  expect(delay.params.time.lastTarget).toBeCloseTo(0.30);
  expect(delay.params.feedback.lastTarget).toBeCloseTo(0.35);
  expect(delay.params.mix.fanout[0][0].lastTarget).toBeCloseTo(0.40);
});

describe('The new engine', () => {
  it('builds its own filter and reverb on the master chain', () => {
    const { ctx } = setup(MASTER_FX);
    expect(kinds(ctx)).toContain('worklet:clarity-filter');
    expect(kinds(ctx)).toContain('worklet:clarity-reverb');
    expect(kinds(ctx)).not.toContain('convolver');
    const filter = ctx.created.find(n => n.kind === 'worklet:clarity-filter');
    expect(filter.options.processorOptions.mode).toBe('lowpass');
    expect(filter.parameters.get('frequency').value).toBe(1200);
    expect(filter.parameters.get('resonance').value).toBe(6);
    const room = ctx.created.find(n => n.kind === 'worklet:clarity-reverb');
    expect(room.parameters.get('decay').value).toBe(2.5);
  });

  it('classic builds the browser nodes, as before', () => {
    const { ctx } = setup(MASTER_FX, { engine: 'classic' });
    expect(kinds(ctx)).toContain('biquad');
    expect(kinds(ctx)).toContain('convolver');
    expect(kinds(ctx).some(k => k.startsWith('worklet:'))).toBe(false);
  });

  it('falls back to classic until the worklet has loaded', () => {
    const { ctx } = setup(MASTER_FX, { loaded: false });
    expect(usesNewEngine(ctx)).toBe(false);
    expect(kinds(ctx)).toContain('convolver');
  });

  it('a typed cutoff and decay follow live, without rebuilding', () => {
    const { ctx, engine, parser } = setup(MASTER_FX);
    const before = ctx.created.length;
    parser.parse(MASTER_FX.replace('frequency 1200', 'frequency 800').replace('decay 2500', 'decay 4000'));
    expect(engine.applySnapshot()).toBe(false);
    const filter = ctx.created.find(n => n.kind === 'worklet:clarity-filter');
    const room = ctx.created.find(n => n.kind === 'worklet:clarity-reverb');
    expect(filter.parameters.get('frequency').lastTarget).toBe(800);
    expect(room.parameters.get('decay').lastTarget).toBe(4);
    expect(ctx.created.length).toBe(before);
  });

  it('switching engines rebuilds the chain, and the old processors are told to stop', () => {
    const { ctx, engine } = setup(MASTER_FX);
    const oldFilter = ctx.created.find(n => n.kind === 'worklet:clarity-filter');
    _setChosen('classic');
    vi.useFakeTimers();
    expect(engine.applySnapshot()).toBe(true);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(kinds(ctx)).toContain('convolver');
    expect(oldFilter.port.messages).toContainEqual({ stop: true });
  });

  it('retains stereo master tails without converting a mono source before a panner', () => {
    const create = effect => setup(lines('master', '  filter warm', '  effect fx',
      'lowpass warm', effect + ' fx', 'oscillator note1')).ctx.created;
    const worklet = (nodes, name) => nodes.find(n => n.name === 'clarity-' + name);
    const stereo = create('distortion');
    expect(worklet(stereo, 'filter').options.outputChannelCount).toEqual([2]);
    expect(worklet(stereo, 'drive').options.outputChannelCount).toEqual([2]);
    expect(worklet(create('pan'), 'filter').options.outputChannelCount).toBeUndefined();
  });

  it('a note filter is the new filter too, and stops with the note', () => {
    const doc = lines(
      'oscillator tone',
      '  wave sawtooth',
      '  filter bright',
      'lowpass bright',
      '  frequency 3000',
      'master',
      '  release 10',
    );
    const { ctx, engine } = setup(doc);
    const handle = engine.noteOn(60);
    const filters = ctx.created.filter(n => n.kind === 'worklet:clarity-filter');
    expect(filters.length).toBe(1);
    engine.noteOff(handle);
    // the browser reports the oscillator ended once the release has run
    const ended = ctx.created.find(n => n.kind === 'oscillator' && n.onended);
    ended.onended();
    expect(filters[0].port.messages).toContainEqual({ stop: true });
  });

  it('distortion runs oversampled in the worklet, its amount gliding', () => {
    const doc = lines(
      'master',
      '  effect crunch',
      'distortion crunch',
      '  amount 60',
      'oscillator tone',
    );
    const { ctx, parser, engine } = setup(doc);
    const drive = ctx.created.find(n => n.kind === 'worklet:clarity-drive');
    expect(drive.parameters.get('amount').value).toBe(60);
    parser.parse(doc.replace('amount 60', 'amount 90'));
    engine.applySnapshot();
    expect(drive.parameters.get('amount').lastTarget).toBe(90);
    expect(kinds(ctx)).not.toContain('waveshaper');
  });

  it('holds the clean side of a distortion mix back by the drive\'s latency', () => {
    const doc = lines('master', '  effect crunch', 'distortion crunch', '  mix 50', 'oscillator tone');
    const { ctx } = setup(doc);
    const drive = ctx.created.find(n => n.kind === 'worklet:clarity-drive');
    const [align] = ctx.nodesOf('delay');
    expect(align.delayTime.value).toBeCloseTo(DRIVE_LATENCY / ctx.sampleRate, 12);
    // input -> align -> dry, and never straight to dry
    const input = ctx.created.find(n => n.connections.includes(align));
    const dry = align.connections[0];
    expect(input.connections).not.toContain(dry);
    expect(dry.gain.value).toBeCloseTo(0.5);
    expect(drive).toBeTruthy();

    // Classic's waveshaper is not late, so its clean side is not held
    const classic = setup(doc, { engine: 'classic' }).ctx;
    expect(classic.nodesOf('delay')).toEqual([]);
  });

  it('delay repeats darken in the new engine', () => {
    const doc = lines('master', '  effect echo', 'delay echo', '  time 250', 'oscillator tone');
    const { ctx } = setup(doc);
    const darken = ctx.created.find(n => n.kind === 'biquad');
    expect(darken).toBeTruthy();
    expect(darken.type).toBe('lowpass');
  });

  it('oscillators drift a few cents apart, note to note', () => {
    const doc = lines('oscillator tone', '  wave sawtooth', 'master', '  chord major');
    const { ctx, engine } = setup(doc);
    engine.noteOn(60);
    const detunes = ctx.created.filter(n => n.kind === 'oscillator').map(o => o.detune.value);
    expect(detunes.length).toBe(3);
    for (const d of detunes) expect(Math.abs(d)).toBeLessThanOrEqual(3);
    expect(new Set(detunes).size).toBeGreaterThan(1);
  });
});
