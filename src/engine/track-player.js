import { LoopPlayer } from './loop-player.js';
import { SongClock } from './song-clock.js';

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
    this._trial = null;
    this._muted = new Set();
    this._change = null;
    this._song = null;
    this._songPending = false;
  }

  get _songEnd() {
    if (!this._song || this._timeline.hold) return Infinity;
    return this._timeline.time(this._song.beats + this._timeline.extra);
  }

  get running() {
    if (this.clock.currentTime + 1e-9 >= this._songEnd) {
      // The audio scheduler already booked every note-off, including the
      // last one. Only retire the clocks, leaving the release tails alone.
      this.stop({ letRing: true });
    }
    return this._parts.size > 0;
  }

  get songPending() { return this.running && this._songPending; }

  songPosition() {
    if (!this.running || !this._song) return null;
    return this._timeline.position(this.clock.currentTime, this._song);
  }

  get holdingSection() { return !!this._timeline?.hold; }

  toggleSectionHold() {
    const position = this.songPosition();
    if (!position) return;
    const edge = this._timeline.toggle(position);
    for (const [name, part] of this._parts) {
      // Releasing the last section can withdraw the beat a mute targeted.
      const muteAt = part.muteTime;
      if (muteAt != null && muteAt + 1e-9 >= this._songEnd) this.setMuted(name, part.muted);
      part.followSong(this._timeline, edge);
    }
    this._trial?.take.followSong(this._timeline, edge);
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

  start(score, tempo = 100) {
    this.stop();
    this._tempo = tempo;
    this._origin = this.clock.currentTime;
    // Arpeggios and bass lines played over the loop step on its downbeat
    this.engine.beatOrigin = this._origin;
    this._song = score?.song ?? null;
    if (this._song) this._timeline = new SongClock(this._origin, tempo);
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
    // Keep promotes the candidate before the editor queues its assignment.
    // Any other score change invalidates an uncommitted audition.
    if (this._trial) this.cancelInstrument();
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
      // A parse error withdraws unsounded changes, including new tracks
      // still waiting for their first beat. Let audible cycles continue.
      this._change = null;
      for (const [name, player] of this._parts) {
        // Named phrases can be between entrances, with no current note
        // or position but still scheduled to play later in the song.
        if (this._song || player.position(now)) player.queue(null, undefined, { now });
        else {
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
    for (const [name, player] of old) this._rememberMute(name, player.muted);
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
      if (!player.running) player.setMuted(this._muted.has(track.name));
      if (this._song || player.position(now)) player.queue(track, tempo, { at: this._change?.at, now });
      else {
        const muteTime = player.muteTime;
        player.start(track, tempo, this._change?.at ?? join);
        if (muteTime != null) player.toggleMuteAt(muteTime);
      }
    }
  }

  stop({ letRing = false } = {}) {
    for (const [name, player] of this._parts) {
      this._rememberMute(name, player.muted);
      player.stop({ letRing });
    }
    this._parts.clear();
    this._trial?.take.stop({ letRing });
    this._trial = null;
    this._change = null;
    this._song = null;
    this._timeline = null;
    this._songPending = false;
    this._preview.stopAudition();
  }

  audition(track, event, tempo, patch) {
    if (!this.running) this._preview.audition(track, event, tempo, patch);
  }

  // A preview belongs to a track, never the whole instrument definition.
  // Other tracks and live keys using the same patch are left alone.
  previewInstrument(name, patch, pattern = null) {
    if (!this.running) return;
    const original = this._parts.get(name);
    if (!original) return this.cancelInstrument();
    if (this._trial?.original === original) this._trial.take.stop();
    else this.cancelInstrument();
    const now = this.clock.currentTime;
    original.setAudible(false, now);
    const take = original.previewInstrument(patch, now, pattern);
    take.setAudible(true, now);
    this._trial = { name, original, take };
  }

  previewPosition() {
    return this._trial?.take.position();
  }

  compareInstrument(hearOriginal) {
    if (!this._trial) return;
    const now = this.clock.currentTime;
    const { original, take } = this._trial;
    const [outgoing, incoming] = hearOriginal ? [take, original] : [original, take];
    outgoing.setAudible(false, now);
    incoming.setAudible(true, now);
  }

  cancelInstrument() {
    this._preview.stopAudition();
    if (!this._trial) return;
    this._trial.take.stop();
    this._trial.original.setAudible(true, this.clock.currentTime);
    this._trial = null;
  }

  keepInstrument() {
    if (!this._trial) return;
    const { name, original, take } = this._trial;
    original.stop();
    take.setAudible(true, this.clock.currentTime);
    this._parts.set(name, take);
    this._trial = null;
  }

  isMuted(name) { return this._parts.get(name)?.muted ?? this._muted.has(name); }

  mutePending(name) { return this._parts.get(name)?.muteTime != null; }

  toggleMuteOnBeat(name) {
    const part = this.running && this._parts.get(name);
    if (!part) return this.setMuted(name, !this.isMuted(name));
    if (part.muteTime != null) return this.setMuted(name, part.muted);
    const now = this.clock.currentTime;
    this._advance(now);
    const at = nextGrid(this._origin, now, 60 / this._tempo);
    // The end of a finite song isn't the downbeat of another pass.
    if (at + 1e-9 >= this._songEnd) return;
    part.toggleMuteAt(at);
    if (this._trial?.name === name) this._trial.take.toggleMuteAt(at);
  }

  _rememberMute(name, muted) {
    if (muted) this._muted.add(name);
    else this._muted.delete(name);
  }

  setMuted(name, muted) {
    if (this.running) this._parts.get(name)?.setMuted(muted);
    this._rememberMute(name, muted);
    if (this._trial && this._trial.name === name) this._trial.take.setMuted(muted);
  }

  clearMutes() {
    for (const name of new Set([...this._muted, ...this._parts.keys()])) this.setMuted(name, false);
  }
}
