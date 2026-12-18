import { readFileSync } from 'node:fs';
import { EditorState } from '@codemirror/state';
import { it, expect } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { Parser } from '../src/dsl/parser.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { resolveNumeric, voiceValues } from '../src/engine/resolve.js';
import { createMidiControls } from '../src/ui/midi-controls.js';

it('plays the documented CC 74 score through pickup, both voices and the shared room', () => {
  schemas.initializeChordValues();
  const doc = readFileSync(new URL('../docs/voices/daybreak-cc74.txt', import.meta.url), 'utf8');
  let state = EditorState.create({ doc });
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const snapshot = () => {
    const result = parser.parse(state.doc.toString());
    expect(result.success).toBe(true);
    expect(result.loop.tracks).toHaveLength(2);
    return { store, doc: state.doc, sourceMap: result.sourceMap };
  };
  const controls = createMidiControls({
    snapshot, schedule: run => run(),
    apply(changes) { state = state.update({ changes }).state; },
  });
  function play(raw) {
    controls.move(74, raw, 'keys', 0);
    snapshot();
    const voice = id => voiceValues(store, store.getInstrumentVoice(id), id);
    const { mallet, ripple } = voice('instrument_lantern');
    const { glow } = voice('instrument_mist');
    const room = resolveNumeric(store, store.getComponentAttribute('room', 'mix'));
    return [mallet, ripple, glow, room];
  }

  expect(play(4)).toEqual([49, 25, 49, 17]);
  expect(play(60)).toEqual([49, 25, 49, 17]);
  expect(state.doc.toString()).toBe(doc);
  expect(play(127)).toEqual([76, 43, 76, 8]);
  expect(play(0)).toEqual([25, 9, 25, 25]);
  expect(state.doc.toString()).toBe(doc.replace('dawn = 49', 'dawn = 25'));
});
