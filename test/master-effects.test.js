// Master takes several filters and effects, in the order they're heard: names on one
// line, or one `effect` line each (Nick, Dec 20)
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EditorState } from '@codemirror/state';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { attachToMaster } from '../src/editor/component-drop.js';
import { fakeContext, manualTransport } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const EFFECTS = ['delay echo', '  time 300', 'reverb room', '  mix 20', 'distortion grit', '  amount 30'];
const doc = (...master) => [...EFFECTS, 'oscillator a', '  wave sine', 'master', '  volume 80', ...master].join('\n');

function setup(text) {
  const store = new InstanceStore();
  const result = new Parser(SCHEMAS, store).parse(text);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store);
  engine.setTransport(manualTransport(ctx));
  return { store, result, engine };
}
const chainNames = (engine) => engine._chain.processors.map(p => p.name).filter(Boolean);
const names = (value) => (Array.isArray(value) ? value : [value]).map(v => v?.value);

describe('Several effects on master', () => {
  it('read in order from one line', () => {
    const { store, result, engine } = setup(doc('  effect echo room grit'));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(names(store.getTriggerAttribute('master', 'effect'))).toEqual(['echo', 'room', 'grit']);
    expect(chainNames(engine)).toEqual(['echo', 'room', 'grit']);
  });

  it('read in order from separate lines, with no "replaces" warning', () => {
    const { result, engine } = setup(doc('  effect grit', '  effect echo', '  effect room'));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(chainNames(engine)).toEqual(['grit', 'echo', 'room']);
  });

  it('take commas, and both forms together', () => {
    const { engine } = setup(doc('  effect room, echo', '  effect grit'));
    expect(chainNames(engine)).toEqual(['room', 'echo', 'grit']);
  });

  it('one effect is still a single reference', () => {
    const { store, engine } = setup(doc('  effect room'));
    expect(store.getTriggerAttribute('master', 'effect')).toMatchObject({ type: 'component_ref', value: 'room' });
    expect(chainNames(engine)).toEqual(['room']);
  });

  it('a wrong name is an error on its own; the others still play', () => {
    const { result, engine } = setup(doc('  effect echo nothing room'));
    expect(result.errors.map(e => e.message ?? e).join(' ')).toMatch(/nothing/);
    expect(chainNames(engine)).toEqual(['echo', 'room']);
  });

  it('dropping an effect on master adds it after the ones there', () => {
    const text = 'master\n  volume 80\n  effect echo\n';
    const r = attachToMaster(text, ['reverb hall', '  mix 30'], 'reverb');
    const out = EditorState.create({ doc: text }).update({ changes: r.changes }).state.doc.toString();
    expect(out).toBe('master\n  volume 80\n  effect echo\n  effect hall\n\nreverb hall\n  mix 30\n');
  });

  it('filters chain the same way, before the effects', () => {
    const text = ['lowpass warm', '  frequency 900', 'highpass thin', '  frequency 200', ...EFFECTS,
      'oscillator a', '  wave sine', 'master', '  filter warm thin', '  effect echo room grit'].join('\n');
    const { result, engine } = setup(text);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(chainNames(engine)).toEqual(['warm', 'thin', 'echo', 'room', 'grit']);
  });

  it('a filter dropped on master goes after the ones there', () => {
    const text = 'master\n  filter tone\n';
    const r = attachToMaster(text, ['highpass thin'], 'highpass');
    const out = EditorState.create({ doc: text }).update({ changes: r.changes }).state.doc.toString();
    expect(out.split('\n').filter(l => l.trim().startsWith('filter'))).toEqual(['  filter tone', '  filter thin']);
  });
});
