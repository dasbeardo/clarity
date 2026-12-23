import { LoopPlayer } from './loop-player.js';

// All tracks read one clock. Their lengths, subdivisions and edit boundaries
// are independent. Keep the original flat loop as a single playable part.
function tracksOf(score) {
  return score?.tracks ?? (score ? [score] : []);
}

function activeTracks(score) {
  // A song can begin with an empty phrase and bring in another one later.
  // Free looping plays just the default (first) phrase.
  return tracksOf(score).filter(t => t.length || (score.song && t.phrases?.some(p => p.length)));
}

function nextGrid(origin, now, seconds) {
  const elapsed = Math.floor((now - origin + 1e-9) / seconds);
  return origin + (elapsed + 1) * seconds;
}

function phraseIn(section, name) {
  return section.phrases && Object.hasOwn(section.phrases, name) ? section.phrases[name] : undefined;
}

// Merge adjacent rows only while they keep the same phrase. An unbroken
// span lets a held note ring across changes on every other track.
function spansFor(song, track, origin, tempo) {
  if (!song) return null;
  const { name } = track;
  const time = beat => origin + beat * 60 / tempo;
  const spans = [];
  for (const section of song.sections) {
    if (!section.tracks.includes(name)) continue;
    const phrase = phraseIn(section, name) ?? track.phrases?.[0]?.name;
    const start = time(section.start);
    const end = time(section.start + section.beats);
    const last = spans.at(-1);
    if (last?.end === start && last.phrase === phrase) last.end = end;
    else spans.push({ start, end, phrase });
  }
  return spans;
}

// Source line numbers and the order of names within a row don't affect sound.
function sameArrangement(a, b) {
  return a && b && a.sections.length === b.sections.length && a.sections.every((row, i) => {
    const other = b.sections[i];
    return row.beats === other.beats && row.tracks.length === other.tracks.length &&
      row.tracks.every(name => other.tracks.includes(name) && phraseIn(row, name) === phraseIn(other, name));
  });
}

export class TrackPlayer {
  constructor(engine) {
    this.engine = engine;
    this.clock = engine.audioContext;
    this._parts = new Map();
    this._preview = new LoopPlayer(engine);
    this._muted = new Set();
    this._change = null;
    this._song = null;
    this._songPending = false;
  }

  get running() {
    if (this._song && this.clock.currentTime + 1e-9 >= this._origin + this._song.beats * 60 / this._tempo) {
      // The audio scheduler already booked every note-off, including the
      // last one. Only retire the clocks, leaving the release tails alone.
      this.stop({ letRing: true });
    }
    return this._parts.size > 0;
  }

  get songPending() { return this.running && this._songPending; }

  songPosition() {
    if (!this.running || !this._song) return null;
    const song = this._song;
    const elapsed = (this.clock.currentTime - this._origin) * this._tempo / 60;
    const beat = Math.abs(elapsed - Math.round(elapsed)) < 1e-9 ? Math.round(elapsed) : elapsed;
    const section = song.sections.findLast(row => row.start <= beat);
    return { beat, section, song };
  }

  get pending() {
    if (!this.running) return false;
    for (const player of this._parts.values()) if (player.pending) return true;
    return false;
  }

  get tempoPending() {
    this._advance(this.clock.currentTime);
    return this._change?.bar ?? false;
  }

  pendingFor(name) { return this.running && (this._parts.get(name)?.pending ?? false); }
  position(name) { return this.running ? this._parts.get(name)?.position() ?? null : null; }

  // A later origin gives a count-in: nothing sounds until it arrives.
  start(score, tempo = 100, origin = this.clock.currentTime) {
    this.stop();
    this._tempo = tempo;
    this._origin = origin;
    // Arpeggios and bass lines played over the loop step on its downbeat
    this.engine.beatOrigin = this._origin;
    this._song = score?.song ?? null;
    for (const track of activeTracks(score)) {
      const player = new LoopPlayer(this.engine);
      player.setMuted(this.isMuted(track.name));
      player.start(track, tempo, this._origin, spansFor(this._song, track, this._origin, tempo));
      this._parts.set(track.name, player);
    }
  }

  _advance(now) {
    if (this._change && now + 1e-9 >= this._change.at) {
      this._tempo = this._change.tempo;
      this._origin = this._change.at;
      this.engine.beatOrigin = this._origin;
      this._change = null;
    }
  }

  queue(score, tempo) {
    if (!this.running) return;
    const now = this.clock.currentTime;
    this._advance(now);
    // Keep the finite timeline stable while editing. Notes, volume and
    // instrument changes can still use their usual per-track repeat boundary.
    this._songPending = false;
    const active = activeTracks(score);
    if (score && (this._song || score.song)) {
      if (sameArrangement(this._song, score.song) && (tempo ?? this._tempo) === this._tempo &&
          active.length === this._parts.size && active.every(t => this._parts.has(t.name))) {
        this._song = score.song;
      } else {
        this._songPending = true;
        score = null;
      }
    }
    if (!score) {
      // Both a parse error and a deferred arrangement withdraw unsounded
      // changes. Only the latter has valid sound edits to apply.
      this._change = null;
      for (const [name, player] of this._parts) {
        // Named phrases can be between entrances, with no current note
        // or position but still scheduled to play later in the song.
        if (this._song || player.position(now)) {
          player.queue(null, undefined, { now, songPending: this._songPending });
        } else {
          player.stop();
          this._parts.delete(name);
        }
      }
      return;
    }

    const tracks = tracksOf(score);
    if (!active.length) return this.stop();
    const wanted = new Set(tracks.map(t => t.name));
    const old = [...this._parts];
    const parts = new Map();
    for (const [index, track] of active.entries()) {
      const name = track.name;
      let player = this._parts.get(name);
      // Preserve the original part when promoting a flat loop to tracks.
      // Match by name first so inserting or reordering lines leaves all
      // unchanged players (and their ringing voices) exactly where they are.
      if (!player && old[index] && !wanted.has(old[index][0])) {
        const [before, existing] = old[index];
        player = existing;
        if (this._muted.delete(before)) this._muted.add(name);
      }
      parts.set(name, player ?? new LoopPlayer(this.engine));
    }
    const retained = new Set(parts.values());
    for (const player of this._parts.values()) if (!retained.has(player)) player.stop();
    for (const name of this._muted) if (!wanted.has(name)) this._muted.delete(name);
    this._parts = parts;

    // A global BPM edit restarts all tracks on the next 4/4 downbeat.
    // A flat phrase keeps its original change-on-wrap behavior.
    tempo ??= this._change?.tempo ?? this._tempo;
    const join = nextGrid(this._origin, now, 60 / this._tempo);
    this._change = null;
    if (tempo !== this._tempo) {
      const bar = !!score.tracks;
      const single = parts.get(score.name);
      const at = bar ? nextGrid(this._origin, now, 240 / this._tempo)
        : single.position(now) ? single.nextWrap(now) : join;
      this._change = { tempo, at, bar };
    }
    for (const track of active) {
      const player = parts.get(track.name);
      player.setMuted(this.isMuted(track.name));
      if (this._song || player.position(now)) player.queue(track, tempo, { at: this._change?.at, now });
      else player.start(track, tempo, this._change?.at ?? join);
    }
  }

  stop({ letRing = false } = {}) {
    for (const player of this._parts.values()) player.stop({ letRing });
    this._parts.clear();
    this._change = null;
    this._song = null;
    this._songPending = false;
    this._preview.stopAudition();
  }

  audition(track, event, tempo) {
    if (!this.running) this._preview.audition(track, event, tempo);
  }

  isMuted(name) { return this._muted.has(name); }

  setMuted(name, muted) {
    if (muted) this._muted.add(name);
    else this._muted.delete(name);
    if (this.running) this._parts.get(name)?.setMuted(muted);
  }

  clearMutes() {
    for (const name of this._muted) this.setMuted(name, false);
  }
}
