import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { Drive } from '../src/engine/dsp/kernel.js';
import { _markLoaded, _setChosen, usesNewEngine } from '../src/engine/dsp/next.js';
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

function setup(doc, { loaded = true, engine = 'new', sampleRate } = {}) {
  _setChosen(engine);
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  parser.parse(doc);
  const ctx = fakeContext({ sampleRate });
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

  it.each([44100, 48000])('aligns the dry mix with the drive impulse at %i Hz', sampleRate => {
    const doc = lines('master', '  effect crunch', 'distortion crunch', '  mix 40', 'oscillator tone');
    const { ctx } = setup(doc, { sampleRate });
    const drive = new Drive();
    const impulse = Array.from({ length: 48 }, (_, i) => drive.tick(i === 0 ? 1 : 0, 0));
    drive.free();
    const peak = impulse.indexOf(Math.max(...impulse));
    expect(peak).toBe(11);

    const [delay] = ctx.nodesOf('delay');
    expect(delay).toBeDefined();
    expect(delay.delayTime.value * sampleRate).toBeCloseTo(peak, 5);
    const input = ctx.nodesOf('gain').find(node => node.connections.includes(delay));
    const [dry] = delay.connections;
    const [wet] = ctx.nodesOf('worklet:clarity-drive')[0].connections;
    expect(input.connections).not.toContain(dry);
    expect(dry.gain.value).toBeCloseTo(0.6);
    expect(dry.connections[0]).toBe(wet.connections[0]);
    expect(setup(doc, { engine: 'classic', sampleRate }).ctx.nodesOf('delay')).toHaveLength(0);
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

describe.each(['new', 'classic'])('%s effect bounds', engineName => {
  const delay = knob => lines(
    `variable knob = ${knob} [0, 100]`, 'master', '  effect echo', 'delay echo',
    '  feedback knob * 3 - 120', '  mix knob * 2', '  time knob * 30', 'oscillator tone',
  );

  it('limits feedback for expressions on creation and while playing', () => {
    const { engine, parser } = setup(delay(0), { engine: engineName });
    const { feedback, mix, time } = engine.busProcessors[0].processor.params;
    expect(feedback.value).toBe(0);
    expect(time.value).toBeCloseTo(0.001);
    const [wet, dry] = mix.fanout.map(([param]) => param);
    for (const [k, gain, blend, seconds] of [[90, 0.95, 1, 2], [50, 0.30, 1, 1.5], [10, 0, 0.20, 0.3]]) {
      expect(parser.parse(delay(k)).errors).toEqual([]);
      expect(engine.applySnapshot()).toBe(false);
      expect(feedback.lastTarget).toBeCloseTo(gain);
      expect(wet.lastTarget).toBeCloseTo(blend);
      expect(dry.lastTarget).toBeCloseTo(1 - blend);
      expect(time.lastTarget).toBeCloseTo(seconds);
      // The fake records targets but has no clock. Settle before the next edit.
      for (const p of [feedback, wet, dry, time]) p.value = p.lastTarget;
    }
  });
});
