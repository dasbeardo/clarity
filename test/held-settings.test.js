import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { envelopeOf, balanceGain } from '../src/engine/voice.js';
import { PRESETS } from '../src/presets.js';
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
  // Re-parse in place, as the app does on every edit
  const reparse = (text) => {
    const r = parser.parse(text);
    engine.applySnapshot();
    return r;
  };
  return { store, ctx, engine, transport, result, reparse };
}

const lines = (...l) => l.join('\n');
const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);
// ---------------------------------------------------------------------------
// A held pad or key switches its variables on for what is sounding (Nick, Dec 21)
// ---------------------------------------------------------------------------

describe('Held pads switch settings', () => {
  const doc = lines('variable vib_depth = 0 [0, 60]', 'oscillator a', '  wave sine', '  pitch 0', '    modulation vib',
    'lfo vib', '  rate 5', '  depth vib_depth', 'pad 1', '  variable vib_depth = 40', 'key f', '  variable vib_depth = 20');
  const depthOf = (ctx, lfo) => ctx.nodesOf('gain').find(g => lfo.connections.includes(g)).gain;

  it('a note already sounding gets the vibrato while the pad is held, and loses it when let go', () => {
    const { engine, ctx, store } = setup(doc);
    engine.noteOn(60);
    const lfo = ctx.nodesOf('oscillator')[1];
    const depth = depthOf(ctx, lfo);
    expect(depth.value).toBe(0);
    store.setHeldScopes(['pad_1']);
    engine.applySnapshot();
    expect(depth.lastTarget).toBe(40);
    depth.value = 40; // where the browser has taken it by now
    store.setHeldScopes([]);
    engine.applySnapshot();
    expect(depth.lastTarget).toBe(0);
  });

  it('the last pad or key pressed wins', () => {
    const { store } = setup(doc);
    store.setHeldScopes(['pad_1', 'key_f']);
    expect(store.heldVariable('vib_depth')).toBe(20);
    store.setHeldScopes(['key_f', 'pad_1']);
    expect(store.heldVariable('vib_depth')).toBe(40);
    expect(store.heldVariable('nothing')).toBeUndefined();
  });

  it('a key that only sets a variable or holds a component counts as held, not as a note', () => {
    const { store } = setup(lines(doc.join ? doc.join('\n') : doc, 'key g', '  delay echo', '    time 300', 'key h', '  chord minor'));
    expect(store.holdsSettings('key_f')).toBe(true);
    expect(store.holdsSettings('key_g')).toBe(true);
    expect(store.holdsSettings('key_h')).toBe(false);
  });

  it('the text keeps its own value: a held pad changes only what sounds', () => {
    const { store } = setup(doc);
    store.setHeldScopes(['pad_1']);
    expect(store.getVariableMetadata('vib_depth').value).toBe(0);
  });
});
