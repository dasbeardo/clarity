import { beforeEach, describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, insertNewlineAndIndent, undo } from '@codemirror/commands';
import { indentOnInput, indentUnit, syntaxTree } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { InstanceStore, instanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { formatDocument } from '../src/editor/format.js';
import { nudgeLine } from '../src/editor/increment.js';
import { clarityLanguage } from '../src/editor/language.js';
import { buildCommands } from '../src/editor/palette.js';
import { findUses } from '../src/editor/variable-links.js';
import { resolveNumeric } from '../src/engine/resolve.js';

let store, parser;
beforeEach(() => {
  store = new InstanceStore();
  parser = new Parser(schemas, store);
});

describe('Instrument voices', () => {
  it('resolves linked controls, scoped overrides and expressions in an ordinary score', () => {
    const result = parser.parse(`oscillator main
loop light
  track keys
    instrument lantern
    note c4
  track pad
    instrument mist
    note c4 for 4
instrument lantern
  color yellow
  voice kalimba
    mallet dawn
    ripple dawn / 2
  pan seat
    position -20
variable dawn = 49 [25, 76]
instrument mist
  variable dawn = 70
  voice aurora
    glow dawn
  release 250`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.loop.tracks.map(t => t.instrument)).toEqual(['lantern', 'mist']);
    expect(Object.keys(store.components.global.oscillators)).toEqual(['main']);
    expect(store.getTriggerAttribute('instrument_mist', 'release')).toBe(250);
    expect(store.getComponent('seat').scopeKey).toBe('instrument_lantern');
    const keys = store.getInstrumentVoice('instrument_lantern');
    const pad = store.getInstrumentVoice('instrument_mist');
    expect(keys.model).toBe('kalimba');
    expect(pad.model).toBe('aurora');
    expect(resolveNumeric(store, keys.attributes.mallet, keys.scopeKey)).toBe(49);
    expect(resolveNumeric(store, keys.attributes.ripple, keys.scopeKey)).toBe(24.5);
    expect(resolveNumeric(store, pad.attributes.glow, pad.scopeKey)).toBe(70);
    expect(result.sourceMap.lineToNode(18)).toMatchObject({ kind: 'variable', override: true, scopeKey: pad.scopeKey });
  });

  it('keeps the model literal and controls independent even across copies and reparses', () => {
    const doc = 'variable kalimba = 20\ninstrument soft\n  voice kalimba\n    mallet kalimba\ninstrument hard\n  voice kalimba';
    const { errors, sourceMap } = parser.parse(doc);
    expect(errors).toEqual([]);
    const soft = store.getInstrumentVoice('instrument_soft');
    const hard = store.getInstrumentVoice('instrument_hard');
    expect(soft.name).not.toBe(hard.name);
    expect(sourceMap.nodeToLine({ kind: 'component', name: hard.name })).toBe(6);
    expect(sourceMap.nodeToLine({ kind: 'attribute', owner: { kind: 'component', name: soft.name }, attribute: 'mallet' })).toBe(4);
    expect(findUses(EditorState.create({ doc }).doc).map(u => u.name)).toEqual(['kalimba']);
    store.updateComponentAttribute(hard.name, 'mallet', 99);
    expect(resolveNumeric(store, soft.attributes.mallet, soft.scopeKey)).toBe(20);
    expect(parser.parse('instrument soft\n  voice aurora').errors).toEqual([]);
    expect(store.getInstrumentVoice('instrument_soft')).toMatchObject({ model: 'aurora', attributes: {} });
    expect(store.getInstrumentVoice('instrument_hard')).toBeNull();
  });

  it.each([
    ['voice kalimba', 1, /directly under an instrument/],
    ['note c4\n  voice aurora', 2, /directly under an instrument/],
    ['instrument x\n  voice', 2, /voice kalimba.*voice aurora/],
    ['instrument x\n  voice constructor\n    glow 10', 2, /Unknown voice/],
    ['instrument x\n  voice aurora\n  voice kalimba', 3, /only one voice/],
    ['instrument x\n  oscillator y\n  voice kalimba', 3, /voice or oscillators/],
    ['instrument x\n  voice kalimba\n  oscillator y', 3, /voice or oscillators/],
    ['instrument x\n  voice kalimba\n    glow 12', 3, /Unknown kalimba setting.*mallet/],
    ['instrument x\n  voice aurora\n    glow missing', 3, /Unknown name/],
    ['instrument x\n  voice aurora\n    variable glow = 10', 3, /line it up with "voice"/],
    ['instrument x\n  voice aurora\n    glow 10\n      modulation velocity', 4, /can't be modulated/],
  ])('diagnoses %s on the offending line', (doc, line, message) => {
    expect(parser.parse(doc).errors).toEqual([{ line, message: expect.stringMatching(message) }]);
  });

  it('uses the last setting when a literal replaces a linked control', () => {
    const { errors, warnings } = parser.parse('variable dawn = 49\ninstrument mist\n  voice aurora\n    glow dawn\n    glow 71');
    expect(errors).toEqual([]);
    expect(warnings.map(w => w.line)).toEqual([5]);
    expect(store.getInstrumentVoice('instrument_mist').attributes.glow.value).toBe(71);
  });

  it('resolves any valid variable name even if it shadows an object method', () => {
    const doc = 'variable hasOwnProperty = 64\ninstrument keys\n  voice kalimba\n    mallet hasOwnProperty';
    expect(parser.parse(doc).errors).toEqual([]);
    const keys = store.getInstrumentVoice('instrument_keys');
    expect(resolveNumeric(store, keys.attributes.mallet, keys.scopeKey)).toBe(64);
  });

  it('clamps literal controls and editor nudges to the model range', () => {
    const { errors, warnings, sourceMap } = parser.parse('instrument keys\n  voice kalimba\n    mallet 102\n    linger -1');
    expect(errors).toEqual([]);
    expect(warnings.map(w => w.line)).toEqual([3, 4]);
    const { attributes } = store.getInstrumentVoice('instrument_keys');
    expect(attributes.mallet.value).toBe(100);
    expect(attributes.linger.value).toBe(0);
    expect(nudgeLine('    mallet 99', 12, sourceMap.lineToNode(3), 1, true).insert).toBe('100');
    expect(nudgeLine('    linger 0', 11, sourceMap.lineToNode(4), -1).insert).toBe('0');
  });
});

describe('Voice editing', () => {
  it('indents a voice, styles the model literal and preserves macro nesting on format', () => {
    const doc = 'instrument keys';
    let state = EditorState.create({
      doc, selection: { anchor: doc.length },
      extensions: [clarityLanguage, indentUnit.of('  '), indentOnInput()],
    });
    for (const c of '\nvoice kalimba\nmallet 40\npan seat\nposition 10') {
      if (c === '\n') insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
      else state = state.update(state.replaceSelection(c), { userEvent: 'input.type' }).state;
    }
    const expected = 'instrument keys\n  voice kalimba\n    mallet 40\n  pan seat\n    position 10';
    expect(state.doc.toString()).toBe(expected);
    expect(formatDocument(expected.replace('  voice', '\tvoice'))).toBe(expected + '\n');
    const tokens = [];
    highlightTree(syntaxTree(state), classHighlighter, (from, to, cls) => tokens.push([state.sliceDoc(from, to), cls]));
    expect(tokens).toContainEqual(['voice', 'tok-keyword']);
    expect(tokens).toContainEqual(['kalimba', 'tok-string']);
  });

  it.each(['Wire', 'Kalimba', 'Aurora'])('adds %s from the slash palette in one undoable edit', label => {
    const model = label.toLowerCase();
    const doc = `instrument ${model}\n  voice ${model}`;
    new Parser(schemas, instanceStore).parse(doc);
    const view = { state: EditorState.create({ doc, extensions: [history()] }), focus() {} };
    view.dispatch = spec => { view.state = view.state.update(spec).state; };
    buildCommands().find(c => c.name === 'New ' + label).run(view);
    const text = view.state.doc.toString();
    expect(text).toContain(`instrument ${model}2\n  voice ${model}\n`);
    expect(parser.parse(text).errors).toEqual([]);
    expect(Object.keys(store.getInstrumentVoice('instrument_' + model + '2').attributes))
      .toEqual(Object.keys(schemas.VOICE_SCHEMAS[model].attributes));
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
    instanceStore.reset();
  });
});
