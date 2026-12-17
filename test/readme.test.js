import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { resolveNumeric } from '../src/engine/resolve.js';

schemas.initializeChordValues();

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const examples = [...readme.matchAll(/^```(?:clarity)?\r?\n([\s\S]*?)^```\r?$/gm)]
  .map(match => ({
    line: readme.slice(0, match.index).split('\n').length + 1,
    doc: match[1],
  }));

describe('README instruments', () => {
  it.each(examples)('loads independently at line $line', ({ doc }) => {
    const store = new InstanceStore();
    const result = new Parser(schemas, store).parse(doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(Object.keys(store.components.global.oscillators).length).toBeGreaterThan(0);

    // Old spellings like "attack time 100" parse without warnings, but the
    // engine falls back to a default because "time 100" is not a number.
    for (const { kind, owner, attribute } of result.sourceMap.lines.values()) {
      if (kind !== 'attribute') continue;
      const component = owner.kind === 'component';
      const schema = component ? schemas.COMPONENT_SCHEMAS[owner.type] : schemas.TRIGGER_SCHEMAS[owner.type];
      const spec = schema.attributes[attribute];
      if (spec.min === undefined) continue;
      const value = component
        ? store.getComponent(owner.name).attributes[attribute]
        : store.getTriggerAttribute(owner.scopeKey, attribute);
      const resolved = resolveNumeric(store, value, owner.scopeKey, NaN);
      expect(resolved, attribute).toBeGreaterThanOrEqual(spec.min);
      expect(resolved, attribute).toBeLessThanOrEqual(spec.max);
    }
  });
});
