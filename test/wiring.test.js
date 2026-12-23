/**
 * CL-38: everything that is a number can be wired. One rule (schema
 * driven), new sources (velocity, key, bend), modulation under variables,
 * amounts that are variables, and note-time targets (arpeggio, strum,
 * bass rhythm, envelope times, octave).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues, modulationHelp, MODULATION_SOURCES,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { envelopeOf } from '../src/engine/voice.js';
import { sourceValue, controlValue, deltaFor } from '../src/engine/modulation.js';
import { syntaxMarkdown } from '../src/ui/cheatsheet.js';
import { formatDocument } from '../src/editor/format.js';
import { fakeContext, manualTransport } from './helpers/fake-audio.js';

initializeChordValues();

const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function setup(doc, opts = {}) {
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store, opts);
  const transport = manualTransport(ctx);
  engine.setTransport(transport);
  const reparse = (text) => {
    const r = parser.parse(text);
    engine.applySnapshot();
    return r;
  };
  return { store, ctx, engine, transport, result, reparse };
}

const lines = (...l) => l.join('\n');
const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);
const clean = (result) => {
  expect(result.errors).toEqual([]);
  expect(result.warnings).toEqual([]);
};

/** Nodes (gains) that feed a param, and what feeds them */
const feeders = (ctx, param) => ctx.created.filter(n => n.connections.includes(param));

const NUMERIC = new Set(['number', 'integer', 'percentage', 'time_ms', 'time_sec', 'frequency']);

describe('The rule: every number takes a modulation line', () => {
  const all = [
    ...Object.entries(COMPONENT_SCHEMAS).map(([t, s]) => [t, s]),
    ...Object.entries(TRIGGER_SCHEMAS).map(([t, s]) => [t, s]),
  ];

  it('every numeric attribute accepts modulation, or says why not', () => {
    for (const [type, schema] of all) {
      for (const [name, attr] of Object.entries(schema.attributes)) {
        if (!NUMERIC.has(attr.type)) {
          expect(attr.acceptsModulation, `${type}.${name}`).toBeUndefined();
          continue;
        }
        if (attr.noModulation) {
          expect(attr.acceptsModulation, `${type}.${name}`).toBeUndefined();
          continue;
        }
        expect(attr.acceptsModulation, `${type}.${name}`).toEqual(MODULATION_SOURCES);
        expect(['absolute', 'cents', 'percentage', 'frequency', 'steps']).toContain(attr.modulationUnit);
        expect(['live', 'note']).toContain(attr.modulationTiming);
        expect(modulationHelp(attr)).not.toBe('');
      }
    }
  });

  it('only reverb decay, a sample\'s start and end, and the bend range cannot', () => {
    const cannot = [];
    for (const [type, schema] of all) {
      for (const [name, attr] of Object.entries(schema.attributes)) {
        if (attr.noModulation) cannot.push(`${type}.${name}`);
      }
    }
    // (a sample's start and end are cut as the sound is loaded)
    expect(cannot).toEqual(['reverb.decay', 'sample.start', 'sample.end', 'master.bend']);
  });

  it('the syntax reference says how each attribute takes modulation', () => {
    const md = syntaxMarkdown();
    expect(md).toMatch(/modulation velocity/);
    expect(md).toMatch(/can't be modulated: a new decay builds a new reverb/);
    expect(md).toMatch(/read as each note starts/);
  });
});

describe('Parsing the new wiring', () => {
  const parse = (doc) => {
    const store = new InstanceStore();
    const result = new Parser(SCHEMAS, store).parse(doc);
    return { store, result };
  };

  it('velocity, key and bend are sources anywhere a number is', () => {
    const { store, result } = parse(lines(
      'lowpass tone', '  frequency 800', '    modulation key * 0.5',
      'oscillator a', '  filter tone', '  attack 200', '    modulation velocity * -0.5',
      '  pitch 0', '    modulation bend * 2',
    ));
    clean(result);
    expect(store.getComponent('tone').attributes.frequency.modulation).toMatchObject({ value: 'key', componentType: 'key', amount: 0.5 });
    expect(store.getComponent('a').attributes.attack.modulation).toMatchObject({ value: 'velocity', amount: -0.5 });
  });

  it('an amount can be a variable or an expression of them', () => {
    const { store, result } = parse(lines(
      'variable wobble = 0.5 [0, 1]',
      'oscillator a', '  pitch 0', '    modulation vib * wobble',
      '  detune 0', '    modulation vib * wobble / 2',
      'lfo vib', '  rate 5',
    ));
    clean(result);
    const attrs = store.getComponent('a').attributes;
    expect(attrs.pitch.modulation.amount).toEqual({ type: 'variable_ref', value: 'wobble' });
    expect(attrs.detune.modulation.amount).toEqual({ type: 'expression', value: 'wobble / 2' });
  });

  it('an unknown variable in an amount is an error on its line', () => {
    const { result } = parse(lines('oscillator a', '  pitch 0', '    modulation vib * nope', 'lfo vib'));
    expect(result.errors.map(e => e.line)).toEqual([3]);
    expect(result.errors[0].message).toMatch(/Unknown variable "nope"/);
  });

  it('a variable takes a modulation line', () => {
    const { store, result } = parse(lines(
      'variable cutoff = 800 [200, 4000]', '  modulation sweep',
      'lfo sweep', '  rate 0.5', '  depth 40',
      'lowpass tone', '  frequency cutoff',
      'master', '  filter tone',
    ));
    clean(result);
    expect(store.getVariableModulation('cutoff')).toMatchObject({ value: 'sweep', componentType: 'lfo' });
  });

  it('Format Document nests a variable\'s modulation two spaces under it', () => {
    expect(formatDocument('variable x = 1\nmodulation l\n')).toBe('variable x = 1\n  modulation l\n');
    expect(formatDocument('variable x = 1\n    modulation l\n')).toBe('variable x = 1\n  modulation l\n');
  });

  it('a modulation under a section\'s value for a variable points to the declaration', () => {
    const { result } = parse(lines('variable x = 1', 'key a', '  variable x = 2', '    modulation l', 'lfo l'));
    expect(result.errors.map(e => e.line)).toEqual([4]);
    expect(result.errors[0].message).toMatch(/variable's own line/);
  });

  it('a variable can scale a modulation but not be one', () => {
    const { result } = parse(lines('variable x = 1', 'oscillator a', '  pitch 0', '    modulation x'));
    expect(result.errors[0].message).toMatch(/a variable can't modulate.*modulation <lfo> \* x/);
  });

  it('an lfo can move another, and an envelope can fade a vibrato in', () => {
    const { result } = parse(lines(
      'lfo vib', '  rate 5', '    modulation slow', '  depth 0', '    modulation fade',
      'lfo slow', '  rate 0.2', '  depth 50',
      'envelope fade', '  attack 1500', '  depth 20',
      'oscillator a', '  pitch 0', '    modulation vib',
    ));
    clean(result);
  });

  it('loops are errors on the line that closes them', () => {
    const self = parse(lines('lfo l', '  rate 5', '    modulation l'));
    expect(self.result.errors.map(e => [e.line, e.message])).toEqual([[3, '"l" can\'t modulate itself']]);
    const pair = parse(lines('lfo a', '  rate 5', '    modulation b', 'lfo b', '  depth 5', '    modulation a'));
    expect(pair.result.errors.map(e => e.line)).toEqual([3, 6]);
    const viaVariable = parse(lines('variable r = 5', '  modulation a', 'lfo a', '  rate r'));
    expect(viaVariable.result.errors.map(e => e.line)).toEqual([2]);
  });

  it('velocity and key under master volume warn: there is no single note there', () => {
    const { result } = parse(lines('oscillator a', '  wave sine', 'master', '  volume 80', '    modulation velocity'));
    expect(result.errors).toEqual([]);
    expect(result.warnings.map(w => w.line)).toEqual([5]);
    expect(result.warnings[0].message).toMatch(/belongs to a note/);
  });

  it('velocity on master tempo is fine: it is read per note', () => {
    const { result } = parse(lines('oscillator a', '  wave sine', 'master', '  tempo 100', '    modulation velocity * 0.2'));
    clean(result);
  });

  it('a variable modulation that reaches an attribute that cannot move says so', () => {
    const { result } = parse(lines(
      'variable size = 1500', '  modulation l',
      'lfo l',
      'reverb room', '  decay size', '  mix 30',
      'master', '  effect room',
    ));
    expect(result.errors).toEqual([]);
    expect(result.warnings.map(w => w.line)).toEqual([2]);
    expect(result.warnings[0].message).toMatch(/decay on line 5 stays where it is/);
  });
});

describe('Inheritance: elements inherit unless set expressly', () => {
  it('a new key section writes no volume line (notes keep their level)', () => {
    expect(TRIGGER_SCHEMAS.key.attributes.volume.default).toBeUndefined();
    expect(TRIGGER_SCHEMAS.pad.attributes.volume.default).toBeUndefined();
  });

  it('a held key with no volume line plays its notes at full level', () => {
    const { engine } = setup(lines('oscillator a', '  wave sine', '  volume 60', 'key a', '  pitch 0'));
    const handle = engine.noteOn(60, { keyScope: 'key_a' });
    const [voice] = voicesOf(engine, handle);
    expect(voice._liveOscs[0].levelGain.gain.value).toBeCloseTo(0.6);
  });

  it('a master effect and filter named before they are declared resolve (pass 2)', () => {
    const doc = lines(
      'master', '  filter tone', '  effect echo',
      'oscillator a', '  wave sine',
      'lowpass tone', '  frequency 900',
      'delay echo', '  time 250', '    modulation l',
      'lfo l', '  rate 1',
    );
    const { engine, store, result } = setup(doc);
    clean(result);
    expect(store.getTriggerAttribute('master', 'filter')).toMatchObject({ type: 'component_ref', value: 'tone' });
    expect(store.getTriggerAttribute('master', 'effect')).toMatchObject({ type: 'component_ref', value: 'echo' });
    expect(engine.busProcessors.map(p => p.name)).toEqual(['tone', 'echo']);
    expect(engine.busProcessors[1].processor.modulators).toHaveLength(1);
  });
});

describe('Note-time evaluation', () => {
  const { store } = setup(lines(
    'lfo l', '  rate 1', '  depth 50',
    'envelope e', '  attack 100', '  decay 100', '  sustain 50', '  depth 80',
    'noise n', '  rate 2', '  depth 30',
  ));

  it('an lfo counts from the key press', () => {
    expect(sourceValue(store, 'l', null, { origin: 0, at: 0 })).toBeCloseTo(0);
    expect(sourceValue(store, 'l', null, { origin: 0, at: 0.25 })).toBeCloseTo(50);
    expect(sourceValue(store, 'l', null, { origin: 0, at: 0.75 })).toBeCloseTo(-50);
  });

  it('an envelope follows attack, decay and sustain', () => {
    expect(sourceValue(store, 'e', null, { origin: 0, at: 0.05 })).toBeCloseTo(40);
    expect(sourceValue(store, 'e', null, { origin: 0, at: 0.1 })).toBeCloseTo(80);
    expect(sourceValue(store, 'e', null, { origin: 0, at: 1 })).toBeCloseTo(40);
  });

  it('noise stays within its depth', () => {
    for (let t = 0; t < 5; t += 0.1) {
      expect(Math.abs(sourceValue(store, 'n', null, { origin: 0, at: t, seed: 0.3 }))).toBeLessThanOrEqual(30);
    }
  });

  it('velocity, key and bend count as depth 100', () => {
    expect(sourceValue(store, 'velocity', null, { velocity: 127 })).toBeCloseTo(100);
    expect(sourceValue(store, 'key', null, { midi: 72 })).toBeCloseTo(100);
    expect(sourceValue(store, 'key', null, { midi: 48 })).toBeCloseTo(-100);
    expect(sourceValue(store, 'bend', null, { bend: -0.5 })).toBeCloseTo(-50);
  });

  it('units: a % of the value, own units, whole steps', () => {
    expect(deltaFor('percentage', 50, 200)).toBe(100);
    expect(deltaFor('absolute', 50, 200)).toBe(50);
    expect(deltaFor('steps', 100, 1)).toBe(1);
  });

  it('a note-time value stays in the attribute\'s range', () => {
    const schema = TRIGGER_SCHEMAS.play.attributes.gate;
    const raw = { value: 80, modulation: { type: 'component_ref', value: 'velocity', componentType: 'velocity', amount: 1 } };
    expect(controlValue(store, raw, schema, null, 80, { velocity: 127 })).toBe(100);
  });
});

describe('Arpeggio, strum and bass follow their modulations', () => {
  const stepTimes = (transport, n) => {
    const times = [];
    for (let i = 0; i < n; i++) times.push(transport.fireNext().when);
    return times;
  };

  it('an lfo on the arpeggio rate changes the step length as it plays', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'master', '  chord major', '  tempo 120',
      'play', '  mode arp', '  rate 1/8', '    modulation speed',
      'lfo speed', '  rate 0.5', '  depth 50',
    );
    const { engine, transport, result } = setup(doc);
    clean(result);
    engine.noteOn(60);
    const times = [0, ...stepTimes(transport, 8)];
    const steps = times.slice(1).map((t, i) => t - times[i]);
    // Steady would be 0.25 s every step; the lfo stretches them
    expect(Math.max(...steps) - Math.min(...steps)).toBeGreaterThan(0.05);
    expect(steps[0]).toBeCloseTo(0.25); // the lfo starts at 0
  });

  it('velocity on the rate: a harder press plays a faster arpeggio', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'master', '  chord major', '  tempo 120',
      'play', '  mode arp', '  rate 1/8', '    modulation velocity * -0.5',
    );
    const soft = setup(doc);
    soft.engine.noteOn(60, { velocity: 0 });
    const hard = setup(doc);
    hard.engine.noteOn(60, { velocity: 127 });
    expect(soft.transport.queue[0].when).toBeCloseTo(0.25);
    expect(hard.transport.queue[0].when).toBeCloseTo(0.125);
  });

  it('gate and octaves are read at every step', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'master', '  tempo 120',
      'play', '  mode arp', '  rate 1/8', '  octaves 1', '    modulation velocity * 2', '  gate 50',
      '    modulation velocity * -0.4',
    );
    const { engine, transport, ctx } = setup(doc);
    const handle = engine.noteOn(60, { velocity: 127 });
    stepTimes(transport, 3);
    const freqs = voicesOf(engine, handle).map(v => v.frequency);
    // octaves 1 + 2: the single note climbs through three octaves
    expect(new Set(freqs.map(f => Math.round(f))).size).toBe(3);
    // gate 50 - 40 = 10% of the step
    const voice = voicesOf(engine, handle)[0];
    expect(voice.releaseAt).toBeCloseTo(0.025);
    void ctx;
  });

  it('velocity on the strum time spreads a soft chord wider', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'master', '  chord major',
      'play', '  mode strum', '  strum 40', '    modulation velocity * -0.5',
    );
    const { engine } = setup(doc);
    const soft = engine.noteOn(60, { velocity: 0 });
    const hard = engine.noteOn(64, { velocity: 127 });
    const starts = (h) => voicesOf(engine, h).map(v => v.startTime);
    expect(starts(soft)[2]).toBeCloseTo(0.08);
    expect(starts(hard)[2]).toBeCloseTo(0.04);
  });

  it('bass rhythm and octave take modulation', () => {
    const doc = lines(
      'oscillator b', '  wave sine', '  part bass', 'master', '  tempo 120',
      'bass', '  mode root', '  octave -1', '    modulation velocity * -1', '  rhythm 1/4', '    modulation velocity * -0.5',
    );
    const { engine, transport, result } = setup(doc);
    clean(result);
    const handle = engine.noteOn(60, { velocity: 127 });
    expect(transport.queue[0].when).toBeCloseTo(0.25); // half of a 1/4 bar at 120
    const voice = voicesOf(engine, handle).find(v => v.part === 'bass');
    expect(voice.frequency).toBeCloseTo(440 * Math.pow(2, (36 - 69) / 12)); // two octaves down
  });

  it('master tempo with a modulation moves the arpeggio', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'master', '  tempo 100', '    modulation velocity',
      'play', '  mode arp', '  rate 1/4',
    );
    const { engine, transport } = setup(doc);
    engine.noteOn(60, { velocity: 127 });
    expect(transport.queue[0].when).toBeCloseTo(240 / 200 / 4); // tempo doubled
  });
});

describe('Envelope times and octave, read as the note starts', () => {
  it('velocity shortens an oscillator attack', () => {
    const doc = lines('oscillator a', '  wave sine', '  attack 400', '    modulation velocity * -50');
    const { engine } = setup(doc);
    const soft = voicesOf(engine, engine.noteOn(60, { velocity: 0 }))[0];
    const hard = voicesOf(engine, engine.noteOn(62, { velocity: 127 }))[0];
    expect(soft.oscillators[0].tracker.valueAt(0.4)).toBeCloseTo(1);
    expect(soft.oscillators[0].tracker.valueAt(0.2)).toBeCloseTo(0.5);
    expect(hard.oscillators[0].tracker.valueAt(0.2)).toBeCloseTo(1);
  });

  it('a master envelope modulation is inherited with the line', () => {
    const doc = lines('oscillator a', '  wave sine', 'master', '  release 1000', '    modulation key * 0.5');
    const { store } = setup(doc);
    const osc = store.getComponent('a');
    expect(envelopeOf(store, osc, null, { midi: 72 }).release).toBeCloseTo(1.5);
    expect(envelopeOf(store, osc, null, { midi: 60 }).release).toBeCloseTo(1);
    expect(envelopeOf(store, osc, null).release).toBeCloseTo(1); // no note: as written
  });

  it('an envelope component reads its own times as the note starts', () => {
    const doc = lines(
      'oscillator a', '  wave sine', '  volume 50', '    modulation swell',
      'envelope swell', '  attack 1000', '    modulation velocity * -0.9', '  depth 50',
    );
    const { engine, ctx } = setup(doc);
    engine.noteOn(60, { velocity: 127 });
    const shape = ctx.nodesOf('constant').find(n => n.offset.events.some(e => e[0] === 'ramp'));
    const peak = shape.offset.events.find(e => e[0] === 'ramp' && e[1] === 1);
    expect(peak[2]).toBeCloseTo(0.1);
  });

  it('octave takes velocity, rounded to whole octaves', () => {
    const doc = lines('oscillator a', '  wave sine', '  octave 0', '    modulation velocity');
    const { engine } = setup(doc);
    const hard = voicesOf(engine, engine.noteOn(60, { velocity: 127 }))[0];
    expect(hard.oscillators[0].osc.frequency.value).toBeCloseTo(2 * 261.6256, 2);
  });
});

describe('Live wiring: AudioParam connections, never jumps', () => {
  it('an lfo moves another lfo\'s rate', () => {
    const doc = lines(
      'oscillator a', '  wave sine', '  pitch 0', '    modulation vib',
      'lfo vib', '  rate 5', '    modulation slow', '  depth 10',
      'lfo slow', '  rate 0.2', '  depth 50',
    );
    const { engine, ctx } = setup(doc);
    engine.noteOn(60);
    const [vib, slow] = ctx.nodesOf('oscillator').filter(o => o.frequency.value === 5 || o.frequency.value === 0.2)
      .sort((a, b) => b.frequency.value - a.frequency.value);
    const [depthGain] = feeders(ctx, vib.frequency);
    expect(slow.connections).toContain(depthGain);
    expect(depthGain.gain.value).toBeCloseTo(2.5); // 50% of 5 Hz
  });

  it('an envelope fades a vibrato in through its depth', () => {
    const doc = lines(
      'oscillator a', '  wave sine', '  pitch 0', '    modulation vib',
      'lfo vib', '  rate 5', '  depth 0', '    modulation fade',
      'envelope fade', '  attack 1000', '  depth 20',
    );
    const { engine, ctx } = setup(doc);
    const handle = engine.noteOn(60);
    const osc = voicesOf(engine, handle)[0].oscillators[0].osc;
    const vibGain = feeders(ctx, osc.detune).find(n => n.kind === 'gain');
    expect(vibGain.gain.value).toBe(0); // depth 0 as written
    const [fadeGain] = feeders(ctx, vibGain.gain);
    expect(fadeGain.gain.value).toBeCloseTo(20); // 20 cents at the envelope's peak
    const shape = ctx.nodesOf('constant').find(n => n.connections.includes(fadeGain));
    expect(shape).toBeTruthy();
  });

  it.each(['power', '(99)'])('keeps the delay feedback cap on live edits to %s', expression => {
    const doc = (limiter, value) => lines('variable power = ' + value + ' [0, 100]',
      'delay echo', '  feedback ' + expression, '  time 8000',
      'master', '  effect echo', '  limiter ' + limiter);
    const { engine, reparse, result } = setup(doc('off', 100));
    expect(result.errors).toEqual([]);
    const params = () => engine.busProcessors[0].processor.params;
    expect(params().feedback.value).toBe(0.95);
    reparse(doc('off', 100));
    expect(params().feedback.lastTarget).toBe(0.95);
    expect(params().time.lastTarget).toBe(8);
    reparse(doc('on', 100));
    expect(params().feedback.value).toBe(expression === 'power' ? 1 : 0.99);
    reparse(doc('on', 80));
    expect(params().feedback.lastTarget).toBe(expression === 'power' ? 0.8 : 0.99);
    reparse(doc('off', 100));
    expect(params().feedback.lastTarget).toBe(0.95);
  });

  it('effect settings take modulation: delay, pan, reverb mix, distortion amount', () => {
    const doc = lines(
      'oscillator a', '  wave sine',
      'delay echo', '  time 300', '    modulation l', '  feedback 50', '    modulation l', '  mix 40', '    modulation l',
      'pan wide', '  position 0', '    modulation l',
      'reverb room', '  mix 30', '    modulation l',
      'distortion grit', '  amount 30', '    modulation l',
      'lfo l', '  rate 1', '  depth 50',
      'master', '  effect echo',
    );
    const { result, ctx } = setup(doc);
    expect(result.errors).toEqual([]);
    const delay = ctx.nodesOf('delay')[0];
    expect(feeders(ctx, delay.delayTime)[0].gain.value).toBeCloseTo(0.15); // 50% of 300 ms, in seconds
    // Feedback goes through a clamp, so a moving feedback never runs away
    const clamp = ctx.nodesOf('waveshaper').find(n => n.curve && n.curve[n.curve.length - 1] === Math.fround(0.95));
    expect(clamp).toBeTruthy();
    const fbSource = ctx.nodesOf('constant').find(n => n.connections.includes(clamp));
    expect(fbSource.offset.value).toBeCloseTo(0.5);
    expect(feeders(ctx, fbSource.offset)[0].gain.value).toBeCloseTo(0.5); // 50 points
    // Mix moves wet up and dry down together
    const wetDry = ctx.nodesOf('gain').filter(g => g.gain.value === 0.4 || g.gain.value === 0.6);
    expect(wetDry.length).toBeGreaterThanOrEqual(2);
  });

  it('pan position with an lfo is auto-pan', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'pan wide', '  position 0', '    modulation l',
      'lfo l', '  rate 0.5', '  depth 80', 'master', '  effect wide',
    );
    const { ctx, result } = setup(doc);
    clean(result);
    const panner = ctx.nodesOf('panner')[0];
    expect(feeders(ctx, panner.pan)[0].gain.value).toBeCloseTo(0.8);
  });

  it('distortion amount drives the curve through a gain (the curve stays)', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'distortion grit', '  amount 30', '    modulation l',
      'lfo l', '  depth 50', 'master', '  effect grit',
    );
    const { ctx, result } = setup(doc);
    clean(result);
    const shaper = ctx.nodesOf('waveshaper')[0];
    const drive = feeders(ctx, shaper)[0];
    expect(drive.gain.value).toBe(1);
    expect(feeders(ctx, drive.gain)[0].gain.value).toBeCloseTo(0.5);
  });

  it('reverb mix fans out: wet up, dry down (an inverted copy)', () => {
    const doc = lines(
      'oscillator a', '  wave sine', 'reverb room', '  mix 30', '    modulation l',
      'lfo l', '  depth 20', 'master', '  effect room',
    );
    const { ctx, result } = setup(doc);
    clean(result);
    const invert = ctx.nodesOf('gain').find(g => g.gain.value === -1);
    expect(invert).toBeTruthy();
  });

  it('key makes higher notes brighter: a per-note filter follows the key', () => {
    const doc = lines(
      'oscillator a', '  wave sawtooth', '  filter tone',
      'lowpass tone', '  frequency 1000', '    modulation key * 0.5',
    );
    const { engine, ctx, result } = setup(doc);
    clean(result);
    engine.noteOn(72);
    const keySource = ctx.nodesOf('constant').find(n => n.offset.value === 1);
    expect(keySource).toBeTruthy();
    const [gain] = keySource.connections;
    expect(gain.gain.value).toBeCloseTo(500); // depth 100 x 0.5 = 50% of 1000 Hz per octave
    expect(gain.connections[0]).toBe(ctx.nodesOf('biquad')[0].frequency);
  });

  it('bend feeds a modulation from the shared wheel and lets go when the note ends', () => {
    const doc = lines('oscillator a', '  wave sine', '  volume 50', '    modulation bend * 0.5');
    const { engine, ctx } = setup(doc);
    const handle = engine.noteOn(60);
    const wheel = engine.bendPosition;
    expect(wheel.connections).toHaveLength(1);
    const [gain] = wheel.connections;
    expect(gain.gain.value).toBeCloseTo(0.5);
    engine.setBend(1);
    expect(wheel.offset.lastTarget).toBe(1);
    const [voice] = voicesOf(engine, handle);
    voice._reap();
    expect(wheel.connections).toHaveLength(0);
    expect(wheel.disconnected).toBe(false); // the wheel itself plays on
    void ctx;
  });

  it('a variable\'s modulation moves every attribute that uses it', () => {
    const doc = lines(
      'variable level = 50', '  modulation trem',
      'lfo trem', '  rate 4', '  depth 20',
      'oscillator a', '  wave sine', '  volume level',
      'oscillator b', '  wave sine', '  volume level / 2',
    );
    const { engine, result } = setup(doc);
    clean(result);
    const handle = engine.noteOn(60);
    const voice = voicesOf(engine, handle)[0];
    expect(voice.modulators).toHaveLength(2);
  });

  it('an amount that is a variable follows the variable smoothly', () => {
    const doc = (w) => lines(
      `variable wobble = ${w}`,
      'oscillator a', '  wave sine', '  pitch 0', '    modulation vib * wobble',
      'lfo vib', '  rate 5', '  depth 10',
    );
    const { engine, ctx, reparse } = setup(doc(1));
    const handle = engine.noteOn(60);
    const osc = voicesOf(engine, handle)[0].oscillators[0].osc;
    const vibGain = feeders(ctx, osc.detune).find(n => n.kind === 'gain');
    expect(vibGain.gain.value).toBeCloseTo(10);
    reparse(doc(3));
    // A glide (setTargetAtTime), never a step
    expect(vibGain.gain.events.at(-1)[0]).toBe('target');
    expect(vibGain.gain.lastTarget).toBeCloseTo(30);
  });

  it('a modulation loop the parser reports still builds without recursing', () => {
    const doc = lines(
      'oscillator a', '  wave sine', '  pitch 0', '    modulation p',
      'lfo p', '  rate 5', '    modulation q', 'lfo q', '  rate 1', '    modulation p',
    );
    const { engine, result } = setup(doc);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(() => engine.noteOn(60)).not.toThrow();
  });

  it('velocity on master volume builds no tremolo source (warned in the editor)', () => {
    const doc = lines('oscillator a', '  wave sine', 'master', '  volume 80', '    modulation velocity');
    const { engine } = setup(doc);
    expect(engine._chain.modulators).toHaveLength(0);
  });
});
