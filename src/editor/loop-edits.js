import { MAX_LOOP_TRACKS } from '../dsl/loop.js';

// Write through the editor. These helpers only touch the relevant tokens so
// comments, accidentals, indentation and the rest of the patch survive.
function sectionGap(text) {
  if (!text || text.endsWith('\n\n')) return '';
  return text.endsWith('\n') ? '\n' : '\n\n';
}

export function addLoop(doc) {
  const text = doc.toString();
  const empty = text.split('\n').every(line => !line.trim() || line.trimStart().startsWith('#'));
  const starter = empty ? 'oscillator lead\n  wave triangle\n  volume 25\n\n' : '';
  return { from: doc.length, insert: sectionGap(text) + starter + 'loop phrase\n  step 1/8' };
}

// Begin with one part, then bring in the others. Leave empty tracks out of
// the example so the first Play always demonstrates a musical entrance.
export function addSong(doc, score) {
  if (!score?.tracks || score.song) return null;
  const names = [];
  for (const track of score.tracks) {
    const first = (track.phrases ?? [track]).find(p => p.events.some(e => e.pitch));
    if (first) names.push(!track.phrases || first === track.phrases[0] ? track.name : track.name + '.' + first.name);
  }
  if (!names.length) return null;
  const rows = names.length === 1 ? ['4 bars ' + names[0]]
    : ['2 bars ' + names[0], '2 bars ' + names.join(' ')];
  return { from: doc.line(score.endLine).to, insert: '\n\nsong\n  ' + rows.join('\n  ') };
}

function leading(doc, number) {
  return doc.line(number).text.match(/^[ \t]*/)[0];
}

function indent(doc, loop) {
  const first = loop.instrumentLine ?? loop.stepLine ?? loop.volumeLine
    ?? loop.tracks?.[0]?.line ?? loop.phrases?.[0]?.line ?? loop.events[0]?.groupLine ?? loop.events[0]?.line;
  if (first) return leading(doc, first);
  // An empty track has only its own header as a guide to the indent unit.
  return leading(doc, loop.line).repeat(2) || '  ';
}

export function addTrack(doc, score) {
  const { tracks, events, stepLine, line, endLine } = score;
  const pad = indent(doc, score);
  const to = doc.line(endLine).to;
  if (tracks) {
    if (tracks.length >= MAX_LOOP_TRACKS) return null;
    let n = tracks.length + 1;
    while (tracks.some(t => t.name === 'part' + n)) n++;
    return { from: to, insert: '\n' + pad + 'track part' + n };
  }

  // Promote the flat phrase in one undoable change. The step still belongs
  // to the whole loop, even if the author set it after the first note.
  if (!events.length) return null;
  const first = events[0].groupLine ?? events[0].line;
  const keepThrough = stepLine && stepLine < first ? stepLine : line;
  const rows = [pad + 'track main'];
  for (let i = keepThrough + 1; i <= endLine; i++) {
    const text = doc.line(i).text;
    if (i === stepLine) rows.unshift(text);
    else rows.push(text.trim() ? pad + text : text);
  }
  rows.push(pad + 'track part2');
  return { from: doc.line(keepThrough).to, to, insert: '\n' + rows.join('\n') };
}

function nextPhraseName(phrases) {
  const names = new Set(phrases.map(p => p.name));
  for (const name of ['verse', 'chorus', 'bridge']) if (!names.has(name)) return name;
  let n = names.size + 1;
  while (names.has('part' + n)) n++;
  return 'part' + n;
}

// A label previously had no effect on a plain track. Keep its original
// music even when the label happens to be the new, empty "chorus".
function preserveReferences(doc, track, song, change) {
  const edits = [];
  for (const section of song?.sections ?? []) {
    const index = section.tracks.indexOf(track.name);
    if (index < 0 || !section.label || section.label === 'verse') continue;
    const line = doc.line(section.line);
    const token = [...line.text.matchAll(/\S+/g)][index + 3]; // count, unit, label, then the tracks
    edits.push({ from: line.from + token.index + token[0].length, insert: '.verse' });
  }
  if (!edits.length) return change;
  if (edits[0].from > change.from) return [change, ...edits];

  // When the song precedes the loop, fold the earlier inserts into the
  // promotion so the end of the first edit remains the new phrase header.
  const from = edits[0].from;
  let insert = '', pos = from;
  for (const edit of edits) {
    insert += doc.sliceString(pos, edit.from) + edit.insert;
    pos = edit.from;
  }
  return { from, to: change.to, insert: insert + doc.sliceString(pos, change.from) + change.insert };
}

export function addPhrase(doc, track, song) {
  const unit = leading(doc, track.line);
  if (!unit) return null; // Flat loops have no track header.
  const pad = indent(doc, track);
  const to = doc.line(track.endLine).to;
  if (track.phrases) {
    return { from: to, insert: '\n' + pad + 'phrase ' + nextPhraseName(track.phrases) };
  }

  // Keep settings at track depth. Move comments and blank lines with
  // the following line, including when settings occur between notes.
  const settingLines = new Set([track.instrumentLine, track.stepLine, track.volumeLine]);
  const settings = [], events = [];
  let group = [];
  for (let i = track.line + 1; i <= track.endLine; i++) {
    const text = doc.line(i).text;
    group.push(text);
    if (text.trim() && !text.trimStart().startsWith('#')) {
      (settingLines.has(i) ? settings : events).push(...group);
      group = [];
    }
  }
  const rows = [...settings, pad + 'phrase verse'];
  if (events.length) {
    for (const line of events) rows.push(line.trim() ? unit + line : line);
    rows.push(pad + 'phrase chorus');
  }
  const change = { from: doc.line(track.line).to, to, insert: '\n' + rows.join('\n') };
  return preserveReferences(doc, track, song, change);
}

export function appendSteps(doc, loop, lines, phraseName) {
  const part = loop.phrases
    ? (phraseName == null ? loop.phrases[0] : loop.phrases.find(p => p.name === phraseName))
    : loop;
  if (!part) return null;
  const pad = indent(doc, loop);
  const unit = leading(doc, loop.line) || pad;
  // Empty phrases can borrow the exact note indentation of a sibling.
  const example = part.events.length ? part : loop.phrases?.find(p => p.events.length);
  const prefix = !loop.phrases ? pad : example ? indent(doc, example) : pad + unit;
  const insert = lines.map(text => '\n' + prefix + text.replace(/^  (?=chord )/, unit)).join('');
  return { from: doc.line(part.endLine).to, insert };
}

export function extendStep(doc, event) {
  const line = doc.line(event.line);
  const text = line.text.replace(/\s+#.*/, '').trimEnd();
  const count = /\bfor\s+(\d+)$/.exec(text);
  const to = line.from + text.length;
  return count
    ? { from: to - count[1].length, to, insert: String(event.duration + 1) }
    : { from: to, insert: ' for 2' };
}

export function changeStep(doc, loop, value) {
  if (!loop.stepLine) {
    const from = doc.line(loop.instrumentLine ?? loop.line).to;
    return { from, insert: '\n' + indent(doc, loop) + 'step ' + value };
  }
  const line = doc.line(loop.stepLine);
  const match = /1\/\d+/.exec(line.text);
  const from = line.from + match.index;
  return { from, to: from + match[0].length, insert: value };
}

export function changeTrackVolume(doc, track, value) {
  if (!track.volumeLine) {
    const from = doc.line(track.stepLine ?? track.instrumentLine ?? track.line).to;
    return { from, insert: '\n' + indent(doc, track) + 'volume ' + value };
  }
  const line = doc.line(track.volumeLine);
  const match = /\d+/.exec(line.text);
  const from = line.from + match.index;
  return { from, to: from + match[0].length, insert: String(value) };
}

// The first change always targets the track, so the cursor can stay there
// while a new instrument definition joins the same undoable transaction.
export function changeTrackInstrument(doc, track, name, definition = null) {
  if ((track.instrument ?? '') === name) return null;
  let assignment;
  if (track.instrumentLine) {
    const line = doc.line(track.instrumentLine);
    if (!name) {
      const comment = line.text.indexOf('#');
      if (comment < 0) return { from: line.from - 1, to: line.to, insert: '' };
      const from = line.from + leading(doc, track.instrumentLine).length;
      return { from, to: line.from + comment, insert: '' };
    }
    const from = line.from + line.text.match(/^\s*instrument\s+/)[0].length;
    assignment = { from, to: from + track.instrument.length, insert: name };
  } else {
    const from = doc.line(track.line).to;
    assignment = { from, insert: '\n' + indent(doc, track) + 'instrument ' + name };
  }
  if (!definition) return assignment;
  return [assignment, { from: doc.length, insert: sectionGap(doc.toString()) + definition }];
}

// Never overwrite a tempo bound to a variable or expression.
export function changeTempo(doc, sourceMap, value) {
  const owner = { kind: 'trigger', scopeKey: 'master' };
  let line;
  for (const [number, node] of sourceMap.lines) {
    if (node.kind === 'attribute' && node.owner.scopeKey === 'master' && node.attribute === 'tempo') {
      line = number;
    }
  }
  if (line) {
    const { from, text } = doc.line(line);
    const match = /^\s*tempo\s+(\d+(?:\.\d+)?)(?:\s+#.*)?\s*$/.exec(text);
    if (!match) return null;
    const start = from + text.indexOf(match[1]);
    return { from: start, to: start + match[1].length, insert: String(value) };
  }
  const master = sourceMap.nodeToLine(owner);
  return master
    ? { from: doc.line(master).to, insert: '\n  tempo ' + value }
    : { from: doc.length, insert: '\n\nmaster\n  tempo ' + value };
}

// One word's value on a note, rest or chord line: replace it, add it at the
// end of the code (before any comment), or take it out when value is null.
export function setWord(doc, number, word, value) {
  const line = doc.line(number);
  const code = line.text.replace(/\s+#.*/, '').trimEnd();
  const found = new RegExp('\\s' + word + '\\s+(\\S+)').exec(code);
  if (found) {
    const from = line.from + found.index;
    if (value == null) return { from, to: from + found[0].length, insert: '' };
    const at = from + found[0].length - found[1].length;
    return { from: at, to: at + found[1].length, insert: String(value) };
  }
  if (value == null) return null;
  return { from: line.from + code.length, insert: ' ' + word + ' ' + value };
}

// Two decimals is finer than anyone can play, and keeps the text readable.
export const tidy = n => String(Math.round(n * 100) / 100);

// Set a note's (or rest's) length in steps. One step is the default.
export function resizeNote(doc, event, duration) {
  if (!(duration > 0)) return null;
  const value = Math.round(duration * 100) / 100;
  return setWord(doc, event.line, 'for', value === 1 && !event.placed ? null : tidy(value));
}

// A note becomes a rest of the same length. A note placed with "at" has no
// place in the run of notes, so it is simply taken out.
export function noteToRest(doc, event) {
  if (event.groupLine != null || event.midi == null) return null;
  const line = doc.line(event.line);
  if (event.placed) return { from: Math.max(0, line.from - 1), to: line.to, insert: '' };
  const code = line.text.replace(/\s+#.*/, '').trimEnd();
  const pad = line.text.match(/^[ \t]*/)[0];
  const insert = pad + 'rest' + (event.duration === 1 ? '' : ' for ' + tidy(event.duration));
  return { from: line.from, to: line.from + code.length, insert };
}

// A rest becomes the note played next, keeping its place and length.
export function restToNote(doc, event, noteText) {
  if (event.midi != null) return null;
  const line = doc.line(event.line);
  const code = line.text.replace(/\s+#.*/, '').trimEnd();
  const pad = line.text.match(/^[ \t]*/)[0];
  const insert = pad + noteText + (event.duration === 1 ? '' : ' for ' + tidy(event.duration));
  return { from: line.from, to: line.from + code.length, insert };
}

// Write the grid into the text: offsets go, fractional lengths round to
// whole steps. Used by Snap; the quantize dial never rewrites anything.
export function snapNotes(doc, part) {
  const changes = [];
  for (const event of part.events) {
    if (event.late) changes.push(setWord(doc, event.line, 'late', null));
    if (!Number.isInteger(event.duration)) {
      const whole = Math.max(1, Math.round(event.duration));
      changes.push(setWord(doc, event.line, 'for', whole === 1 && !event.placed ? null : whole));
    }
  }
  return mergeLineChanges(changes.filter(Boolean));
}

// Several edits to one line must not overlap; apply them right to left as
// one change per line so CodeMirror sees a consistent set.
function mergeLineChanges(changes) {
  return changes.sort((a, b) => a.from - b.from);
}

// Make a track's grid finer by a whole factor without changing how anything
// sounds: every count of steps is multiplied, and the step line changes.
export function refineGrid(doc, part, step) {
  const factor = Math.round(part.step / step);
  if (factor <= 1 || Math.abs(factor - part.step / step) > 1e-9) return null;
  const changes = [];
  const events = part.phrases ? part.phrases.flatMap(p => p.events) : part.events;
  for (const event of events) {
    const line = doc.line(event.line);
    const code = line.text.replace(/\s+#.*/, '').trimEnd();
    let text = code.replace(/(\sat\s+)(\d+)/, (_, word, n) => word + ((Number(n) - 1) * factor + 1))
      .replace(/(\slate\s+)(-?[\d.]+)/, (_, word, n) => word + tidy(Number(n) * factor));
    text = /\sfor\s+[\d.]+/.test(text)
      ? text.replace(/(\sfor\s+)([\d.]+)/, (_, word, n) => word + tidy(Number(n) * factor))
      : text + ' for ' + factor;
    if (text !== code) changes.push({ from: line.from, to: line.from + code.length, insert: text });
  }
  const lengths = part.phrases ? part.phrases : [part];
  for (const p of lengths) {
    if (p.lengthLine && !p.lengthBars) {
      const line = doc.line(p.lengthLine);
      const match = /\d+/.exec(line.text);
      const from = line.from + match.index;
      changes.push({ from, to: from + match[0].length, insert: String(Number(match[0]) * factor) });
    }
  }
  changes.push(changeStep(doc, part, '1/' + Math.round(1 / step)));
  return mergeLineChanges(changes);
}

export function changeQuantize(doc, part, value) {
  if (!part.quantizeLine) {
    const from = doc.line(part.volumeLine ?? part.stepLine ?? part.instrumentLine ?? part.line).to;
    return { from, insert: '\n' + indent(doc, part) + 'quantize ' + value };
  }
  const line = doc.line(part.quantizeLine);
  const match = /\d+/.exec(line.text);
  const from = line.from + match.index;
  return { from, to: from + match[0].length, insert: String(value) };
}

// A take is a new phrase of the same length, ready to record into.
export function addTake(doc, track, length) {
  if (!track.phrases) return null;
  const names = new Set(track.phrases.map(p => p.name));
  let n = 1;
  while (names.has('take' + n)) n++;
  const pad = indent(doc, track);
  const unit = leading(doc, track.line) || '  ';
  const to = doc.line(track.endLine).to;
  return { name: 'take' + n, change: { from: to, insert: '\n' + pad + 'phrase take' + n + '\n' + pad + unit + 'length ' + length } };
}

// Give an empty part a length to record into, after its settings.
export function setLength(doc, part, length, pad = null) {
  if (part.lengthLine) {
    const line = doc.line(part.lengthLine);
    const match = /length\s+(.*?)\s*(#.*)?$/.exec(line.text);
    const from = line.from + match.index + 'length '.length;
    return { from, to: from + match[1].length, insert: String(length) };
  }
  const after = part.stepLine ?? part.instrumentLine ?? part.volumeLine ?? part.line;
  return { from: doc.line(after).to, insert: '\n' + (pad ?? indent(doc, part)) + 'length ' + length };
}

// A note as played: where it fell, how late, how long, how hard.
export function playedNote({ pitch, chord = null, step, late = 0, duration, velocity = null }) {
  let text = 'note ' + pitch + (chord ? ' chord ' + chord : '') + ' at ' + (step + 1);
  if (Math.abs(late) >= 0.01) text += ' late ' + tidy(late);
  text += ' for ' + tidy(Math.max(0.05, duration));
  if (velocity != null) text += ' velocity ' + velocity;
  return text;
}
