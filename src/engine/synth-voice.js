/**
 * A note played by the synth node (./synth-host.js): what the engine and
 * the players hold for a sounding tone, as they hold a voice.js Voice. It
 * builds no nodes: each call becomes a command to the synth, and the note
 * is reaped when the synth reports it has ended.
 */
import { balanceGain } from './voice.js';

/** The synth's fade when a note is stolen (dsp/src/synth/voice.rs) */
const STEAL_FADE = 0.008;

export class SynthVoice {
  constructor(host, opts) {
    this.host = host;
    this.ctx = host.ctx;
    this.store = opts.store;
    this.id = opts.id;
    this.synthId = opts.synthId;
    this.slotKey = opts.slotKey;
    this.slot = opts.slot;
    this.overrides = opts.overrides;
    this.releases = opts.releases || [];
    this.noteName = opts.noteName;
    this.frequency = opts.frequency;
    this.velocity = opts.velocity ?? 127;
    this.isSynthetic = !!opts.isSynthetic;
    this.part = opts.part || 'chord';
    this.playGroup = opts.playGroup || '';
    this.chordSize = opts.chordSize || 1;
    this.glide = opts.glide || null;
    this.env = opts.env || { velocity: this.velocity };
    this.onEnded = opts.onEnded || (() => {});

    this.startTime = 0;
    this.releaseAt = Infinity;
    this.endTime = undefined;
    this._released = false;
    this._hardStopped = false;
    this._maxRelease = Infinity;
    this._reaped = false;
  }

  /** Whether this note has been released (or stolen, or cancelled) */
  get released() {
    return this._released;
  }

  _frame(when) {
    return this.host.frameOf(when);
  }

  start(destination, when) {
    this.startTime = when;
    const gain = (this.velocity / 127) * balanceGain(this.store, this.chordSize);
    const midi = this.env.midi ?? 69 + 12 * Math.log2(this.frequency / 440);
    const frame = this._frame(when);
    const glide = this.glide;
    const glides = glide && glide.time > 0 && Number.isFinite(glide.from) && glide.from > 0 && glide.from !== 1;
    const from = glides ? this.frequency * glide.from : this.frequency;
    this.host.send(['on', this.synthId, this.slot, from, gain, this.velocity, midi, frame, this.overrides]);
    if (glides) this.host.send(['glide', this.synthId, this.frequency, frame, glide.time]);
  }

  /** Move a sounding note to a new pitch (a mono line played legato) */
  glideTo(frequency, when, time = 0) {
    if (this._hardStopped || !(frequency > 0)) return;
    this.frequency = frequency;
    // The slot keeps the original key for settings sampled at the strike.
    // Move the voice without changing that shared input on the next edit.
    this.env = { ...this.env, midi: 69 + 12 * Math.log2(frequency / 440) };
    this.host.send(['glide', this.synthId, frequency, this._frame(when), time]);
  }

  /** The host reads the document again for every sound (SynthHost.refresh) */
  refresh() {}

  _releaseLength(maxRelease) {
    const longest = this.releases.reduce((a, b) => Math.max(a, Number(b) || 0), 0);
    return Math.min(longest, maxRelease);
  }

  /** Release at `when`; returns the time it reaches silence */
  release(when, { maxRelease = Infinity } = {}) {
    if (this._released) return this.endTime;
    this._released = true;
    this._maxRelease = maxRelease;
    this.releaseAt = when;
    this.host.send(['off', this.synthId, this._frame(when), maxRelease]);
    this.endTime = when + this._releaseLength(maxRelease) + 0.05;
    return this.endTime;
  }

  /**
   * Bring a release booked for later forward to `when`. Returns an undo
   * that books the original release again, or nothing.
   */
  bookEarlierRelease(when) {
    const { releaseAt, endTime } = this;
    if (!this._released || this._hardStopped) return;
    if (!(this.startTime < when && when < releaseAt && Number.isFinite(endTime))) return;
    const maxRelease = this._maxRelease;
    this.host.send(['unschedule', this.synthId, 2]);
    this._released = false;
    this.release(when, { maxRelease });
    return () => {
      if (this.releaseAt !== when || this._hardStopped || this.ctx.currentTime >= when) return;
      this.host.send(['unschedule', this.synthId, 2]);
      this.host.send(['off', this.synthId, this._frame(releaseAt), maxRelease]);
      this.releaseAt = releaseAt;
      this.endTime = endTime;
    };
  }

  /** Hard-stop (voice stealing): a short fade */
  stop(when) {
    if (this._hardStopped) return;
    if (this.startTime > when) {
      // Not started yet: it never sounds
      this.cancel();
      return;
    }
    this._hardStopped = true;
    this._released = true;
    this.releaseAt = Math.min(this.releaseAt, when);
    this.host.send(['stop', this.synthId, this._frame(when)]);
    this.endTime = when + STEAL_FADE + 0.002;
  }

  /** A note that hasn't started yet (an arp step after key-up): it never sounds */
  cancel() {
    if (this._hardStopped) return;
    this._hardStopped = true;
    this._released = true;
    const now = this.ctx.currentTime;
    this.endTime = Math.max(now, this.startTime);
    this.host.send(['unschedule', this.synthId, 15]);
    if (this.startTime > now) {
      // Its start is taken back; if it already began on the audio thread,
      // the stop ends it there and its late 'ended' is ignored
      this.host.send(['stop', this.synthId, this._frame(this.startTime)]);
      this.host.reap(this);
    } else {
      this.host.send(['stop', this.synthId, this._frame(now)]);
    }
  }

  /** The synth reported the note done (SynthHost.reap) */
  _ended() {
    if (this._reaped) return;
    this._reaped = true;
    this.onEnded(this);
  }
}
