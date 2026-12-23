/**
 * MIDI inputs can be turned off one by one, remembered by device name in
 * this browser, for when several are plugged in. Off means its messages
 * are ignored; it still shows in the list so it can be turned back on.
 *
 * Also kept here: pads learned for a device that isn't drawn (see
 * src/midi-pads.js), by device name.
 */
const OFF_KEY = 'hotmix.midi.off';
const PADS_KEY = 'hotmix.midi.pads';

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

function read(key, fallback, storage = store()) {
  try { return JSON.parse(storage?.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
function write(key, value, storage = store()) {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* best effort */ }
}

/** Names of the inputs turned off */
export function inputsOff(storage) {
  const list = read(OFF_KEY, [], storage);
  return new Set(Array.isArray(list) ? list : []);
}

export function isInputOn(name, storage) {
  return !inputsOff(storage).has(name);
}

/** Turn an input on or off; returns the new set of names turned off */
export function setInputOn(name, on, storage) {
  const off = inputsOff(storage);
  if (on) off.delete(name);
  else off.add(name);
  write(OFF_KEY, [...off].sort(), storage);
  return off;
}

/** Pads learned for a device: [{ channel, note }] */
export function learnedPads(name, storage) {
  const all = read(PADS_KEY, {}, storage);
  return Array.isArray(all?.[name]) ? all[name] : [];
}

export function saveLearnedPads(name, list, storage) {
  const all = read(PADS_KEY, {}, storage) || {};
  if (list.length) all[name] = list;
  else delete all[name];
  write(PADS_KEY, all, storage);
}
