/**
 * The panel shows inherited values honestly: an attribute an element
 * leaves unset shows the value in effect (master's, or its unset level),
 * and moving its control writes the line under that element.
 */
import { describe, it, expect } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { isInherited, inheritedValue, shownAttributes } from '../src/ui/panel-layout.js';
import { insertionPoint, writeBackQuery, formatWriteBackValue } from '../src/ui/write-back.js';

initializeChordValues();

function parse(doc) {
  const store = new InstanceStore();
  const parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
  const result = parser.parse(doc);
  return { store, sourceMap: result.sourceMap };
}

const osc = COMPONENT_SCHEMAS.oscillator.attributes;
const ctx = (store) => ({
  triggers: store.components.triggers,
  triggerSchemas: TRIGGER_SCHEMAS,
  resolve: (raw) => {
    const v = raw && typeof raw === 'object' && !raw.type ? raw.value : raw;
    return v && typeof v === 'object' && v.type === 'variable_ref' ? store.resolveVariable(v.value, null) : v;
  },
});

describe('which attributes are inherited (from the schema, not by name)', () => {
  it('envelope stages inherit from master; key volume has an unset level', () => {
    for (const stage of ['attack', 'decay', 'sustain', 'release']) expect(isInherited(osc[stage])).toBe(true);
    expect(isInherited(TRIGGER_SCHEMAS.key.attributes.volume)).toBe(true);
    expect(isInherited(osc.volume)).toBe(false);
    expect(isInherited(osc.wave)).toBe(false);
  });
});

describe('inheritedValue: the value in effect', () => {
  it("takes master's line", () => {
    const { store } = parse('oscillator a\n  wave sine\nmaster\n  attack 40\n  release 900\n');
    expect(inheritedValue(osc.attack, 'attack', ctx(store))).toEqual({ value: 40, from: 'master' });
    expect(inheritedValue(osc.release, 'release', ctx(store))).toEqual({ value: 900, from: 'master' });
  });

  it("falls back to master's default when master doesn't write it either", () => {
    const { store } = parse('oscillator a\n  wave sine\nmaster\n  attack 40\n');
    expect(inheritedValue(osc.decay, 'decay', ctx(store)))
      .toEqual({ value: TRIGGER_SCHEMAS.master.attributes.decay.default, from: 'master' });
  });

  it("resolves master's line through a variable", () => {
    const { store } = parse('variable slow = 700\noscillator a\n  wave sine\nmaster\n  attack slow\n');
    expect(inheritedValue(osc.attack, 'attack', ctx(store)).value).toBe(700);
  });

  it('a key with no volume is at its unset level', () => {
    expect(inheritedValue(TRIGGER_SCHEMAS.key.attributes.volume, 'volume', {}))
      .toEqual({ value: 100, from: 'unset' });
  });

  it('is null for an attribute that is not inherited', () => {
    expect(inheritedValue(osc.volume, 'volume', {})).toBeNull();
  });
});

describe('shownAttributes', () => {
  it('lists written attributes first, then the inherited ones left unset', () => {
    const names = shownAttributes({ wave: 'sine', attack: 5 }, osc);
    expect(names.slice(0, 2)).toEqual(['wave', 'attack']);
    expect(names.slice(2)).toEqual(['decay', 'sustain', 'release']);
  });
});

describe('insertionPoint: moving an inherited control writes its line', () => {
  const at = (doc, ownerType, name, attribute) => {
    const { sourceMap } = parse(doc);
    const lines = doc.split('\n');
    const query = writeBackQuery(ownerType, name, attribute, Object.keys(TRIGGER_SCHEMAS));
    return insertionPoint(sourceMap.lines, query, (n) => lines[n - 1] ?? '', lines.length);
  };
  const apply = (doc, ownerType, name, attribute, value) => {
    const p = at(doc, ownerType, name, attribute);
    const lines = doc.split('\n');
    lines.splice(p.after, 0, `${p.indent}${attribute} ${formatWriteBackValue(value)}`);
    return lines;
  };

  it("adds the line after the oscillator's own lines", () => {
    const doc = 'oscillator a\n  wave sine\n  volume 50\n\noscillator b\n  wave square\nmaster\n  attack 10';
    expect(apply(doc, 'oscillator', 'a', 'attack', 300).slice(0, 4))
      .toEqual(['oscillator a', '  wave sine', '  volume 50', '  attack 300']);
  });

  it("goes after a modulation's own lines, and the result parses as the oscillator's", () => {
    const doc = 'lfo v\n  rate 5\noscillator a\n  pitch 0\n    modulation v\n\nmaster\n  attack 10';
    const out = apply(doc, 'oscillator', 'a', 'attack', 250);
    expect(out.slice(2, 6)).toEqual(['oscillator a', '  pitch 0', '    modulation v', '  attack 250']);
    const { store } = parse(out.join('\n'));
    expect(store.getComponent('a').attributes.attack.value).toBe(250);
    expect(store.getComponent('a').attributes.pitch.modulation).toBeTruthy();
  });

  it('writes under a header with no lines, indented from it, in a key section', () => {
    const doc = 'key 1\n  chord major\n  oscillator b\n    wave square\nmaster\n  volume 80';
    const out = apply(doc, 'oscillator', 'b', 'release', 1200);
    expect(out.slice(2, 5)).toEqual(['  oscillator b', '    wave square', '    release 1200']);
    const k = apply(doc, 'key', '1', 'volume', 60);
    expect(k.slice(0, 3)).toEqual(['key 1', '  chord major', '  volume 60']);
    const { store } = parse(k.join('\n'));
    expect(store.components.triggers.key_1.attributes.volume.value).toBe(60);
  });

  it('is null when the owner is not in the text', () => {
    expect(at('oscillator a\n  wave sine', 'oscillator', 'zz', 'attack')).toBeNull();
  });
});
