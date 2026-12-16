import { CHORD_DEFINITIONS } from './chords.js';
import { noteNameToMidi } from '../engine/voicing.js';

export const MAX_LOOP_STEPS = 256;
export const MAX_LOOP_TRACKS = 8;
const chords = new Map(CHORD_DEFINITIONS.map(c => [c.name, c.semitones]));
export const scoreIdentifier = /^[a-zA-Z_][\w-]*$/;

function phrase(name, line, step = 1/8) {
  return { name, line, endLine: line, step, stepLine: null, length: 0, events: [] };
}

// A space before a comment keeps accidentals like c#4 intact.
const code = line => line.replace(/(?:^|\s)#.*/, '').trim();

/** Read one block, keeping its score separate from the instrument store. */
export function parseLoop(lines, index, getIndent, { errors, sourceMap }) {
  const header = code(lines[index]);
  const name = header.slice(4).trim();
  const line = index + 1;
  const loop = phrase(name, line);
  const error = (line, message) => errors.push({ line, message });

  if (getIndent(lines[index])) error(line, 'Start the loop at the left margin.');
  if (!scoreIdentifier.test(name)) error(line, 'Give the loop a name, e.g. "loop dusk".');

  // Collect significant lines so a held root can see its first chord even
  // across blank lines and comments. The next top-level section ends the loop.
  const rows = [];
  for (let i = index; i < lines.length; i++) {
    const text = code(lines[i]);
    if (!text) continue;
    const indent = getIndent(lines[i]);
    if (i > index && !indent) break;
    const attribute = text.split(/\s+/, 1)[0];
    sourceMap.set(i + 1, { kind: 'loop', name, line: i + 1, attribute });
    loop.endLine = i + 1;
    if (i > index) rows.push({ text, indent, line: i + 1, attribute });
  }

  if (!rows.some(row => row.attribute === 'track')) {
    readEvents(loop, rows, error, 'loop');
    return loop;
  }

  // Each track starts at step zero. An inherited step has no stepLine of
  // its own, so changing it in the strip only writes to that track.
  loop.tracks = [];
  const names = new Set();
  const level = rows[0].indent;
  let i = 0;
  while (i < rows.length) {
    const row = rows[i++];
    if (row.attribute === 'step') {
      if (loop.tracks.length) error(row.line, 'Set the shared step before the first track, or indent it inside a track.');
      else readStep(loop, row, error, 'loop');
      continue;
    }
    if (row.attribute !== 'track') {
      if (['phrase', 'note', 'rest', 'chord', 'volume', 'instrument'].includes(row.attribute)) {
        error(row.line, `Indent "${row.attribute}" inside a track.`);
      } else {
        error(row.line, 'Start a part with a track name, e.g. "track bass".');
      }
      continue;
    }
    if (row.indent !== level) error(row.line, 'Align each track with the other tracks and the shared step.');
    const name = row.text.slice(5).trim();
    if (!scoreIdentifier.test(name)) error(row.line, 'Give the track a name, e.g. "track bass".');
    else if (names.has(name)) error(row.line, `A track named "${name}" already exists. Give each track a different name.`);
    names.add(name);
    if (loop.tracks.length === MAX_LOOP_TRACKS) {
      error(row.line, `Use at most ${MAX_LOOP_TRACKS} tracks per loop.`);
      break;
    }
    const track = phrase(name, row.line, loop.step);
    sourceMap.get(row.line).track = name;
    const body = [];
    while (i < rows.length && rows[i].indent > level && rows[i].attribute !== 'track') {
      const child = rows[i++];
      sourceMap.get(child.line).track = name;
      body.push(child);
      track.endLine = child.line;
    }
    readTrack(track, body, error, sourceMap);
    loop.tracks.push(track);
  }
  return loop;
}

function readTrack(track, rows, error, sourceMap) {
  if (!rows.some(row => row.attribute === 'phrase')) return readEvents(track, rows, error, 'track');

  // Settings belong to the track. Resolve them once so even a step written
  // after the last phrase applies to every phrase on this track.
  const level = rows[0].indent;
  const settings = [];
  const names = new Set();
  track.phrases = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i++];
    if (row.indent !== level) {
      error(row.line, 'Align each phrase and setting directly under the track.');
    } else if (row.attribute === 'phrase') {
      const name = row.text.slice(6).trim();
      if (!scoreIdentifier.test(name)) error(row.line, 'Give the phrase a name, e.g. "phrase verse".');
      else if (names.has(name)) error(row.line, `The track "${track.name}" already has a phrase named "${name}".`);
      names.add(name);
      sourceMap.get(row.line).phrase = name;
      const body = [];
      while (i < rows.length && rows[i].indent > level) {
        const child = rows[i++];
        sourceMap.get(child.line).phrase = name;
        body.push(child);
      }
      const part = { name, line: row.line, endLine: body.at(-1)?.line ?? row.line, length: 0, events: [] };
      readEvents(part, body, error, 'phrase');
      track.phrases.push(part);
    } else if (['step', 'volume', 'instrument'].includes(row.attribute)) {
      settings.push(row);
    } else {
      error(row.line, 'Put all notes and rests inside a phrase when using named phrases.');
    }
  }
  readEvents(track, settings, error, 'track');
  for (const part of track.phrases) part.step = track.step;
  // A bare track reference plays its first phrase, including in free loops.
  if (track.phrases.length) {
    track.length = track.phrases[0].length;
    track.events = track.phrases[0].events;
  }
}

function readStep(part, { line, text }, error, kind) {
  const match = /^step\s+1\/(1|2|4|8|16|32)$/.exec(text);
  if (part.stepLine !== null) error(line, `Set the step size only once per ${kind}.`);
  else if (!match) error(line, 'Use a step of 1/1, 1/2, 1/4, 1/8, 1/16 or 1/32.');
  else part.step = 1 / Number(match[1]);
  part.stepLine ??= line;
}

function readEvents(part, rows, error, kind) {
  function add(line, root, chord = null, count = '1', groupLine = null) {
    const duration = Number(count);
    if (!/^[1-9]\d*$/.test(count)) {
      return error(line, 'Use a positive whole number of steps, e.g. "for 2".');
    }
    if (part.length + duration > MAX_LOOP_STEPS) {
      return error(line, `Shorten this ${kind} to at most ${MAX_LOOP_STEPS} steps.`);
    }
    if (chord && !chords.has(chord)) {
      return error(line, `Unknown chord "${chord}". Use a named chord such as "major7" or "minor".`);
    }
    const { midi, pitch } = root;
    if (chord && chords.get(chord).some(interval => midi + interval > 127)) {
      return error(line, 'This chord exceeds MIDI note 127. Lower the root.');
    }
    part.events.push({ midi, pitch, chord, start: part.length, duration, line, groupLine });
    part.length += duration;
  }

  const level = rows[0]?.indent;
  let held = null;
  for (const [i, row] of rows.entries()) {
    const { line, text, indent, attribute } = row;
    if (attribute === 'phrase') {
      error(line, 'Indent each phrase directly under a track, e.g. "track keys" then "phrase verse".');
      continue;
    }
    if (kind === 'phrase' && ['step', 'instrument', 'volume'].includes(attribute)) {
      error(line, `Set "${attribute}" on the track, aligned with its phrase names.`);
      continue;
    }
    if (indent > level) {
      const match = /^chord\s+(\S+)(?:\s+for\s+(\S+))?$/.exec(text);
      if (!held || indent !== held.indent || !match) {
        error(line, 'Indent only chord changes under a bare note, e.g. "note g3" then "chord sus4 for 2".');
      } else {
        add(line, held, match[1], match[2], held.line);
      }
      continue;
    }
    held = null;
    if (indent < level) {
      error(line, 'Align settings, notes and rests at the same indentation.');
    } else if (attribute === 'step') {
      readStep(part, row, error, kind);
    } else if (attribute === 'instrument') {
      const name = text.slice(attribute.length).trim();
      if (kind !== 'track') error(line, 'Choose an instrument inside a track, or define one at the left margin.');
      else if (part.instrumentLine) error(line, 'Choose only one instrument per track.');
      else if (!scoreIdentifier.test(name)) error(line, 'Choose an instrument by name, e.g. "instrument tines".');
      else {
        part.instrument = name;
        part.instrumentLine = line;
      }
    } else if (attribute === 'volume') {
      const match = /^volume\s+(\d+)$/.exec(text);
      if (kind !== 'track') error(line, 'Use volume inside a track or set it on master.');
      else if (part.volumeLine) error(line, 'Set volume only once per track.');
      else if (!match || Number(match[1]) > 100) error(line, 'Set track volume to a whole number from 0 to 100.');
      else {
        part.volume = Number(match[1]);
        part.volumeLine = line;
      }
    } else if (attribute === 'rest') {
      const match = /^rest(?:\s+for\s+(\S+))?$/.exec(text);
      if (match) add(line, { midi: null, pitch: null }, null, match[1]);
      else error(line, 'Write "rest" or "rest for 2".');
    } else if (attribute === 'note') {
      const match = /^note\s+(\S+)(?:\s+chord\s+(\S+))?(?:\s+for\s+(\S+))?$/.exec(text);
      if (!match) {
        error(line, 'Give the note a pitch, e.g. "note c4" or "note c4 chord major7 for 4".');
        continue;
      }
      const pitch = match[1].toLowerCase();
      const midi = noteNameToMidi(pitch);
      if (midi === null || midi < 0 || midi > 127) {
        error(line, `Invalid pitch "${pitch}". Use a note with an octave from c-1 to g9 (MIDI 0–127).`);
      } else if (!match[2] && !match[3] && rows[i + 1]?.indent > level) {
        held = { midi, pitch, line, indent: rows[i + 1].indent };
      } else {
        add(line, { midi, pitch }, match[2], match[3]);
      }
    } else if (kind === 'phrase') {
      error(line, 'Write a note or rest inside a phrase. Indent chord changes under a note.');
    } else {
      error(line, kind === 'track' ? 'Expected instrument, step, volume, note or rest. Indent chord changes under a note.'
        : 'Expected step, track, note or rest. Indent chord changes under a note.');
    }
  }
}
