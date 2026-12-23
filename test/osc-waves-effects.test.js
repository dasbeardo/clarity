/**
 * Custom wave shapes (CL-53): wave pulse with duty, wave harmonics, wave
 * shape <formula of x>. Effects on an oscillator (CL-56): `effect` under
 * an oscillator, per note, with a delay or reverb shared by its notes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { ExpressionEvaluator } from '../src/dsl/expression.js';
import { readWave, shapeCoefficients, pulseCoefficients, waveCoefficients } from '../src/dsl/wave-shape.js';
import { AudioEngine } from '../src/engine/engine.js';
import { Voice } from '../src/engine/voice.js';
import { SynthVoice } from '../src/engine/synth-voice.js';
import { buildPatch } from '../src/engine/synth-patch.js';
import { encodePatch } from '../src/engine/dsp/patch-format.js';
import { _sharedChains } from '../src/engine/osc-effects.js';
import { _markLoaded, _setChosen } from '../src/engine/dsp/next.js';
import { fakeContext, manualTransport, installFakeWorklet } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };
const lines = (...l) => l.join('\n');
const GIBBS = 1.178979744;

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

function setup(doc, { engine = 'classic' } = {}) {
  _setChosen(engine);
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  if (engine !== 'classic') _markLoaded(ctx);
  const audio = new AudioEngine(ctx, store);
  audio.setTransport(manualTransport(ctx));
  audio.applySnapshot();
  const reparse = (text) => {
    const r = parser.parse(text);
    audio.applySnapshot();
    return r;
  };
  return { ctx, engine: audio, store, result, reparse };
}

const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);
const patchFor = (engine, store) => buildPatch({
  store, components: engine._componentsForNote('note_c4', null).components, scopeKey: 'note_c4', env: { velocity: 127, midi: 60 },
});

/** Every node reachable downstream of `from` */
function downstream(from) {
  const seen = new Set();
  const walk = (n) => {
    if (!n || seen.has(n)) return;
    seen.add(n);
    for (const c of n.connections || []) walk(c);
  };
  walk(from);
  return seen;
}

describe('formulas: sin, cos, abs, pow, pi', () => {
  it('evaluates functions and constants, still without eval', () => {
    const ev = (s, vars = {}) => ExpressionEvaluator.evaluate(s, (n) => vars[n]);
    expect(ev('sin(pi / 2)')).toBeCloseTo(1, 12);
    expect(ev('cos(0) + abs(-2)')).toBe(3);
    expect(ev('pow(2, 10)')).toBe(1024);
    expect(ev('2 * pow(x, 2)', { x: 3 })).toBe(18);
    expect(ev('pow(2)')).toBeNull(); // pow takes two
    expect(ExpressionEvaluator.check('sin(x) + 0.3 * sin(3 * x)').variables).toEqual(['x']);
  });

  it('compiles a formula of x for many calls', () => {
    const f = ExpressionEvaluator.compile('sin(x) + 0.3 * sin(3 * x)');
    expect(f(Math.PI / 2)).toBeCloseTo(1 - 0.3, 12);
    expect(ExpressionEvaluator.compile('sin(y)')).toBeNull();
  });
});

describe('wave values', () => {
  it('reads the plain waves, pulse, harmonics and shape', () => {
    expect(readWave('sawtooth')).toEqual({ kind: 'plain', type: 'sawtooth' });
    expect(readWave('pulse')).toEqual({ kind: 'pulse' });
    expect(readWave('harmonics 1 0.5 0.33')).toEqual({ kind: 'harmonics', amps: [1, 0.5, 0.33] });
    expect(readWave('shape sin(x) + 0.3 * sin(3 * x)')).toEqual({ kind: 'shape', formula: 'sin(x) + 0.3 * sin(3 * x)' });
    expect(readWave('shape sin(y)').error).toMatch(/x alone/);
    expect(readWave('harmonics 1 loud').error).toMatch(/numbers/);
    expect(readWave('wobble').error).toMatch(/pulse/);
  });

  it('parses in the document; a bad one is an error on its line', () => {
    const ok = setup(lines('oscillator a', '  wave shape sin(x) + 0.3 * sin(3 * x)',
      'oscillator b', '  wave harmonics 1 0.5 0.33', 'oscillator c', '  wave pulse', '  duty 30'));
    expect(ok.result.errors).toEqual([]);
    expect(ok.result.warnings).toEqual([]);
    const bad = setup(lines('oscillator a', '  wave shape sin(t)'));
    expect(bad.result.errors).toHaveLength(1);
    expect(bad.result.errors[0].message ?? bad.result.errors[0]).toMatch(/formula of x/);
  });

  it('a shape becomes its harmonics: sin(x) + 0.3 sin(3x)', () => {
    const { real, imag } = shapeCoefficients('sin(x) + 0.3 * sin(3 * x)');
    expect(imag[1]).toBeCloseTo(1, 6);
    expect(imag[3]).toBeCloseTo(0.3, 6);
    expect(imag[2]).toBeCloseTo(0, 6);
    expect(Math.max(...real.map(Math.abs))).toBeLessThan(1e-6);
    // cos(x) lands on the real side
    expect(shapeCoefficients('cos(2 * x)').real[2]).toBeCloseTo(1, 6);
  });

  it('a pulse of 50 is the browser\'s square; others are scaled the same way', () => {
    const { real, imag, normalize } = pulseCoefficients(50);
    expect(normalize).toBe(false);
    expect(imag[1]).toBeCloseTo(4 / Math.PI / GIBBS, 6);
    expect(imag[2]).toBeCloseTo(0, 6);
    expect(imag[3]).toBeCloseTo(4 / (3 * Math.PI) / GIBBS, 6);
    expect(Math.max(...real.map(Math.abs))).toBeLessThan(1e-6);
    const narrow = pulseCoefficients(25);
    expect(narrow.real[1]).toBeCloseTo(2 / Math.PI / GIBBS, 6);
    expect(waveCoefficients(readWave('harmonics 1 0.5')).imag[2]).toBe(0.5);
  });
});

describe('custom waves on the browser engine', () => {
  for (const which of ['classic', 'new']) {
    it(`shape, harmonics and pulse play a PeriodicWave (${which})`, () => {
      const { engine, ctx, result } = setup(lines(
        'oscillator a', '  wave shape sin(x) + 0.3 * sin(3 * x)',
        'oscillator b', '  wave harmonics 1 0.5',
        'oscillator c', '  wave pulse', '  duty 25',
        'oscillator d', '  wave sawtooth',
      ), { engine: which });
      expect(result.errors).toEqual([]);
      engine.noteOn(60);
      const oscs = ctx.nodesOf('oscillator');
      expect(oscs.map(o => o.type)).toEqual(['custom', 'custom', 'custom', 'sawtooth']);
      expect(oscs[0].periodicWave.options.disableNormalization).toBe(false);
      expect(oscs[0].periodicWave.imag[3]).toBeCloseTo(0.3, 6);
      expect(oscs[2].periodicWave.real[1]).toBeCloseTo(2 / Math.PI / GIBBS, 6);
      expect(oscs[2].periodicWave.options.disableNormalization).toBe(true);
    });
  }

  it('a shape is worked out once for every note', () => {
    const { engine, ctx } = setup(lines('oscillator a', '  wave shape abs(sin(x))'));
    engine.noteOn(60);
    engine.noteOn(64);
    const [a, b] = ctx.nodesOf('oscillator');
    expect(a.periodicWave).toBe(b.periodicWave);
  });

  it('a typed duty reshapes a held pulse', () => {
    const { engine, ctx, reparse } = setup(lines('oscillator a', '  wave pulse', '  duty 50'));
    engine.noteOn(60);
    const [osc] = ctx.nodesOf('oscillator');
    expect(osc.periodicWave.real[1]).toBeCloseTo(0, 6);
    reparse(lines('oscillator a', '  wave pulse', '  duty 25'));
    expect(osc.periodicWave.real[1]).toBeCloseTo(2 / Math.PI / GIBBS, 6);
  });
});

describe('custom waves on the synth engine', () => {
  it('a pulse plays in the synth, its duty and its modulation going with it', () => {
    const { engine, store } = setup(lines('oscillator a', '  wave pulse', '  duty 30', '    modulation pwm',
      'lfo pwm', '  rate 0.5', '  depth 20'), { engine: 'synth' });
    expect(voicesOf(engine, engine.noteOn(60))[0]).toBeInstanceOf(SynthVoice);
    const { patch } = patchFor(engine, store);
    expect(patch.oscillators[0]).toMatchObject({ wave: 'pulse', duty: 30 });
    expect(patch.routes).toContainEqual(expect.objectContaining({ target: { oscillator: 0, param: 'duty' }, unit: 'absolute' }));
    const data = encodePatch(patch);
    expect(data[8]).toBe(4); // pulse
    expect(data[8 + 14]).toBe(30); // its duty
    expect(data[8 + 16 + 8 + 3]).toBe(6); // the route's param: duty
  });

  it('harmonics and shapes are played by browser nodes', () => {
    for (const wave of ['harmonics 1 0.5', 'shape sin(x)']) {
      const { engine } = setup(lines('oscillator a', `  wave ${wave}`), { engine: 'synth' });
      expect(voicesOf(engine, engine.noteOn(60))[0], wave).toBeInstanceOf(Voice);
    }
  });
});

describe('effects on an oscillator', () => {
  const DOC = lines(
    'oscillator a', '  wave sawtooth', '  effect grit',
    'oscillator b', '  wave sine',
    'distortion grit', '  amount 60',
  );

  it('parses, one name or several, in order', () => {
    const { store, result } = setup(lines('oscillator a', '  effect grit wide', '  effect room',
      'distortion grit', 'pan wide', 'reverb room'));
    expect(result.errors).toEqual([]);
    expect(store.getComponent('a').attributes.effect.value.map(r => r.value)).toEqual(['grit', 'wide', 'room']);
    const bad = setup(lines('oscillator a', '  effect wob', 'lfo wob'));
    expect(bad.result.errors).toHaveLength(1);
  });

  for (const which of ['classic', 'new']) {
    it(`oscillator a distorted, b left clean (${which})`, () => {
      const { engine, ctx, result } = setup(DOC, { engine: which });
      expect(result.errors).toEqual([]);
      voicesOf(engine, engine.noteOn(60));
      const [a, b] = ctx.nodesOf('oscillator');
      const shaperKinds = (osc) => [...downstream(osc)].filter(n => n.kind === 'waveshaper' || String(n.kind).startsWith('worklet'));
      expect(shaperKinds(a).length).toBeGreaterThan(shaperKinds(b).length);
    });
  }

  it.each([true, false])('updates feedback on a ringing delay when limiter changes, modulated %s', moving => {
    const doc = limiter => lines('oscillator a', '  effect echo', 'delay echo', '  feedback 100',
      ...(moving ? ['    modulation l', 'lfo l', '  rate 2', '  depth 50'] : []),
      'master', '  limiter ' + limiter);
    const { engine, ctx, result, reparse } = setup(doc('on'));
    expect(result.errors).toEqual([]);
    const handle = engine.noteOn(60);
    const [chain] = _sharedChains(ctx).values();
    const [delay] = chain.processors;
    const feedback = delay.params.feedback;
    const curve = () => delay.nodes.find(n => n.kind === 'waveshaper').curve.at(-1);
    expect(feedback.value).toBe(1);
    if (moving) expect(curve()).toBe(1);
    engine.noteOff(handle);
    ctx.currentTime = 2;
    reparse(doc('off'));
    expect(feedback.lastTarget).toBe(0.95);
    if (moving) expect(curve()).toBeCloseTo(0.95);
    reparse(doc('on'));
    expect(feedback.lastTarget).toBe(1);
    if (moving) expect(curve()).toBe(1);
    expect(ctx.nodesOf('delay')).toHaveLength(1);
    delay.dispose();
    reparse(doc('off'));
    expect(feedback.lastTarget).toBe(1); // no stale subscription
  });

  it('a delay on an oscillator is one, shared by every note', () => {
    const { engine, ctx, result } = setup(lines('oscillator a', '  effect echo', 'oscillator b', 'delay echo', '  time 250'));
    expect(result.errors).toEqual([]);
    engine.noteOn(60);
    engine.noteOn(64);
    engine.noteOn(67);
    expect(ctx.nodesOf('delay')).toHaveLength(1);
    const chains = [..._sharedChains(ctx).values()];
    expect(chains).toHaveLength(1);
    expect(chains[0].users.size).toBe(3);
    // Each note of a reaches it; b's notes don't
    const [a1, b1] = ctx.nodesOf('oscillator');
    expect(downstream(a1).has(chains[0].input)).toBe(true);
    expect(downstream(b1).has(chains[0].input)).toBe(false);
  });

  it('an oscillator with effects is played by browser nodes on the synth engine', () => {
    const { engine, store } = setup(DOC, { engine: 'synth' });
    expect(patchFor(engine, store)).toBeNull();
    expect(voicesOf(engine, engine.noteOn(60))[0]).toBeInstanceOf(Voice);
  });

  it('nothing is inherited: no effect line, no effects', () => {
    const { engine, ctx } = setup(lines('oscillator a', 'master', '  effect grit', 'distortion grit'));
    engine.noteOn(60);
    const [a] = ctx.nodesOf('oscillator');
    // The master's distortion is on the bus, not built per note
    expect(engine.voices.size).toBe(1);
    expect([...downstream(a)].filter(n => n.kind === 'waveshaper').length).toBeLessThanOrEqual(1);
  });
});
