/**
 * Controller drawings (src/controllers/): every module passes the spec,
 * every module file is listed, and binding a part writes the language
 * Clarity already reads.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONTROLLERS, matchController, genericController, withLearned } from '../src/controllers/index.js';
import { validateController, keyGeometry, controlMatches, readMessage, messageOf, KINDS } from '../src/controllers/spec.js';
import {
  targetOf, bindingOf, noteName, setAttribute, removeSection, addVariable, wireSetting, freeName, ccChoices,
} from '../src/ui/controller-bind.js';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { PRESETS } from '../src/presets.js';

schemas.initializeChordValues();

const DIR = join(import.meta.dirname, '..', 'src', 'controllers');
const moduleFiles = readdirSync(DIR).filter(f => f.endsWith('.js') && f !== 'index.js' && f !== 'spec.js');

function parse(text) {
  const store = new InstanceStore();
  const result = new Parser(schemas, store).parse(text);
  return { store, result };
}

describe('every controller module', () => {
  it.each(moduleFiles)('%s passes the spec', async (file) => {
    const mod = await import(pathToFileURL(join(DIR, file)).href);
    expect(validateController(mod.default)).toEqual([]);
  });

  it.each(moduleFiles)('%s is listed in src/controllers/index.js', async (file) => {
    const mod = await import(pathToFileURL(join(DIR, file)).href);
    expect(CONTROLLERS).toContain(mod.default);
  });

  it('ids are unique across modules', () => {
    const ids = CONTROLLERS.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the generic drawing passes too, with whatever it has seen', () => {
    expect(validateController(genericController())).toEqual([]);
    const ccs = Array.from({ length: 20 }, (_, i) => i + 1).concat(64);
    const pads = Array.from({ length: 16 }, (_, i) => 36 + i);
    expect(validateController(genericController({ ccs, pads }))).toEqual([]);
  });
});

describe('the validator', () => {
  const good = () => ({
    id: 'tiny', name: 'Tiny', maker: 'Nobody', match: ['tiny'], width: 100, height: 50,
    controls: [
      { id: 'k1', kind: 'knob', cc: 10, x: 5, y: 5, w: 10, h: 10 },
      { id: 'keys', kind: 'keys', from: 60, to: 72, x: 5, y: 20, w: 90, h: 25 },
    ],
  });

  it('passes a minimal module', () => {
    expect(validateController(good())).toEqual([]);
  });

  it('catches the usual mistakes', () => {
    const cases = [
      [c => { c.controls[0].kind = 'slider'; }, /kind "slider"/],
      [c => { c.controls[0].cc = 128; }, /cc must be 0 to 127/],
      [c => { c.controls[0].x = 95; }, /outside/],
      [c => { c.controls[1].id = 'k1'; }, /used twice/],
      [c => { c.controls[0].y = 22; }, /overlap/],
      [c => { c.controls[0].note = 60; }, /exactly one/],
      [c => { c.controls[1].to = 50; }, /from below to/],
      [c => { c.match = ['Tiny']; }, /lower-case/],
      [c => { c.controls[0].channel = 0; }, /channel/],
      [c => { c.controls[0].bank = 'b'; }, /bank "b"/],
      [c => { delete c.maker; }, /maker/],
    ];
    for (const [spoil, message] of cases) {
      const c = good();
      spoil(c);
      expect(validateController(c).join('\n')).toMatch(message);
    }
  });

  it('lets controls in different banks share a place', () => {
    const c = good();
    c.banks = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    c.controls.push(
      { id: 'p1', kind: 'pad', note: 36, channel: 10, bank: 'a', x: 30, y: 5, w: 10, h: 10 },
      { id: 'p9', kind: 'pad', note: 44, channel: 10, bank: 'b', x: 30, y: 5, w: 10, h: 10 },
    );
    expect(validateController(c)).toEqual([]);
  });

  it('knows each kind the README lists', () => {
    expect(Object.keys(KINDS)).toEqual(['keys', 'knob', 'fader', 'strip', 'pad', 'button', 'pedal']);
  });
});

describe('the MiniLab mkII', () => {
  const mini = CONTROLLERS.find(c => c.id === 'arturia-minilab-mk2');

  it('is found from its port name', () => {
    expect(matchController('Arturia MiniLab mkII')).toBe(mini);
    expect(matchController('MiniLab mkII MIDI 1')).toBe(mini);
    expect(matchController('Launchkey Mini')).toBe(null);
  });

  it('has 25 keys from C3, 16 knobs, 16 pads in two banks, two strips and sustain', () => {
    const keys = mini.controls.find(k => k.kind === 'keys');
    expect(keyGeometry(keys)).toHaveLength(25);
    expect(noteName(keys.from)).toBe('c3');
    expect(mini.controls.filter(k => k.kind === 'knob')).toHaveLength(16);
    const pads = mini.controls.filter(k => k.kind === 'pad');
    expect(pads.map(p => p.note)).toEqual(Array.from({ length: 16 }, (_, i) => 36 + i));
    expect(new Set(pads.map(p => p.bank))).toEqual(new Set(['a', 'b']));
    expect(mini.controls.find(k => k.id === 'mod').cc).toBe(1);
    expect(mini.controls.find(k => k.id === 'pitch').bend).toBe(true);
    expect(mini.controls.find(k => k.id === 'sustain').cc).toBe(64);
  });

  it('knob 2 is cc 74, as the MIDI Controller starter expects', () => {
    expect(mini.controls.find(k => k.id === 'knob-2').cc).toBe(74);
  });

  it('matches incoming messages to parts, and learned numbers replace factory ones', () => {
    const pad3 = mini.controls.find(k => k.id === 'pad-3');
    expect(controlMatches(pad3, readMessage([0x99, 38, 100]))).toBe(true);
    expect(controlMatches(pad3, readMessage([0x90, 38, 100]))).toBe(false); // channel 1
    const keys = mini.controls.find(k => k.kind === 'keys');
    expect(controlMatches(keys, readMessage([0x90, 60, 90]))).toBe(true);
    const learned = withLearned(mini, { 'knob-1': 30 });
    expect(learned.controls.find(k => k.id === 'knob-1').cc).toBe(30);
    expect(mini.controls.find(k => k.id === 'knob-1').cc).toBe(112);
  });
});

describe('binding a part writes the language', () => {
  const starter = PRESETS.find(p => p.name === 'MIDI Controller').doc;

  it('reads what the MIDI Controller starter binds', () => {
    const { store } = parse(starter);
    expect(bindingOf(targetOf({ type: 'cc', number: 74 }), store)).toMatchObject({ bound: true, label: 'brightness', scopeKey: 'cc_74' });
    expect(bindingOf(targetOf({ type: 'note', number: 38, channel: 10 }), store)).toMatchObject({ bound: true, label: 'dominant7' });
    expect(bindingOf(targetOf({ type: 'note', number: 46, channel: 10 }), store)).toMatchObject({ bound: true, label: 'major arp' });
    expect(bindingOf(targetOf({ type: 'note', number: 50, channel: 10 }), store).bound).toBe(false);
    expect(bindingOf(targetOf({ type: 'bend' }), store)).toMatchObject({ value: 2, scopeKey: 'master' });
    expect(bindingOf(targetOf({ type: 'note', number: 60, channel: 1 }), store).bound).toBe(false);
  });

  it('a knob on a new cc adds a cc section after the others, and it parses', () => {
    const next = setAttribute(starter, 'cc 18', 'controls', 'space');
    expect(next).toContain('cc 76\n  controls space\ncc 18\n  controls space\n');
    const { store, result } = parse(next);
    expect(result.errors).toEqual([]);
    expect(bindingOf(targetOf({ type: 'cc', number: 18 }), store).label).toBe('space');
  });

  it('rebinding a knob changes only its value', () => {
    const next = setAttribute(starter, 'cc 74', 'controls', 'bite');
    expect(next.split('\n').length).toBe(starter.split('\n').length);
    expect(next).toContain('cc 74\n  controls bite');
  });

  it('a pad takes a chord and a play mode; removing it takes the section out', () => {
    let next = setAttribute(starter, 'pad 13', 'chord', 'sus4');
    next = setAttribute(next, 'pad 13', 'mode', 'arp');
    expect(next).toContain('pad 13\n  mode arp\n  chord sus4');
    expect(parse(next).result.errors).toEqual([]);
    expect(removeSection(next, 'pad 13')).toBe(starter);
  });

  it('a key becomes a note section', () => {
    const doc = 'oscillator a\n  wave sine\n';
    const next = setAttribute(doc, `note ${noteName(62)}`, 'chord', 'minor');
    expect(next).toBe('oscillator a\n  wave sine\n\nnote d4\n  chord minor\n');
    expect(parse(next).result.errors).toEqual([]);
  });

  it('the pitch strip sets master bend', () => {
    const next = setAttribute(starter, 'master', 'bend', 12);
    expect(next).toContain('  bend 12');
    expect(parse(next).store.getTriggerAttribute('master', 'bend')).toBe(12);
  });

  it('a knob can take over a setting through a new variable', () => {
    const doc = 'oscillator body\n  wave sawtooth\n\nlowpass tone\n  frequency 1200 # warm\n\nmaster\n  filter tone\n';
    const { store, result } = parse(doc);
    const s = ccChoices(store, result.sourceMap).settings.find(x => x.component === 'tone' && x.attribute === 'frequency');
    expect(s).toMatchObject({ type: 'lowpass', value: 1200 });
    const name = freeName('tone_frequency', new Set(store.nameRegistry.keys()));
    const next = wireSetting(doc, { cc: 74, ...s, name });
    expect(next).toContain('variable tone_frequency = 1200 [');
    expect(next).toContain('  frequency tone_frequency # warm');
    expect(next).toContain('cc 74\n  controls tone_frequency');
    const after = parse(next);
    expect(after.result.errors).toEqual([]);
    expect(after.result.warnings).toEqual([]);
  });

  it('a new variable goes after the others, or at the top under the opening comment', () => {
    expect(addVariable(starter, 'knob_5', 50, 0, 100)).toContain('variable space = 30 [0, 100]\nvariable knob_5 = 50 [0, 100]');
    expect(addVariable('# hi\n\noscillator a\n', 'x', 1, 0, 2)).toBe('# hi\n\nvariable x = 1 [0, 2]\n\noscillator a\n');
  });

  it('names never collide', () => {
    expect(freeName('knob_1', new Set(['knob_1', 'knob_1_2']))).toBe('knob_1_3');
    expect(freeName('Knob 3', new Set())).toBe('knob_3');
  });

  it('messageOf reads every message form', () => {
    expect(messageOf({ kind: 'knob', cc: 7 })).toEqual({ type: 'cc', number: 7, channel: null });
    expect(messageOf({ kind: 'strip', bend: true, channel: 2 })).toEqual({ type: 'bend', channel: 2 });
  });
});
