import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { PRESETS as stock } from '../src/presets.js';
import { PRESETS } from '../labs/play/starters.js';

schemas.initializeChordValues();
const studies = PRESETS.filter(p => p.id);

describe('playable study', () => {
  it('retains every original document exactly once and starts on Filament', () => {
    for (const p of stock) expect(PRESETS.filter(s => s.doc === p.doc)).toHaveLength(1);
    expect(PRESETS.filter(p => p.initial).map(p => p.id)).toEqual(['filament']);
    expect(studies.map(p => p.id)).toEqual([
      'filament', 'linden', 'wire', 'shoal', 'hull', 'lead', 'crossing', 'ferry', 'first-light',
    ]);
  });

  it.each(studies)('opens $name with the intended keyboard and no diagnostics', ({ doc, id, keyboardOctave }) => {
    const { errors, warnings } = new Parser(schemas, new InstanceStore()).parse(doc);
    expect([...errors, ...warnings]).toEqual([]);
    // Nick's Plain Lead is intentionally a single voice with a bend key.
    expect(doc.match(/^key [1-8]$/gm) ?? []).toHaveLength(id === 'lead' ? 0 : 8);
    expect(keyboardOctave).toBe(id === 'hull' ? -2 : 0);
  });
});
