import { ChangeSet } from '@codemirror/state';
import { InstanceStore } from '../dsl/instance-store.js';
import { Parser } from '../dsl/parser.js';
import * as schemas from '../dsl/schemas.js';
import { PRESETS } from '../presets.js';
import { usesH1 } from '../track-instruments.js';
import { prepareInstrumentChoice } from './instrument-choice.js';
import { changeTrackInstrument, loopSounds } from './loop-edits.js';

const parse = text => new Parser(schemas, new InstanceStore()).parse(text);
const starter = name => parse(PRESETS.find(p => p.name === name).doc).loop.tracks;

// Daybreak's extra stops use local instruments. An ordinary patch named
// lantern or mist doesn't opt a score into the experimental voices.
export function tapeSources(engine) {
  const [keys, horizon, bass, melody] = starter('First Light');
  const { names } = loopSounds(engine.store);
  const local = usesH1(engine.store)
    ? starter('Daybreak').filter(t => names.includes(t.instrument)) : [];
  return [keys, bass, melody, horizon, ...local].map(t => ({
    ...t, value: names.includes(t.instrument) ? t.instrument : 'new:' + t.instrument,
  }));
}

export function acceptsNotes(track, arranged) {
  return !arranged && !track.phrases && track.events.length > 0 &&
    track.events.every(e => !e.groupLine);
}

function lineFor(event) {
  const root = event.pitch ? 'note ' + event.pitch : 'rest';
  return root + (event.chord ? ' chord ' + event.chord : '') +
    (event.duration === 1 ? '' : ' for ' + event.duration);
}

// Only replace event tokens. Keep comments (including inline comments),
// track level, whitespace between sections and unrelated declarations.
function replaceNotes(doc, track, source) {
  const changes = [];
  const notes = source.events.map(lineFor);
  const unit = '1/' + 1 / source.step;
  if (track.stepLine && source.step !== track.step) {
    const line = doc.line(track.stepLine);
    const match = line.text.match(/^(\s*step\s+)(\S+)/);
    if (!match) return null;
    const from = line.from + match[1].length;
    changes.push({ from, to: from + match[2].length, insert: unit });
  }
  for (const [i, e] of track.events.entries()) {
    const line = doc.line(e.line);
    const match = line.text.match(/^(\s*)((?:note|rest)\b.*?)(\s+#.*|\s*)$/);
    if (!match) return null;
    const [, indent, code, comment] = match;
    let insert = notes[i] ?? '';
    if (i === track.events.length - 1 && i + 1 < notes.length) {
      const rest = notes.slice(i + 1).join('\n' + indent);
      if (comment.trim()) changes.push({ from: line.to, insert: '\n' + indent + rest });
      else insert += '\n' + indent + rest;
    }
    if (!i && !track.stepLine && source.step !== track.step) insert = 'step ' + unit + '\n' + indent + insert;
    if (insert === code) continue;
    if (!insert && !comment.trim()) changes.push({ from: line.from - 1, to: line.to, insert });
    else {
      const from = line.from + indent.length;
      changes.push({ from, to: from + code.length, insert });
    }
  }
  return changes;
}

function savedSound(doc, track, source) {
  const name = source.instrument;
  const changes = changeTrackInstrument(doc, track, name, source.definition);
  const next = ChangeSet.of(changes, doc.length).apply(doc);
  const store = new InstanceStore();
  const result = new Parser(schemas, store).parse(next.toString());
  if (!result.success || result.loop?.tracks?.find(t => t.name === track.name)?.instrument !== name) return null;
  return { name, patch: { name, scopeKey: 'instrument_' + name, store }, changes };
}

export function preparePartChoice(doc, track, source, scope, engine, arranged) {
  if (!track || !source || !['sound', 'notes', 'both'].includes(scope)) return null;
  // Collision choices and offsets belong to this immutable document only.
  if (source.saved && source.destination !== doc) return null;
  const changeSound = scope !== 'notes' && track.instrument !== source.instrument;
  const sound = changeSound && (source.saved
    ? savedSound(doc, track, source)
    : prepareInstrumentChoice(doc, track, source.value, engine));
  if (changeSound && !sound) return null;
  if (scope === 'sound') return sound || null;
  if (!acceptsNotes(track, arranged)) return null;
  const notes = replaceNotes(doc, track, source);
  if (!notes) return null;
  if (!notes.length) return sound || null;
  const changes = [...notes, ...[sound?.changes ?? []].flat()].sort((a, b) => a.from - b.from);
  const next = ChangeSet.of(changes, doc.length).apply(doc);
  const result = parse(next.toString());
  const pattern = result.loop?.tracks?.find(t => t.name === track.name);
  // A proposed edit must parse to the same music that was selected.
  if (!result.success || !pattern || pattern.step !== source.step ||
      pattern.events.length !== source.events.length ||
      pattern.events.some((e, i) => lineFor(e) !== lineFor(source.events[i]))) return null;
  return {
    changes, pattern,
    patch: sound ? sound.patch : engine.instrumentFor(track.instrument),
    name: sound ? sound.name : track.instrument,
  };
}
