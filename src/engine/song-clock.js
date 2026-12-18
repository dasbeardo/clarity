// A hold belongs to this performance. Keep the score and the start time
// fixed and count extra whole beats, even across a long scheduler stall.
function region(rows, row) {
  let first = rows.indexOf(row), last = first;
  if (row.label) {
    while (rows[first - 1]?.label === row.label) first--;
    while (rows[last + 1]?.label === row.label) last++;
  }
  const start = rows[first].start;
  return { start, beats: rows[last].start + rows[last].beats - start };
}

export class SongClock {
  constructor(origin, tempo) {
    this.origin = origin;
    this.seconds = 60 / tempo;
    this.extra = 0;
    this.hold = null;
  }

  time(beat) { return this.origin + beat * this.seconds; }

  _offset(elapsed) {
    if (!this.hold) return this.extra;
    const { start, beats } = this.hold;
    return this.extra + Math.floor((elapsed - this.extra - start) / beats) * beats;
  }

  position(now, song) {
    const raw = (now - this.origin) / this.seconds;
    const elapsed = Math.abs(raw - Math.round(raw)) < 1e-9 ? Math.round(raw) : raw;
    const beat = elapsed - this._offset(elapsed);
    const section = song.sections.findLast(row => row.start <= beat);
    return { beat, elapsed, section, song, hold: this.hold };
  }

  toggle({ song, section, elapsed }) {
    this.extra = this._offset(elapsed);
    const range = this.hold ?? region(song.sections, section);
    this.hold = this.hold ? null : range;
    return this.time(this.extra + range.start + range.beats);
  }

  // Project just the current pass and enough future passes for lookahead.
  // A span can begin before the selected region. Preserve its original
  // phase and natural exit so releasing the hold can restore a long gate.
  window(source, now, lookahead, previous) {
    const offset = this._offset((now - this.origin + 1e-9) / this.seconds);
    const { start, beats } = this.hold ?? { start: 0, beats: Infinity };
    const count = this.hold ? 2 + Math.ceil(lookahead / (beats * this.seconds)) : 1;
    const spans = [], jumps = [];
    for (let pass = 0; pass < count; pass++) {
      const extra = offset + (pass ? pass * beats : 0);
      const shift = extra * this.seconds;
      const from = this.time(start + extra), to = this.time(start + extra + beats);
      if (this.hold) jumps.push(previous?.jumps.find(jump => jump.origin === to) ?? { origin: to });
      for (const span of source) {
        const phase = span.start + shift, exit = span.end + shift;
        if (phase >= to - 1e-9) break;
        if (exit <= from + 1e-9) continue;
        spans.push({ phase, exit, start: Math.max(phase, from), end: Math.min(exit, to),
          phrase: span.phrase, origin: this.time(extra) });
      }
    }
    return { spans, jumps, origin: this.time(offset) };
  }
}
