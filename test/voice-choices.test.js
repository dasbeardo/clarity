import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { buildCommands, matchingCommands } from '../src/editor/palette.js';
import { preparePartChoice, tapeSources } from '../src/editor/part-choice.js';
import { capturePart, savedSource } from '../src/editor/saved-part.js';
import { PRESETS } from '../src/presets.js';
import { TRACK_INSTRUMENTS, templatesForScore } from '../src/track-instruments.js';

schemas.initializeChordValues();
const starter = name => PRESETS.find(p => p.name === name).doc;
const commands = buildCommands([{ name: 'Open: Kalimba study', description: 'A saved instrument' }]);
const matches = (store, term) => matchingCommands(commands, term, store).map(c => c.name);
const dial = store => tapeSources({ store }).map(t => t.instrument);
const firstLight = ['tines', 'round', 'reed', 'haze'];

function parse(store, doc) {
  const result = new Parser(schemas, store).parse(doc);
  expect(result.errors).toEqual([]);
  return result.loop;
}

describe('new sounds follow the current score', () => {
  it('keeps Wire, oscillator templates and saved commands visible even with misleading names', () => {
    const store = new InstanceStore();
    parse(store, '# voice kalimba\ninstrument lantern\n  voice wire\ninstrument mist\n  oscillator aurora');
    expect(templatesForScore(store)).toEqual(Object.keys(TRACK_INSTRUMENTS)
      .filter(name => !['kalimba', 'aurora'].includes(name)));
    expect(matches(store, 'New Wire')).toEqual(['New Wire']);
    expect(matches(store, 'kalimba')).toEqual(['Open: Kalimba study']);
    expect(matches(store, 'New Aurora')).toEqual([]);
    expect(dial(store)).toEqual(firstLight);
  });

  it.each(['kalimba', 'aurora'])('recognises %s by model and forgets it on switching documents', model => {
    const store = new InstanceStore();
    parse(store, 'instrument sky\n  voice ' + model);
    expect(templatesForScore(store)).toEqual(Object.keys(TRACK_INSTRUMENTS));
    expect(matches(store, 'new')).toEqual(expect.arrayContaining(['New Kalimba', 'New Aurora']));
    expect(dial(store)).toEqual(firstLight);
    parse(store, starter('First Light'));
    expect(templatesForScore(store)).not.toContain(model);
    expect(matches(store, 'new ' + model)).toEqual([]);
  });

  it('keeps Daybreak and its saved Parts playable before the receiving score opts in', () => {
    const store = new InstanceStore();
    const daybreak = starter('Daybreak');
    parse(store, daybreak);
    expect(dial(store)).toEqual([...firstLight, 'lantern', 'mist']);
    const part = capturePart(EditorState.create({ doc: daybreak }).doc, 'melody');
    const state = EditorState.create({ doc: starter('First Light') });
    const track = parse(store, state.doc.toString()).tracks[0];
    const source = savedSource(part.text, state.doc);
    const preview = preparePartChoice(state.doc, track, source, 'sound', { store }, false);
    expect(preview.patch.store.getInstrumentVoice(preview.patch.scopeKey).model).toBe('kalimba');
    expect(templatesForScore(store)).not.toContain('kalimba');
    parse(store, state.update({ changes: preview.changes }).newDoc.toString());
    expect(templatesForScore(store)).toContain('kalimba');
    expect(dial(store)).toEqual([...firstLight, 'lantern']);
  });
});
