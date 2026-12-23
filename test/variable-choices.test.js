/**
 * Variables with choices, and pads that cycle or set them (Nick, Dec 22,
 * CL-36): `variable pattern = up [up, updown, down]`, words or three or
 * more numbers; `cycles pattern` steps through them and wraps round;
 * `sets pattern updown` gives one value that stays.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { writeBackChange } from '../src/ui/write-back.js';

initializeChordValues();

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function parse(doc) {
  const store = new InstanceStore();
  const parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
  const result = parser.parse(doc);
  return { store, result, errors: result.errors || [], warnings: result.warnings || [] };
}
const lines = (...l) => l.join('\n');
const messages = (list) => list.map(e => e.message ?? String(e));

// Apply a tap the way app.js does: rewrite the variable's declaration line
function tap(doc, scope) {
  const { store } = parse(doc);
  let text = doc;
  for (const { name, value } of store.tapWrites(scope)) {
    const meta = store.getVariableMetadata(name);
    const all = text.split('\n');
    let from = 0;
    for (let i = 0; i < meta.lineNumber - 1; i++) from += all[i].length + 1;
    const lineText = all[meta.lineNumber - 1];
    const change = writeBackChange({ from, to: from + lineText.length, text: lineText }, 'variable', value);
    text = text.slice(0, change.from) + change.insert + text.slice(change.to);
  }
  return text;
}

const arp = lines(
  'variable pattern = up [up, updown, down]',
  'oscillator a',
  '  wave sine',
  'play',
  '  mode arp',
  '  direction pattern',
  'pad 1',
  '  cycles pattern',
  'pad 2',
  '  sets pattern down',
);

describe('A variable with choices', () => {
  it('holds a word, with its choices', () => {
    const { store, errors } = parse(arp);
    expect(errors).toEqual([]);
    const meta = store.getVariableMetadata('pattern');
    expect(meta.value).toBe('up');
    expect(meta.choices).toEqual(['up', 'updown', 'down']);
  });

  it('an attribute that takes words plays the word the variable holds', () => {
    const { store } = parse(arp);
    expect(store.getTriggerAttribute('play', 'direction')).toBe('up');
    expect(store.wordLinkOf('play', 'direction')).toBe('pattern');
    const { store: s2 } = parse(arp.replace('= up [', '= down ['));
    expect(s2.getTriggerAttribute('play', 'direction')).toBe('down');
  });

  it('a word that is not one of its choices is an error', () => {
    const { errors } = parse('variable pattern = sideways [up, down]');
    expect(messages(errors).join()).toMatch(/isn't one of its choices/);
  });

  it('numbers: three or more are presets; two stay a range', () => {
    const { store } = parse(lines('variable cutoff = 800 [400, 800, 2000]', 'variable depth = 10 [0, 60]'));
    expect(store.getVariableMetadata('cutoff')).toMatchObject({ value: 800, choices: [400, 800, 2000], min: null, max: null });
    expect(store.getVariableMetadata('depth')).toMatchObject({ value: 10, min: 0, max: 60, choices: null });
  });

  it('a number variable with presets drives a number as any variable does', () => {
    const { store, errors } = parse(lines('variable cutoff = 800 [400, 800, 2000]', 'lowpass f', '  cutoff cutoff'));
    expect(errors).toEqual([]);
    expect(store.resolveVariable('cutoff')).toBe(800);
  });

  it('words where a number belongs, or a number where words belong, say so', () => {
    const a = parse(lines('variable pattern = up [up, down]', 'oscillator a', '  volume pattern'));
    expect(messages(a.errors).join()).toMatch(/holds words/);
    const b = parse(lines('variable n = 3', 'play', '  mode arp', '  direction n'));
    expect(messages(b.errors).join()).toMatch(/holds a number/);
  });

  it('a word the attribute does not take is an error', () => {
    const { errors } = parse(lines('variable w = saw [saw, square]', 'play', '  mode arp', '  direction w'));
    expect(messages(errors).join()).toMatch(/doesn't take/);
  });
});

describe('Pads that cycle or set a variable', () => {
  it('cycles: each tap moves to the next choice, and wraps round', () => {
    let text = arp;
    text = tap(text, 'pad_1');
    expect(text.split('\n')[0]).toBe('variable pattern = updown [up, updown, down]');
    text = tap(text, 'pad_1');
    expect(text.split('\n')[0]).toBe('variable pattern = down [up, updown, down]');
    text = tap(text, 'pad_1');
    expect(text.split('\n')[0]).toBe('variable pattern = up [up, updown, down]');
    expect(parse(text).store.getTriggerAttribute('play', 'direction')).toBe('up');
  });

  it('sets: a tap gives the one value, and it stays', () => {
    const text = tap(arp, 'pad_2');
    expect(text.split('\n')[0]).toBe('variable pattern = down [up, updown, down]');
    expect(tap(text, 'pad_2')).toBe(text);
  });

  it('works for numbers too, and on a key or a controller button', () => {
    const doc = lines('variable cutoff = 800 [400, 800, 2000]', 'key f', '  cycles cutoff', 'cc 20', '  sets cutoff 2000');
    expect(tap(doc, 'key_f').split('\n')[0]).toBe('variable cutoff = 2000 [400, 800, 2000]');
    expect(tap(doc, 'cc_20').split('\n')[0]).toBe('variable cutoff = 2000 [400, 800, 2000]');
    const { store } = parse(doc);
    expect(store.hasTaps('key_f')).toBe(true);
    expect(store.hasTaps('cc_20')).toBe(true);
  });

  it('sets a plain number variable', () => {
    const doc = lines('variable depth = 0 [0, 60]', 'pad 3', '  sets depth 40');
    expect(tap(doc, 'pad_3').split('\n')[0]).toBe('variable depth = 40 [0, 60]');
  });

  it('cycles needs choices; sets needs one of them', () => {
    expect(messages(parse(lines('variable d = 3', 'pad 1', '  cycles d')).errors).join()).toMatch(/needs a variable with choices/);
    expect(messages(parse(lines('variable p = up [up, down]', 'pad 1', '  sets p sideways')).errors).join()).toMatch(/isn't one of/);
    expect(messages(parse(lines('variable p = up [up, down]', 'pad 1', '  sets p')).errors).join()).toMatch(/variable and its value/);
  });

  it('a section can still set a word variable while held', () => {
    const { store, errors } = parse(lines(arp, 'pad 4', '  variable pattern = down'));
    expect(errors).toEqual([]);
    store.setHeldScopes(['pad_4']);
    expect(store.heldVariable('pattern')).toBe('down');
  });
});

describe('A held pad that sets a word', () => {
  it('the attribute takes the held word when the text is read, and goes back after', () => {
    const doc = lines(arp, 'pad 4', '  variable pattern = down');
    const store = new InstanceStore();
    const parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
    parser.parse(doc);
    expect(store.holdsWords('pad_4')).toBe(true);
    store.setHeldScopes(['pad_4']);
    parser.parse(doc);
    expect(store.getTriggerAttribute('play', 'direction')).toBe('down');
    store.setHeldScopes([]);
    parser.parse(doc);
    expect(store.getTriggerAttribute('play', 'direction')).toBe('up');
  });
});
