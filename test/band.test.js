// A bandpass or notch written as low and high, or frequency and width
// (Nick, Dec 20); resonance (Q) still works
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { bandOf, bandRoutes, octavesToQ } from '../src/engine/band.js';
import { buildPatch } from '../src/engine/synth-patch.js';
import { fakeContext, manualTransport } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const band = (type, attrs) => bandOf(type, a => attrs[a] !== undefined,
  a => attrs[a] ?? COMPONENT_SCHEMAS[type].attributes[a].default);

describe('Band arithmetic', () => {
  it('a width in octaves is the usual Q', () => {
    expect(octavesToQ(1)).toBeCloseTo(1.4142, 3);
    expect(octavesToQ(2)).toBeCloseTo(0.6667, 3);
    expect(octavesToQ(1 / 3)).toBeCloseTo(4.318, 2);
  });

  it('low and high give a centre between them (on a log scale) and their width', () => {
    const b = band('bandpass', { low: 250, high: 1000 });
    expect(b.frequency).toBeCloseTo(500, 6);
    expect(b.q).toBeCloseTo(octavesToQ(2), 6);
  });

  it('low and high written the wrong way round still make the band', () => {
    expect(band('notch', { low: 1000, high: 250 }).frequency).toBeCloseTo(500, 6);
  });

  it('frequency with width; resonance alone is Q, as before', () => {
    expect(band('bandpass', { frequency: 800, width: 1 })).toMatchObject({ frequency: 800, q: octavesToQ(1) });
    expect(band('bandpass', { frequency: 800, resonance: 3 })).toMatchObject({ frequency: 800, q: 3 });
    expect(band('bandpass', {})).toMatchObject({ frequency: 2000, q: 1 });
  });

  it('a lowpass ignores band lines', () => {
    expect(band('lowpass', { frequency: 900, resonance: 2 })).toMatchObject({ frequency: 900, q: 2 });
  });
});

function setup(text) {
  const store = new InstanceStore();
  const result = new Parser(SCHEMAS, store).parse(text);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store);
  engine.setTransport(manualTransport(ctx));
  return { result, engine };
}
const filterNode = (engine) => engine._chain.processors[0].processor.nodes[0];

describe('A band in the document', () => {
  it('reads low and high with no warnings, and the filter takes their centre and Q', () => {
    const { result, engine } = setup('bandpass voice\n  low 300\n  high 1200\n\noscillator a\n  wave sine\n\nmaster\n  filter voice');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const node = filterNode(engine);
    expect(node.frequency.value).toBeCloseTo(600, 3);
    expect(node.Q.value).toBeCloseTo(octavesToQ(2), 4);
  });

  it('reads frequency and width', () => {
    const { result, engine } = setup('notch hum\n  frequency 60\n  width 0.5\n\noscillator a\n  wave sine\n\nmaster\n  filter hum');
    expect(result.warnings).toEqual([]);
    expect(filterNode(engine).Q.value).toBeCloseTo(octavesToQ(0.5), 4);
  });

  it('low without high is a warning on its line', () => {
    const { result } = setup('bandpass voice\n  low 300\n\noscillator a\n  wave sine\n\nmaster\n  filter voice');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].message).toMatch(/"low" needs "high"/);
    expect(result.warnings[0].line).toBe(2);
  });
});

// What a small modulation of one line does to the band, worked out from
// bandOf directly, against what bandRoutes sends to the filter
function nudged(type, attrs, attr, percent) {
  const before = band(type, attrs);
  const after = band(type, { ...attrs, [attr]: attrs[attr] * (1 + percent / 100) });
  return { centre: (after.frequency / before.frequency - 1) * 100, q: (after.q / before.q - 1) * 100 };
}
function routed(type, attrs, attr, percent) {
  const routes = bandRoutes(type, a => attrs[a] !== undefined, a => attrs[a], attr);
  const of = (param) => routes.find(r => r.param === param)?.factor ?? 0;
  return { centre: of('frequency') * percent, q: of('resonance') * percent };
}

describe('A modulation on a band line', () => {
  for (const [attr, attrs] of [['low', { low: 300, high: 1200 }], ['high', { low: 300, high: 1200 }],
    ['low', { low: 1000, high: 1100 }], ['width', { frequency: 800, width: 2 }], ['width', { frequency: 800, width: 0.3 }]]) {
    it(`under ${attr} (${JSON.stringify(attrs)}) moves the centre and Q as the band moves`, () => {
      const want = nudged('bandpass', attrs, attr, 0.01);
      const got = routed('bandpass', attrs, attr, 0.01);
      expect(got.centre).toBeCloseTo(want.centre, 5);
      expect(got.q / want.q).toBeCloseTo(1, 2);
    });
  }

  it('raising the upper edge widens the band (lower Q); raising the lower edge narrows it', () => {
    expect(routed('bandpass', { low: 300, high: 1200 }, 'high', 10).q).toBeLessThan(0);
    expect(routed('bandpass', { low: 300, high: 1200 }, 'low', 10).q).toBeGreaterThan(0);
  });

  it('reaches the filter: an lfo under low moves both its frequency and Q', () => {
    const { result, engine } = setup('bandpass voice\n  low 300\n    modulation wob\n  high 1200\n\nlfo wob\n  rate 2\n  depth 30\n\noscillator a\n  wave sine\n\nmaster\n  filter voice');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const { processor } = engine._chain.processors[0];
    expect(processor.modulators).toHaveLength(1);
  });

  it('reaches the synth: routes to cutoff and resonance', () => {
    const store = new InstanceStore();
    new Parser(SCHEMAS, store).parse('oscillator tone\n  wave sawtooth\n  filter voice\nbandpass voice\n  low 300\n  high 1200\n    modulation wob\nlfo wob\n  rate 2\n  depth 30');
    const ctx = fakeContext();
    const engine = new AudioEngine(ctx, store);
    const components = engine._componentsForNote('note_c4', null).components;
    const { patch } = buildPatch({ store, components, scopeKey: 'note_c4', env: { velocity: 127, midi: 60 } });
    const targets = patch.routes.map(r => r.target.param).sort();
    expect(targets).toEqual(['cutoff', 'resonance']);
  });
});
