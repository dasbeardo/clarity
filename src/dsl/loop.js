import { CHORD_DEFINITIONS } from './chords.js';
import { noteNameToMidi } from '../engine/voicing.js';

export const MAX_LOOP_STEPS = 1024;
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
      if (['phrase', 'note', 'rest', 'chord', 'volume', 'instrument', 'quantize', 'length'].includes(row.attribute)) {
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
    } else if (['step', 'volume', 'instrument', 'quantize'].includes(row.attribute)) {
      settings.push(row);
    } else if (row.attribute === 'length') {
      error(row.line, 'Set the length inside each phrase.');
    } else {
      error(row.line, 'Put all notes and rests inside a phrase when using named phrases.');
    }
  }
  readEvents(track, settings, error, 'track');
  for (const part of track.phrases) {
    part.step = track.step;
    if (part.lengthBars) {
      part.length = Math.min(MAX_LOOP_STEPS, Math.round(part.lengthBars / part.step));
      checkEnd(part, error, 'phrase');
    }
  }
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

// A number of steps: whole or fractional, never zero or negative.
const stepCount = /^\d+(?:\.\d+)?$/;

// A note's options after its pitch, in any order: "chord minor for 2 at 5
// late 0.3 velocity 80". Returns null when a word or value is unknown.
function noteOptions(words) {
  const options = {};
  for (let i = 0; i < words.length; i += 2) {
    const [word, value] = [words[i], words[i + 1]];
    if (!['chord', 'for', 'at', 'late', 'velocity'].includes(word) || value == null || word in options) return null;
    options[word] = value;
  }
  return options;
}

function readEvents(part, rows, error, kind) {
  // Notes without "at" follow one another from the cursor. A note with "at"
  // starts on its own step and leaves the cursor where it was, so notes can
  // overlap. The part lasts until its last note ends, or its "length".
  let cursor = 0, end = 0, lengthLine = null;
  function add(line, root, chord = null, count = '1', groupLine = null, options = {}) {
    if (!stepCount.test(count) || !(Number(count) > 0)) {
      return error(line, 'Use a positive number of steps, e.g. "for 2" or "for 1.5".');
    }
    const duration = Number(count);
    let start = cursor;
    if (options.at != null) {
      if (!/^[1-9]\d*$/.test(options.at)) return error(line, 'Start a note on a whole step from 1, e.g. "at 5".');
      start = Number(options.at) - 1;
    }
    let late = null;
    if (options.late != null) {
      late = Number(options.late);
      if (!/^-?\d*\.?\d+$/.test(options.late) || !(Math.abs(late) < 1)) {
        return error(line, 'Use an offset smaller than one step, e.g. "late 0.3" or "late -0.2".');
      }
    }
    let velocity = null;
    if (options.velocity != null) {
      velocity = Number(options.velocity);
      if (!/^\d+$/.test(options.velocity) || velocity < 1 || velocity > 127) {
        return error(line, 'Set velocity to a whole number from 1 to 127.');
      }
    }
    if (start + duration > MAX_LOOP_STEPS) {
      return error(line, `Shorten this ${kind} to at most ${MAX_LOOP_STEPS} steps.`);
    }
    if (chord && !chords.has(chord)) {
      return error(line, `Unknown chord "${chord}". Use a named chord such as "major7" or "minor".`);
    }
    const { midi, pitch } = root;
    if (chord && chords.get(chord).some(interval => midi + interval > 127)) {
      return error(line, 'This chord exceeds MIDI note 127. Lower the root.');
    }
    const event = { midi, pitch, chord, start, duration, line, groupLine };
    if (options.at != null) event.placed = true;
    if (late) event.late = late;
    if (velocity != null) event.velocity = velocity;
    part.events.push(event);
    if (options.at == null) cursor += duration;
    end = Math.max(end, start + duration);
    if (lengthLine === null) part.length = Math.ceil(Math.max(end, cursor) - 1e-9);
  }

  const level = rows[0]?.indent;
  let held = null;
  for (const [i, row] of rows.entries()) {
    const { line, text, indent, attribute } = row;
    if (attribute === 'phrase') {
      error(line, 'Indent each phrase directly under a track, e.g. "track keys" then "phrase verse".');
      continue;
    }
    if (kind === 'phrase' && ['step', 'instrument', 'volume', 'quantize'].includes(attribute)) {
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
    } else if (attribute === 'quantize') {
      // How much of the written timing to pull onto the grid: 0 plays it as
      // written, 100 on the grid. The offsets stay in the text either way.
      const match = /^quantize\s+(\d+)$/.exec(text);
      if (part.quantizeLine) error(line, `Set quantize only once per ${kind}.`);
      else if (!match || Number(match[1]) > 100) error(line, 'Set quantize to a whole number from 0 (as played) to 100 (on the grid).');
      else {
        part.quantize = Number(match[1]);
        part.quantizeLine = line;
      }
    } else if (attribute === 'length') {
      const match = /^length\s+([1-9]\d*)(?:\s+(bars?|steps?))?$/.exec(text);
      if (lengthLine !== null) error(line, `Set the length only once per ${kind}.`);
      else if (!match) error(line, 'Give the length in steps or bars, e.g. "length 16" or "length 2 bars".');
      else {
        lengthLine = line;
        part.lengthLine = line;
        part.lengthBars = match[2]?.startsWith('bar') ? Number(match[1]) : null;
        part.length = Number(match[1]);
      }
    } else if (attribute === 'rest') {
      const match = /^rest(?:\s+for\s+(\S+))?$/.exec(text);
      if (match) add(line, { midi: null, pitch: null }, null, match[1]);
      else error(line, 'Write "rest" or "rest for 2".');
    } else if (attribute === 'note') {
      const words = text.split(/\s+/);
      const options = words.length > 1 ? noteOptions(words.slice(2)) : null;
      if (!options) {
        error(line, 'Give the note a pitch, e.g. "note c4" or "note c4 chord major7 for 4".');
        continue;
      }
      const pitch = words[1].toLowerCase();
      const midi = noteNameToMidi(pitch);
      if (midi === null || midi < 0 || midi > 127) {
        error(line, `Invalid pitch "${pitch}". Use a note with an octave from c-1 to g9 (MIDI 0–127).`);
      } else if (words.length === 2 && rows[i + 1]?.indent > level) {
        held = { midi, pitch, line, indent: rows[i + 1].indent };
      } else {
        add(line, { midi, pitch }, options.chord, options.for, null, options);
      }
    } else if (kind === 'phrase') {
      error(line, 'Write a note or rest inside a phrase. Indent chord changes under a note.');
    } else {
      error(line, kind === 'track' ? 'Expected instrument, step, volume, quantize, length, note or rest. Indent chord changes under a note.'
        : 'Expected step, quantize, length, track, note or rest. Indent chord changes under a note.');
    }
  }
  // A "length" in bars is counted once the step is known; notes past the
  // end of a set length can't sound.
  if (lengthLine !== null) {
    if (part.lengthBars && part.step) part.length = Math.round(part.lengthBars / part.step);
    if (part.length > MAX_LOOP_STEPS) {
      error(lengthLine, `Shorten this ${kind} to at most ${MAX_LOOP_STEPS} steps.`);
      part.length = MAX_LOOP_STEPS;
    }
    // A phrase's bars wait for its track's step; readTrack checks those.
    if (!part.lengthBars || part.step) checkEnd(part, error, kind);
  }
}

function checkEnd(part, error, kind) {
  const over = part.events.find(e => e.start >= part.length);
  if (over) error(over.line, `This note starts after the end of the ${kind}. Lengthen it or move the note.`);
}
