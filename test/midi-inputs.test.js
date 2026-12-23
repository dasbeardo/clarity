/**
 * MIDI inputs on and off (src/midi-inputs.js), which note is which pad per
 * device (src/midi-pads.js), and the EP-133's drawing.
 */
import { describe, it, expect } from 'vitest';
import { inputsOff, isInputOn, setInputOn, learnedPads, saveLearnedPads } from '../src/midi-inputs.js';
import { padFor, learnPad } from '../src/midi-pads.js';
import { matchController, CONTROLLERS, genericController } from '../src/controllers/index.js';
import { validateController, messageOf } from '../src/controllers/spec.js';
import { targetOf } from '../src/ui/controller-bind.js';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';

function memory() {
  const data = new Map();
  return { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
}

describe('inputs on and off', () => {
  it('every input is on until turned off, remembered by name', () => {
    const storage = memory();
    expect(isInputOn('EP-133', storage)).toBe(true);
    setInputOn('EP-133', false, storage);
    expect(isInputOn('EP-133', storage)).toBe(false);
    expect(isInputOn('Arturia MiniLab mkII', storage)).toBe(true);
    expect([...inputsOff(storage)]).toEqual(['EP-133']);
    setInputOn('EP-133', true, storage);
    expect(isInputOn('EP-133', storage)).toBe(true);
  });

  it('survives a damaged store', () => {
    const storage = memory();
    storage.setItem('hotmix.midi.off', '{nope');
    expect(inputsOff(storage).size).toBe(0);
  });
});

describe('which note is which pad', () => {
  const ep = matchController('EP-133 K.O. II');

  it('the usual pads: channel 10, notes 36-51', () => {
    expect(padFor({ channel: 10, note: 36 })).toBe(1);
    expect(padFor({ channel: 10, note: 51 })).toBe(16);
    expect(padFor({ channel: 10, note: 52 })).toBe(null);
    expect(padFor({ channel: 1, note: 36 })).toBe(null);
  });

  it('the EP-133 is found by its port name, and its pads are pads on channel 1', () => {
    expect(ep?.id).toBe('teenage-engineering-ep-133');
    expect(matchController('EP-133')?.id).toBe('teenage-engineering-ep-133');
    // Group A: "." is note 36, pad 1; "9" is note 47, pad 12
    expect(padFor({ controller: ep, channel: 1, note: 36 })).toBe(1);
    expect(padFor({ controller: ep, channel: 1, note: 47 })).toBe(12);
    // Groups B, C, D carry on from 13
    expect(padFor({ controller: ep, channel: 1, note: 48 })).toBe(13);
    expect(padFor({ controller: ep, channel: 1, note: 83 })).toBe(48);
    // Any channel: a sound's MIDI channel can be changed on the device
    expect(padFor({ controller: ep, channel: 5, note: 40 })).toBe(5);
    expect(padFor({ controller: ep, channel: 1, note: 84 })).toBe(null);
  });

  it('its drawing passes the spec, with four groups of twelve', () => {
    expect(validateController(ep)).toEqual([]);
    expect(ep.controls.filter(k => k.kind === 'pad')).toHaveLength(48);
    expect(ep.banks.map(b => b.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(CONTROLLERS).toContain(ep);
  });

  it('clicking an EP-133 pad binds the pad it is in the document', () => {
    const nine = ep.controls.find(k => k.id === 'pad-a-9');
    expect(targetOf(messageOf(nine))).toMatchObject({ kind: 'pad', header: 'pad 12' });
    const dotD = ep.controls.find(k => k.id === 'pad-d-dot');
    expect(targetOf(messageOf(dotD))).toMatchObject({ kind: 'pad', header: 'pad 37' });
  });

  it('the language takes pads up to 64', () => {
    schemas.initializeChordValues();
    const store = new InstanceStore();
    const result = new Parser(schemas, store).parse('pad 48\n  chord minor\n');
    expect(result.errors || []).toEqual([]);
    expect(store.components.triggers.pad_48).toBeTruthy();
  });

  it('pads learned for an unknown device are numbered in the order hit', () => {
    let learned = learnPad([], { channel: 3, note: 60 });
    learned = learnPad(learned, { channel: 3, note: 62 });
    learned = learnPad(learned, { channel: 3, note: 60 }); // again: no change
    expect(learned).toEqual([{ channel: 3, note: 60 }, { channel: 3, note: 62 }]);
    expect(padFor({ learned, channel: 3, note: 62 })).toBe(2);
    expect(padFor({ learned, channel: 4, note: 62 })).toBe(null);
    // A drawing's own pads win over learned ones
    const ep = matchController('EP-133');
    expect(padFor({ controller: ep, learned, channel: 1, note: 36 })).toBe(1);
  });

  it('learned pads are kept per device and drawn on the generic drawing', () => {
    const storage = memory();
    saveLearnedPads('Odd Pads', [{ channel: 2, note: 40 }], storage);
    expect(learnedPads('Odd Pads', storage)).toEqual([{ channel: 2, note: 40 }]);
    expect(learnedPads('Other', storage)).toEqual([]);
    const drawing = genericController({ learnedPads: learnedPads('Odd Pads', storage) });
    expect(validateController(drawing)).toEqual([]);
    const pad = drawing.controls.find(k => k.kind === 'pad');
    expect(targetOf(messageOf(pad))).toMatchObject({ kind: 'pad', header: 'pad 1' });
    saveLearnedPads('Odd Pads', [], storage);
    expect(learnedPads('Odd Pads', storage)).toEqual([]);
  });
});
