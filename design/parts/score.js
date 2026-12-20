// This study accepts a closed set of parts from two real scores. The only
// things that travel in a Parts link are musical choices, never executable text.
import * as schema from '../../src/dsl/schemas.js';
import { Parser } from '../../src/dsl/parser.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { PRESETS } from '../../src/presets.js';
import { TRACK_INSTRUMENTS } from '../../src/track-instruments.js';
import { midiToNoteName } from '../../src/engine/engine.js';

schema.initializeChordValues();
export function parse(text, store = new InstanceStore()) {
  const score = new Parser(schema, store).parse(text);
  if (score.errors.length) throw Error(JSON.stringify(score.errors));
  return score;
}
const starter = (name) => PRESETS.find((p) => p.name === name).doc;
const day = starter('Daybreak');
const first = starter('First Light');
const tracks = (text) => parse(text).loop.tracks;
const [melody, chords] = tracks(day);
const [keys, horizon, bass, lead] = tracks(first);
export const candidates = [keys, bass, lead, horizon, melody, chords];
export const initial = [melody, chords];
export const names = candidates.map((t) => t.instrument);
export const modes = ['sound', 'notes', 'both'];
export const sourceOf = (track) => (candidates.indexOf(track) < 4 ? 'first light' : 'daybreak');
export const beats = (track) => track.step * track.length * 4;
export const definition = (name) =>
  TRACK_INSTRUMENTS[name] ?? day.split('\n\n').find((block) => block.startsWith('instrument ' + name + '\n'));
const header = day.slice(0, day.indexOf('loop daybreak'));
const extras = names.slice(0, 4).map(definition);
export function catalogue() {
  const store = new InstanceStore();
  parse([day, ...extras].join('\n\n'), store);
  return store;
}
export const initialChoices = () => initial.map((t, i) => ({ sound: 4 + i, notes: 4 + i, level: t.volume }));
export function goodChoice(c) {
  const valid = (i) => Number.isInteger(i) && i >= 0 && i < candidates.length;
  return c && valid(c.sound) && valid(c.notes) && Number.isInteger(c.level) && c.level >= 1 && c.level <= 100;
}
export function validPair(data) {
  return Array.isArray(data) && data.length === 2 && data.every(goodChoice);
}
export function lift(original, source, mode) {
  return {
    ...original,
    sound: mode === 'notes' ? original.sound : source.sound,
    notes: mode === 'sound' ? original.notes : source.notes,
  };
}
export function material(c, index) {
  return { ...candidates[c.notes], instrument: names[c.sound], volume: c.level, name: initial[index].name };
}
export function textOf(track) {
  const lines = [
    '  track ' + track.name,
    '    instrument ' + track.instrument,
    '    volume ' + track.volume,
    '    step 1/' + Math.round(1 / track.step),
  ];
  let lastLine;
  for (const event of track.events) {
    // Preserve the blank lines that mark the starter's musical phrases.
    if (event.line > lastLine + 1) lines.push('');
    lastLine = event.line;
    const root = event.midi == null ? 'rest' : 'note ' + midiToNoteName(event.midi);
    lines.push(
      '    ' +
        root +
        (event.chord ? ' chord ' + event.chord : '') +
        (event.duration === 1 ? '' : ' for ' + event.duration),
    );
  }
  return lines.join('\n');
}
// The score contains only used instruments. Nested
// envelopes, filters and pan travel with their owning definition.
export function scoreFor(pair) {
  const taken = pair.map(material);
  const used = [...new Set(taken.map((t) => t.instrument))];
  const start = header.split('\n\n').filter((block) => {
    if (block.startsWith('instrument ')) return used.includes(block.split('\n')[0].slice(11));
    if (block.includes('variable dawn')) return used.includes('lantern') || used.includes('mist');
    return block.trim();
  });
  start.push(...used.filter((n) => TRACK_INSTRUMENTS[n]).map(definition));
  return start.join('\n\n') + '\n\nloop daybreak\n' + taken.map(textOf).join('\n');
}

export const key = (c) => [c.sound, c.notes, c.level].join('-');
export const fromTrack = (i) => ({ sound: i, notes: i, level: candidates[i].volume });
export const identical = (a, b) => key(a) === key(b);
export const label = (c) => names[c.sound] + ' · ' + candidates[c.notes].name;
export function asLink(pair) {
  return pair.map(key).join('_');
}
export function fromPart(raw) {
  if (!/^\d-\d-\d{1,3}$/.test(raw)) return null;
  const [sound, notes, level] = raw.split('-').map(Number);
  const c = { sound, notes, level };
  return goodChoice(c) ? c : null;
}
export function fromLink(raw) {
  if (!/^\d-\d-\d{1,3}_\d-\d-\d{1,3}$/.test(raw)) return null;
  const pair = raw.split('_').map(fromPart);
  return validPair(pair) ? pair : null;
}
