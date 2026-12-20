import { ChangeSet } from '@codemirror/state';
import { InstanceStore } from '../dsl/instance-store.js';
import { Parser } from '../dsl/parser.js';
import * as schemas from '../dsl/schemas.js';
import { newInstrument, TRACK_INSTRUMENTS } from '../track-instruments.js';
import { changeTrackInstrument, loopSounds } from './loop-edits.js';

// A picker can outlive the line that opened it. Never use a stale source
// position to rewrite a different part (or a flat loop).
function matches(doc, line, kind, name) {
  if (!line || line > doc.lines) return false;
  const fields = doc.line(line).text.trim().split(/\s+/, 2);
  return fields[0] === kind && fields[1] === name;
}

// Prepare the exact edit Keep will dispatch. Browsing must never reset the
// live store or reserve names in the document.
export function prepareInstrumentChoice(doc, track, value, engine) {
  if (!track || typeof value !== 'string' || value === (track.instrument ?? '')) return null;
  if (!matches(doc, track.line, 'track', track.name)) return null;
  if (track.instrument && !matches(doc, track.instrumentLine, 'instrument', track.instrument)) return null;
  if (!value.startsWith('new:')) {
    const { names, hasGlobal } = loopSounds(engine.store);
    if (value ? !names.includes(value) : !hasGlobal) return null;
    const changes = changeTrackInstrument(doc, track, value);
    return { name: value, patch: engine.instrumentFor(value), changes };
  }

  const template = value.slice(4);
  if (!Object.hasOwn(TRACK_INSTRUMENTS, template)) return null;
  const { name, definition } = newInstrument(template, engine.store);
  const changes = changeTrackInstrument(doc, track, name, definition);
  // Parse the whole proposed score, including renamed modulation references.
  // The patch can own this private snapshot directly.
  const next = ChangeSet.of(changes, doc.length).apply(doc);
  const store = new InstanceStore();
  const result = new Parser(schemas, store).parse(next.toString());
  if (!result.success) return null;
  return { name, patch: { name, scopeKey: 'instrument_' + name, store }, changes };
}

// Keep the menu action outside both the playable strip and arrow navigation.
// The colon also keeps it distinct from a real instrument named "parts".
export const PARTS_ACTION = 'action:parts';
export const isSoundOption = option => !option.disabled && option.value !== PARTS_ACTION;

// The picker owns the order. An empty value can be a playable global patch
// or a disabled prompt, so test disabled explicitly.
export function adjacentInstrument(options, value, direction) {
  const choices = Array.from(options).filter(isSoundOption);
  if (!choices.length) return null;
  const current = choices.findIndex(option => option.value === value);
  if (current < 0) return (direction < 0 ? choices.at(-1) : choices[0]).value;
  return choices[(current + direction + choices.length) % choices.length].value;
}
