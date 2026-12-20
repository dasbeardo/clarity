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
import { bandOf, octavesToQ } from '../src/engine/band.js';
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
