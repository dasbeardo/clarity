import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo, undoDepth } from '@codemirror/commands';
import { Parser } from '../src/dsl/parser.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import * as schemas from '../src/dsl/schemas.js';
import { PRESETS } from '../src/presets.js';
import { capturePart, savedSource } from '../src/editor/saved-part.js';
import { preparePartChoice } from '../src/editor/part-choice.js';

schemas.initializeChordValues();
const daybreak = PRESETS.find(p => p.name === 'Daybreak').doc;
const state = doc => EditorState.create({ doc, extensions: [history()] });
const parse = doc => {
  const result = new Parser(schemas, new InstanceStore()).parse(doc.toString());
  expect(result.errors).toEqual([]);
  return result.loop;
};
const music = track => track.events.map(({ line, ...event }) => event);
function prepare(destination, text, scope = 'both') {
  const { doc } = destination;
  const track = parse(doc).tracks[0];
  const source = savedSource(text, doc);
  const engine = { instrumentFor: name => ({ name }) };
  const choice = preparePartChoice(doc, track, source, scope, engine, false);
  return { source, choice };
}

const original = `variable dawn = 14 [0, 100] # keep this
instrument lantern
  voice kalimba
    mallet dawn

master
  tempo 127
  volume 81

loop home
  step 1/8
  track first
    instrument lantern # sound
    volume 54
    note c4 # start
    rest
    note c#4 #3
    # ending
    note d5
  track other
    instrument lantern
    note e4`;

describe('one saved part', () => {
  const { doc } = state(daybreak);
  const [, start, end] = parse(doc).tracks[0].events;
  const range = { from: doc.line(start.line).from, to: doc.line(end.line + 1).from };
  const part = capturePart(doc, 'chords', range);

  it('captures just the selected event lines with their own timing, voice and variable', () => {
    expect(part.track.name).toBe('melody');
    expect(part.track.events).toHaveLength(2);
    expect(part.track.events[0].start).toBe(0);
    expect(part.dependencies).toEqual(['dawn']);
    expect(part.text).toContain('voice kalimba');
    expect(part.text).not.toMatch(/mist|room|master|tempo|volume|chords/);
    expect(capturePart(state(part.text).doc, 'melody').text).toBe(part.text);
    expect(savedSource(part.text, doc).definition).toBe('');
  });

  it.each(['sound', 'notes', 'both'])('keeps %s in one undo, isolating an existing shared voice', scope => {
    const before = state(original);
    const { source, choice } = prepare(before, part.text, scope);
    expect(source.moves).toEqual(['lantern → lantern2', 'dawn → dawn2']);
    const kept = before.update({ changes: choice.changes }).state;
    const text = kept.doc.toString();
    const [first, second] = parse(kept.doc).tracks;
    expect(text.startsWith(original.split('    instrument lantern #')[0])).toBe(true);
    expect(text).toContain(original.slice(original.indexOf('  track other')));
    expect(second.instrument).toBe('lantern');
    expect(first.volume).toBe(54);
    expect(first.instrument).toBe(scope === 'notes' ? 'lantern' : 'lantern2');
    expect(first.step).toBe(scope === 'sound' ? 1/8 : 1/16);
    expect(music(first)).toEqual(music(scope === 'sound' ? parse(before.doc).tracks[0] : part.track));
    for (const comment of ['# sound', '# start', '#3', '# ending']) expect(text).toContain(comment);
    if (scope === 'notes') expect(text).not.toContain('dawn2');
    else {
      expect(text).toContain('mallet dawn2');
      expect(choice.patch.store.resolveVariable('dawn2')).toBe(49);
      expect(choice.patch.store.resolveVariable('dawn')).toBe(14);
      expect(prepare(kept, part.text, 'sound').choice).toBeNull();
    }
    expect(undoDepth(kept)).toBe(1);
    expect(undo({ state: kept, dispatch: tr => expect(tr.newDoc.eq(before.doc)).toBe(true) })).toBe(true);
  });

  it('renames component references, expressions and amounts without changing enum or built-in tokens', () => {
    const sound = `variable sine = 4
variable unused = 1
lfo wobble
  rate sine / 2
instrument custom
  oscillator body
    wave sine # private
    pitch sine + 2
      modulation wobble * sine / 4
    volume 21
      modulation velocity
  oscillator body2
    wave triangle
loop source
  track riff
    instrument custom
    note c#4 chord minor for 2 #1
    rest`;
    const saved = capturePart(state(sound).doc, 'riff');
    expect(saved.text).not.toMatch(/unused|private|#1/);
    const before = state('variable sine = 6\nvariable wobble = 1\nvariable body = 0\n' + original);
    const { choice } = prepare(before, saved.text);
    const kept = before.update({ changes: choice.changes }).state;
    const text = kept.doc.toString();
    for (const line of ['oscillator body3', 'oscillator body2', 'wave sine\n', 'pitch sine2 + 2',
      'rate sine2 / 2', 'modulation wobble2 * sine2 / 4', 'modulation velocity', 'note c#4 chord minor for 2']) {
      expect(text).toContain(line);
    }
    expect(prepare(kept, saved.text).choice).toBeNull();
    const edited = state(text.replace('variable sine2 = 4', 'variable sine2 = 5'));
    const next = prepare(edited, saved.text).source;
    expect(next.instrument).toBe('custom2');
    expect(next.definition).toContain('rate sine3 / 2');
  });

  it('fits a second track anew and never applies stale offsets or duplicates a prior import', () => {
    const before = state(original);
    const { source, choice } = prepare(before, part.text);
    const first = before.update({ changes: choice.changes }).state.doc;
    const second = parse(first).tracks[1];
    expect(preparePartChoice(first, second, source, 'both', {}, false)).toBeNull();
    const next = savedSource(part.text, first);
    expect(next.definition).toBe('');
    const take = preparePartChoice(first, second, next, 'both', {}, false);
    expect(take.patch.store.resolveVariable('dawn2')).toBe(49);
    expect(take.pattern.instrument).toBe('lantern2');
  });

  it.each([
    [null, 'touch'],
    [40, 'touch3'],
    [12, 'touch'],
  ])('keeps Wire independent of Kalimba’s touch2 when touch is %j', (value, control) => {
    const saved = capturePart(state(`variable touch = 12
instrument wire
  voice wire
    point touch
loop pluck
  track melody
    instrument wire
    note c4`).doc, 'melody');
    const existing = value === null ? '' : 'variable touch = ' + value + '\n';
    const before = state(existing + `variable touch2 = 12
instrument wire
  voice wire
    point 66
` + original.replace('mallet dawn', 'mallet touch2'));
    const { source, choice } = prepare(before, saved.text);
    const declaration = value === 12 ? '' : 'variable ' + control + ' = 12\n\n';
    expect(source.definition).toBe(declaration + 'instrument wire2\n  voice wire\n    point ' + control);
    const kept = before.update({ changes: choice.changes }).state;
    expect(kept.doc.toString()).toContain('mallet touch2');
    expect(choice.patch.store.resolveVariable(control)).toBe(12);
    const again = prepare(kept, saved.text);
    expect(again.source.instrument).toBe('wire2');
    expect(again.source.definition).toBe('');
    expect(again.choice).toBeNull();
  });

  it('keeps independent variables distinct and never rewrites a built-in modulation source', () => {
    const score = `variable velocity = 1
variable velocity2 = 1
instrument beep
  oscillator bell
    pitch velocity2
    volume 22
      modulation velocity * velocity
loop songbook
  track x
    instrument beep
    note c4`;
    const saved = capturePart(state(score).doc, 'x');
    const before = state('variable velocity = 3\nvariable velocity2 = 1\n' + original);
    const { source, choice } = prepare(before, saved.text);
    expect(source.definition).toContain('modulation velocity * velocity3');
    expect(source.definition).toContain('pitch velocity2');
    expect(choice.patch.store.resolveVariable('velocity3')).toBe(1);
  });

  it('grows a final commented line and appends definitions without losing the comment', () => {
    const before = state('loop songbook\n  track x\n    note f#4 # last');
    const { choice } = prepare(before, part.text);
    const next = before.update({ changes: choice.changes }).newDoc;
    expect(next.toString()).toContain('# last\n    note');
    expect(music(parse(next).tracks[0])).toEqual(music(part.track));
  });

  it('rejects cross-track selections, empty patterns and missing or malformed sounds', () => {
    expect(() => capturePart(doc, 'melody', { from: range.from, to: doc.length })).toThrow(/one plain track/);
    expect(() => capturePart(state('loop a\n  track x\n    rest').doc, 'x')).toThrow(/named instrument/);
    expect(() => savedSource('loop a\n  track x', doc)).toThrow(/plain/);
    expect(() => savedSource('???', doc)).toThrow(/score/);
  });
});

describe('saved parts across voice families', () => {
  const starter = name => state(PRESETS.find(p => p.name === name).doc);
  it.each([
    ['Wire', 'melody', 'wire', 'Daybreak'],
    ['First Light · Wire', 'melody', 'wire', 'Daybreak'],
    ['First Light · Wire', 'chords', 'wire', 'Daybreak'],
    ['First Light · Wire', 'bass', 'wire', 'Daybreak'],
    ['Daybreak', 'melody', 'kalimba', 'Wire'],
    ['Daybreak', 'chords', 'aurora', 'Wire'],
  ])('moves %s / %s with %s into %s in one edit', (from, track, model, to) => {
    const part = capturePart(starter(from).doc, track);
    const before = starter(to);
    const { choice } = prepare(before, part.text);
    const { store, scopeKey } = choice.patch;
    expect(store.getInstrumentVoice(scopeKey).model).toBe(model);

    const kept = before.update({ changes: choice.changes }).state;
    const [target, ...others] = parse(kept.doc).tracks;
    const [original, ...untouched] = parse(before.doc).tracks;
    expect(music(target)).toEqual(music(part.track));
    expect(target.volume).toBe(original.volume);
    expect(others.map(music)).toEqual(untouched.map(music));
    expect(savedSource(part.text, kept.doc).definition).toBe('');
    expect(prepare(kept, part.text).choice).toBeNull();
    expect(undoDepth(kept)).toBe(1);
    expect(undo({ state: kept, dispatch: tr => expect(tr.newDoc.eq(before.doc)).toBe(true) })).toBe(true);
  });
});
