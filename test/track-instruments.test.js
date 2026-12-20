import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { formatDocument } from '../src/editor/format.js';
import { PRESETS } from '../src/presets.js';
import { TRACK_INSTRUMENTS, newInstrument } from '../src/track-instruments.js';

schemas.initializeChordValues();

describe('Track instruments', () => {
  it.each(Object.keys(TRACK_INSTRUMENTS))('can add two independent copies of %s to First Light', template => {
    const store = new InstanceStore();
    const parser = new Parser(schemas, store);
    let doc = PRESETS.find(p => p.name === 'First Light').doc;
    expect(parser.parse(doc).success).toBe(true);
    const names = new Set(store.getTriggersByType('instrument'));
    for (let copy = 0; copy < 2; copy++) {
      const { name, definition } = newInstrument(template, store);
      const key = 'instrument_' + name;
      expect(names.has(key)).toBe(false);
      names.add(key);
      doc = formatDocument(doc + '\n\n' + definition);
      const result = parser.parse(doc);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      const scope = store.getTriggerScopedComponents(key);
      const model = definition.match(/^  voice (\w+)$/m)?.[1];
      if (model) {
        expect(Object.hasOwn(schemas.VOICE_SCHEMAS, model)).toBe(true);
        expect(store.getInstrumentVoice(key)?.model).toBe(model);
        expect(Object.keys(scope.oscillators ?? {})).toHaveLength(0);
      } else {
        expect(Object.keys(scope.oscillators).length).toBeGreaterThan(0);
      }
      for (const [, modulator] of definition.matchAll(/modulation (\w+)/g)) {
        expect(store.nameRegistry.get(modulator).scopeKey).toBe(key);
      }
    }
  });
});
