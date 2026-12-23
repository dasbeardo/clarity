// Parse the real patch once. Setup, parsing and note creation are outside the timer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPatch } from '../../src/engine/synth-patch.js';
import * as schemas from '../../src/dsl/schemas.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { Parser } from '../../src/dsl/parser.js';

schemas.initializeChordValues();
const store = new InstanceStore();
const doc = readFileSync(new URL('Linden.mix', import.meta.url), 'utf8');
assert.deepEqual(new Parser(schemas, store).parse(doc).errors, []);

export function linden(midi) {
  return buildPatch({
    store,
    components: store.getAllComponentsInScope('global'),
    scopeKey: 'note_c4',
    env: { midi, velocity: 86 },
  });
}

export async function engine(name) {
  const path = name === 'current' ? '../../' : './runs/' + name + '/';
  return import(path + 'src/engine/dsp/kernel.js');
}

export function chord(Synth, { rate, voices, kind, hz = 440, copies = 1 }) {
  const s = new Synth(rate, 37);
  const patch = kind === 'Linden' ? linden(60).patch : {
    drift: 0,
    oscillators: [{ wave: kind, duty: 23, unison: copies, volume: 40 }],
  };
  s.setPatch(patch);
  for (let i = 0; i < voices; i++) {
    const midi = 42 + ((i * 7) % 37);
    if (kind === 'Linden') {
      s.noteOn(i + 1, 440 * 2 ** ((midi - 69) / 12), {
        midi, gain: 0.02, velocity: 86, overrides: linden(midi).overrides,
      });
    } else {
      s.noteOn(i + 1, hz * (1 + 0.0001 * i), { gain: 0.01 });
    }
  }
  return s;
}
