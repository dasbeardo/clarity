import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { addLoop, addTrack, appendSteps, changeTrackInstrument, loopSounds } from '../src/editor/loop-edits.js';
import { PRESETS } from '../src/presets.js';
import { fakeContext, fakeParam } from './helpers/fake-audio.js';

vi.mock('../src/engine/h1/index.js', () => ({
  createH1: (ctx, options) => ({
    ...options, output: ctx.createGain(), detune: fakeParam(), tail: 2.5,
    release: vi.fn(), stop: vi.fn(), refresh: vi.fn(),
  }),
}));

schemas.initializeChordValues();
const preset = name => PRESETS.find(p => p.name === name).doc;
const voices = 'instrument bells\n  voice kalimba\n\ninstrument sky\n  voice aurora';

function parse(text) {
  const store = new InstanceStore();
  const { loop, errors } = new Parser(schemas, store).parse(text);
  expect(errors).toEqual([]);
  return { loop, store };
}

// Reopen the score from text alone. Neither the keyboard selection nor
// the engine that made the edit should be needed to hear it again.
function edit(text, gesture) {
  const state = EditorState.create({ doc: text, extensions: [history()] });
  const changes = gesture(state.doc, parse(text));
  const first = Array.isArray(changes) ? changes[0] : changes;
  const next = state.update({ changes, selection: { anchor: first.from + first.insert.length } }).state;
  undo({ state: next, dispatch: tr => expect(tr.newDoc.eq(state.doc)).toBe(true) });
  const doc = next.doc.toString();
  const { loop, store } = parse(doc);
  const cursor = next.doc.lineAt(next.selection.main.head).number;
  const track = loop.tracks?.find(t => t.line <= cursor && cursor <= t.endLine);
  return { doc, store, track, loop };
}

function source({ store, track }) {
  const engine = new AudioEngine(fakeContext(), store);
  engine.applySnapshot();
  const handle = engine.noteOn(60, { instrument: track?.instrument });
  return engine.voices.get(handle.voices[0].voiceId).oscillators[0].osc;
}

describe('Carrying a playable sound into Write', () => {
  it('writes the live selection into a first track, even alongside a global patch', () => {
    const text = voices + '\n\noscillator plain';
    const added = edit(text, (doc, { store }) => addLoop(doc, { store, instrument: 'sky' }));
    expect(added.doc).toBe(text + '\n\nloop phrase\n  step 1/8\n  track main\n    instrument sky');
    const written = edit(added.doc, (doc, { loop }) => appendSteps(doc, loop.tracks[0], ['note c4']));
    expect(written.track.events[0].midi).toBe(60);
    expect(source(written).model).toBe('aurora');
  });

  it('finds the first named sound without a selection and ignores stale names', () => {
    for (const instrument of [undefined, 'deleted']) {
      const added = edit(voices, (doc, { store }) => addLoop(doc, { store, instrument }));
      expect(added.track.instrument).toBe('bells');
      expect(source(added).model).toBe('kalimba');
    }
  });

  it('inherits the selected Daybreak sound while leaving the original music intact', () => {
    const text = preset('Daybreak');
    const added = edit(text, (doc, { loop, store }) => addTrack(doc, loop, { store, instrument: 'mist' }));
    expect(added.track).toMatchObject({ name: 'part3', instrument: 'mist' });
    expect(added.loop.tracks.slice(0, 2)).toEqual(parse(text).loop.tracks);
    expect(source(added).model).toBe('aurora');
  });

  it('offers recovery after erasing an assignment and keeps First Light’s global patch', () => {
    const missing = preset('Daybreak').replace('    instrument lantern\n', '');
    const { loop, store } = parse(missing);
    expect(loop.tracks[0].instrument).toBeUndefined();
    expect(loopSounds(store)).toEqual({ hasGlobal: false, names: ['lantern', 'mist'] });
    const restored = edit(missing, (doc, { loop }) => changeTrackInstrument(doc, loop.tracks[0], 'lantern'));
    expect(source(restored).model).toBe('kalimba');
    const global = edit(preset('First Light'), (doc, { loop, store }) => addTrack(doc, loop, { store, instrument: 'tines' }));
    expect(loopSounds(global.store).hasGlobal).toBe(true);
    expect(global.track).toMatchObject({ name: 'part5' });
    expect(global.track.instrument).toBeUndefined();
    expect(source(global)).toBeDefined();
  });

  it('preserves note-trigger patches and excludes bass-only and keyboard-only sources', () => {
    const triggered = 'note c4\n  oscillator bell';
    expect(loopSounds(parse(triggered).store).hasGlobal).toBe(true);
    const text = 'oscillator lead\n  plays bass\nkey a\n  oscillator extra';
    const added = edit(text, (doc, { store }) => addLoop(doc, { store }));
    expect(added.doc).toContain('oscillator lead2\n');
    expect(source(added)).toBeDefined();
  });

  it('supplies a private sound if adding a part to a hand-written silent loop', () => {
    const text = 'loop idea\n\ttrack rests\n\t\trest';
    const added = edit(text, (doc, { loop, store }) => addTrack(doc, loop, { store }));
    expect(added.doc).toContain(text + '\n\ttrack part2\n\t\tinstrument felt');
    expect(loopSounds(added.store).hasGlobal).toBe(false);
    expect(source(added)).toBeDefined();
  });
});
