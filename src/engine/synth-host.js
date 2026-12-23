/**
 * The synth engine's page side: one 'hotmix-synth' node (dsp/worklet.js)
 * that plays every note the engine gives it, in place of a graph of
 * browser nodes per note.
 *
 * A sound (a play, the bass part, a named instrument, a key section) is a
 * patch in one of the synth's slots. The host keeps which slot holds which
 * sound, sends a slot's patch again when the document changes (held notes
 * glide to it), batches commands into one message per task, and reaps a
 * note when the synth reports it has ended.
 */
import { encodePatch, encodeOverrides, SYNTH_MAX_PATCHES, SYNTH_MAX_SAMPLES } from './dsp/patch-format.js';
import { findSample, sliceOf } from './samples.js';
import { buildPatch } from './synth-patch.js';
import { SynthVoice } from './synth-voice.js';

/** Whether two encoded patches are the same */
function samePatch(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class SynthHost {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.node = new AudioWorkletNode(ctx, 'hotmix-synth', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.node.connect(destination);
    this.node.port.onmessage = (e) => this._receive(e.data);
    this.slots = new Map(); // sound key -> { slot, note, sent, live }
    this.free = Array.from({ length: SYNTH_MAX_PATCHES }, (_, i) => i);
    this.notes = new Map(); // synth note id -> SynthVoice
    this._queue = [];
    this._flushQueued = false;
    this._nextId = 1;
    this.sampleSlots = new Map(); // recording id|start|end -> sample slot, oldest use first
  }

  /**
   * A patch with each sample oscillator given the slot its recording is
   * in, loading the recording into the synth first if it isn't there yet.
   * A recording this browser hasn't got stays slotless (silent).
   */
  _withSamples(patch) {
    for (const o of patch.oscillators) {
      if (!o.sample) continue;
      const entry = findSample(o.sample.file);
      if (!entry) {
        o.sample.slot = null;
        continue;
      }
      const key = `${entry.id}|${o.sample.start}|${o.sample.end}`;
      let slot = this.sampleSlots.get(key);
      if (slot === undefined) {
        // A free slot, else the one used longest ago
        const used = new Set(this.sampleSlots.values());
        slot = [...Array(SYNTH_MAX_SAMPLES).keys()].find(i => !used.has(i));
        if (slot === undefined) {
          const [oldest, oldSlot] = this.sampleSlots.entries().next().value;
          this.sampleSlots.delete(oldest);
          slot = oldSlot;
        }
        // (copied: the page keeps its own)
        this.send(['sample', slot, sliceOf(entry, o.sample.start, o.sample.end).slice(), entry.rate]);
      } else {
        this.sampleSlots.delete(key);
      }
      this.sampleSlots.set(key, slot);
      o.sample.slot = slot;
    }
    return patch;
  }

  /** The sample frame of a context time */
  frameOf(when) {
    return Math.max(0, Math.round(when * this.ctx.sampleRate));
  }

  send(command) {
    this._queue.push(command);
    if (this._flushQueued) return;
    this._flushQueued = true;
    queueMicrotask(() => this.flush());
  }

  /** Post what's queued, as one message */
  flush() {
    this._flushQueued = false;
    if (!this._queue.length) return;
    const commands = this._queue;
    this._queue = [];
    this.node.port.postMessage(commands);
  }

  /**
   * The patch key includes any named instrument and key modifier together.
   * The modifier changes pitch, volume and their routes even when the
   * oscillator definitions come from an instrument.
   */
  keyOf(note) {
    const { store, instrumentScope, keyScope, noteScope, part, playGroup } = note;
    let scope = instrumentScope || keyScope || '';
    if (instrumentScope && keyScope) scope += '|' + keyScope;
    if (!scope && noteScope) {
      const own = (s) => Object.keys(store.getTriggerScopedComponents?.(s) || {}).length > 0;
      if (own(noteScope) || own(noteScope.replace(/-?\d+$/, ''))) scope = noteScope;
    }
    return `${scope}|${part}|${playGroup}`;
  }

  /**
   * A synth note for `note` (what buildPatch reads, plus the voice's own
   * options), or null when the synth can't play it and voice.js should
   */
  makeVoice(note, opts) {
    const built = buildPatch(note);
    if (!built) return null;
    let key = this.keyOf(note);
    const { variant } = built;
    if (variant.individual) key += '|note:' + this._nextId;
    else {
      if (variant.velocity != null) key += '|v:' + variant.velocity;
      if (variant.midi != null) key += '|k:' + variant.midi;
    }
    let entry = this.slots.get(key);
    if (!entry) {
      if (!this.free.length) this._freeIdleSlot();
      if (!this.free.length) return null;
      entry = { slot: this.free.shift(), note, sent: null, live: 0 };
      this.slots.set(key, entry);
    }
    entry.note = note;
    this._sendPatch(entry, encodePatch(this._withSamples(built.patch)));
    entry.live++;
    const voice = new SynthVoice(this, {
      ...opts,
      synthId: this._nextId++,
      slotKey: key,
      slot: entry.slot,
      overrides: encodeOverrides(built.overrides),
      releases: built.overrides.map(o => o.release),
    });
    this.notes.set(voice.synthId, voice);
    return voice;
  }

  _sendPatch(entry, data) {
    if (samePatch(entry.sent, data)) return;
    entry.sent = data;
    this.send(['patch', entry.slot, data]);
  }

  /** Give back the slot of a sound no note is using */
  _freeIdleSlot() {
    for (const [key, entry] of this.slots) {
      if (entry.live > 0) continue;
      this.slots.delete(key);
      this.free.push(entry.slot);
      return;
    }
  }

  /** A note is done: the synth said so, or it never started */
  reap(voice) {
    if (!this.notes.has(voice.synthId)) return;
    this.notes.delete(voice.synthId);
    const entry = this.slots.get(voice.slotKey);
    if (entry && entry.slot === voice.slot) entry.live = Math.max(0, entry.live - 1);
    voice._ended();
  }

  _receive(data) {
    if (data?.ended) {
      for (const id of data.ended) {
        const voice = this.notes.get(id);
        if (voice) this.reap(voice);
      }
    }
    if (data?.refused !== undefined) {
      // A patch the synth wouldn't take: build it again next note
      for (const entry of this.slots.values()) if (entry.slot === data.refused) entry.sent = null;
    }
  }

  /**
   * The document changed: every sound with notes sounding is read again
   * and, if it changed, sent; held notes glide to it
   */
  refresh(store) {
    for (const entry of this.slots.values()) {
      if (entry.live === 0) continue;
      const note = entry.note;
      // A missing definition leaves the slot on its last good patch.
      // Rebuilding against the mutable store can restore the note's
      // original values, undoing edits made since the strike.
      if (note.instrumentScope && !store.components?.triggers?.[note.instrumentScope]) continue;
      note.store = store;
      const built = buildPatch(note);
      if (built) this._sendPatch(entry, encodePatch(this._withSamples(built.patch)));
    }
  }

  /** The bend wheel, -1..1 */
  setBend(position) {
    this.send(['bend', position]);
  }

  /** Channel aftertouch, 0..1 */
  setPressure(value) {
    this.send(['pressure', value]);
  }

  /** One note's own aftertouch, 0..1 */
  setNotePressure(voice, value) {
    this.send(['notePressure', voice.synthId, value]);
  }

  dispose() {
    this.send(['dispose']);
    this.flush();
    try { this.node.disconnect(); } catch (e) { /* already */ }
  }
}
