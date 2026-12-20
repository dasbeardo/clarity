import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo, undoDepth } from '@codemirror/commands';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { adjacentInstrument, prepareInstrumentChoice } from '../src/editor/instrument-choice.js';
import { AudioEngine } from '../src/engine/engine.js';
import { PRESETS } from '../src/presets.js';
import { TRACK_INSTRUMENTS } from '../src/track-instruments.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();
const preset = name => PRESETS.find(p => p.name === name).doc;

function session(text) {
  const state = EditorState.create({ doc: text, extensions: [history()] });
  const store = new InstanceStore();
  const { errors, loop } = new Parser(schemas, store).parse(text);
  expect(errors).toEqual([]);
  const engine = new AudioEngine(fakeContext(), store);
  const choose = value => prepareInstrumentChoice(state.doc, loop.tracks[0], value, engine);
  return { state, store, choose, engine, track: loop.tracks[0] };
}

describe('Instrument choices', () => {
  it('previews a private copy, then keeps the assignment and definition as one undo', () => {
    const duo = 'loop duo\n  track left\n    instrument tines # keep\n  track right\n    instrument tines';
    const { state, store, choose } = session(TRACK_INSTRUMENTS.tines + '\n\n' + duo);
    const { name, patch, changes } = choose('new:tines');
    expect(name).toBe('tines2');
    expect(patch.store.nameRegistry.get('strike2').scopeKey).toBe(patch.scopeKey);
    expect(choose('new:tines').name).toBe(name);
    expect(store.nameRegistry.has('strike2')).toBe(false);
    expect(store.getTriggersByType('instrument')).toEqual(['instrument_tines']);
    expect(undoDepth(state)).toBe(0);

    const kept = state.update({ changes }).state;
    expect(kept.doc.toString()).toContain(duo.replace('tines #', 'tines2 #'));
    expect(kept.doc.toString()).toContain('modulation strike2');
    expect(undoDepth(kept)).toBe(1);
    expect(undo({ state: kept, dispatch: tr => expect(tr.newDoc.eq(state.doc)).toBe(true) })).toBe(true);
  });

  it.each(['kalimba', 'aurora'])('can play %s in First Light without touching the live store', model => {
    const { choose, store } = session(preset('First Light · Full Song'));
    const { patch } = choose('new:' + model);
    expect(patch.store.getInstrumentVoice(patch.scopeKey)?.model).toBe(model);
    expect(store.getInstrumentVoice(patch.scopeKey)).toBeFalsy();
  });

  it('reuses an existing voice and leaves its variable bindings intact', () => {
    const text = preset('Daybreak');
    const { choose, state, store } = session(text);
    const { patch, changes } = choose('mist');
    expect(patch.store.getInstrumentVoice(patch.scopeKey)).toEqual(store.getInstrumentVoice('instrument_mist'));
    expect(state.update({ changes }).newDoc.toString()).toBe(text.replace('instrument lantern\n    volume', 'instrument mist\n    volume'));
  });

  it('represents a playable global patch with an empty name and a null patch', () => {
    const { choose, state } = session(preset('First Light'));
    const global = choose('');
    expect(global).toMatchObject({ name: '', patch: null });
    expect(state.update({ changes: global.changes }).newDoc.toString()).toBe(state.doc.toString().replace('    instrument tines\n', ''));
  });

  it('ignores unchanged, unavailable and unknown picker values', () => {
    const { choose } = session(preset('Daybreak'));
    for (const value of ['lantern', '', 'missing', 'new:constructor', 'new:nope', null]) {
      expect(choose(value)).toBeNull();
    }
  });

  it('rejects stale line numbers and invalid proposed scores', () => {
    const text = preset('Daybreak');
    const { track, engine } = session(text);
    const reassigned = text.replace('instrument lantern\n    volume', 'instrument mist\n    volume');
    for (const doc of ['loop short', reassigned, text + '\nloop second']) {
      const state = EditorState.create({ doc });
      expect(prepareInstrumentChoice(state.doc, track, 'new:felt', engine)).toBeNull();
    }
  });

  it('wraps among enabled sounds including the original and the global patch', () => {
    const options = [{ value: '' }, { value: 'mist' }, { value: 'new:tines' }, { value: 'action:parts' }];
    expect(adjacentInstrument([{ value: 'parts' }, options.at(-1)], 'parts', 1)).toBe('parts');
    expect(adjacentInstrument(options, 'new:tines', 1)).toBe('');
    expect(adjacentInstrument(options, '', -1)).toBe('new:tines');
    options[0].disabled = true;
    expect(adjacentInstrument(options, 'new:tines', 1)).toBe('mist');
    expect(adjacentInstrument(options, 'mist', -1)).toBe('new:tines');
    expect(adjacentInstrument(options, '', 1)).toBe('mist');
    expect(adjacentInstrument([options[0]], '', 1)).toBeNull();
  });
});
