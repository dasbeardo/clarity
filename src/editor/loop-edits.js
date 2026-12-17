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
