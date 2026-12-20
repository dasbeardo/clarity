// A line selection often ends at column zero of the next track. Keep the
// sequencer on the music inside the range, in either drag direction.
export function selectionLine({ doc, selection }) {
  const { from, to, head } = selection.main;
  const line = doc.lineAt(head);
  return from < to && head === to && head === line.from ? line.number - 1 : line.number;
}

// Read ONLY from the parser's current track. The text checks are boundaries,
// never a second parser. Indentation and trailing comments are optional.
export function selectionSpan({ doc, selection }, track) {
  const { from, to } = selection.main;
  if (from === to || selection.ranges.length !== 1 || !track || track.phrases || track.volume === 0) return null;
  const first = doc.lineAt(from), last = doc.lineAt(to - 1);
  const events = track.events.filter(e => first.number <= e.line && e.line <= last.number);
  const start = events[0], end = events.at(-1);
  if (start?.line !== first.number || end.line !== last.number ||
      events.some(e => e.groupLine != null) || !events.some(e => e.midi != null)) return null;
  const code = last.text.replace(/\s+#.*/, '').trimEnd();
  if (from > first.from + first.text.search(/\S/) || to < last.from + code.length) return null;
  // A declaration (e.g. a track level) between two events is not a note.
  const lines = new Set(events.map(e => e.line));
  for (let n = first.number + 1; n < last.number; n++) {
    if (!lines.has(n) && !/^\s*(?:#|$)/.test(doc.line(n).text)) return null;
  }
  return { track, first, last, offset: start.start, steps: end.start + end.duration - start.start };
}
