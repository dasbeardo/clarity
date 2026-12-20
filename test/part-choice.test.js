import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo, undoDepth } from '@codemirror/commands';
import { Parser } from '../src/dsl/parser.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import * as schemas from '../src/dsl/schemas.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { PRESETS } from '../src/presets.js';
import { acceptsNotes, preparePartChoice, tapeSources } from '../src/editor/part-choice.js';
import { loopFeedback } from '../src/ui/loop-feedback.js';
import { fakeContext } from './helpers/fake-audio.js';

schemas.initializeChordValues();
const daybreak = PRESETS.find(p => p.name === 'Daybreak').doc;
function session(text = daybreak) {
  const clock = fakeContext();
  const store = new InstanceStore();
  const engine = new AudioEngine(clock, store);
  engine.setTransport(new Transport(clock));
  const state = EditorState.create({ doc: text, extensions: [history()] });
  function parse(doc) {
    const { loop, errors } = new Parser(schemas, store).parse(doc);
    expect(errors).toEqual([]);
    return loop;
  }
  const loop = parse(text);
  const sources = tapeSources(engine);
  const tryPart = (i, source, mode) => preparePartChoice(state.doc, loop.tracks[i], source, mode, engine, !!loop.song);
  return { clock, engine, state, loop, parse, sources, tryPart };
}

describe('Tape in the editor', () => {
  it.each(['sound', 'notes', 'both'])('previews and keeps %s as one undo on either Daybreak track', mode => {
    for (const index of [0, 1]) for (let s = 0; s < 6; ++s) {
      const { clock, engine, state, loop, parse, sources, tryPart } = session();
      const original = loop.tracks[index];
      const other = loop.tracks[1 - index];
      const source = sources[s];
      const take = tryPart(index, source, mode);
      if (source.instrument === original.instrument) {
        expect(take).toBeNull();
        continue;
      }
      expect(undoDepth(state)).toEqual(0);
      const player = new TrackPlayer(engine);
      player.start(loop, 92);
      clock.currentTime = 0.45;
      const originalStep = player.position(original.name).step;
      const otherStep = player.position(other.name).step;
      player.previewInstrument(original.name, take.patch, take.pattern);
      const expected = mode === 'sound' ? original : source;
      expect(player.previewPosition().loop.length).toBe(expected.length);
      expect(player.previewPosition().step * expected.step).toBeCloseTo(originalStep * original.step);
      player.compareInstrument(true);
      expect(player.position(original.name).step).toBe(originalStep);
      player.compareInstrument(false);
      player.keepInstrument();
      const kept = state.update({ changes: take.changes }).state;
      const score = parse(kept.doc.toString());
      const track = score.tracks[index];
      expect(track.instrument).toBe(mode === 'notes' ? original.instrument : source.instrument);
      expect(track.volume).toBe(original.volume);
      expect(track.step).toBe(expected.step);
      const music = t => t.events.map(e => [e.pitch, e.chord, e.duration]);
      expect(music(track)).toEqual(music(expected));
      expect(music(score.tracks[1 - index])).toEqual(music(other));
      player.queue(score, 92);
      expect(player.pending).toBe(false);
      expect(player.position(other.name).step).toBe(otherStep);
      expect(undoDepth(kept)).toBe(1);
      expect(undo({ state: kept, dispatch: tr => expect(tr.newDoc.eq(state.doc)).toBe(true) })).toBe(true);
      player.stop();
    }
  });

  it('lights the borrowed pitch without mapping its line into the written score', () => {
    const { clock, engine, loop, sources, tryPart } = session();
    const player = new TrackPlayer(engine);
    const name = loop.tracks[0].name;
    const take = tryPart(0, sources.find(s => s.name === 'melody'), 'notes');
    player.start(loop, 92);
    clock.currentTime = 0.36; // Third sixteenth. Daybreak holds D5, First Light starts G4.
    player.previewInstrument(name, take.patch, take.pattern);
    const written = player.position(name).event;
    const trial = player.previewPosition();
    expect(written.pitch).toBe('d5');
    expect(trial.event.pitch).toBe('g4');
    expect(loopFeedback(written, trial, false)).toEqual({ event: trial.event, line: null });

    player.compareInstrument(true); // Hold Original hides the trial from the view.
    expect(loopFeedback(written, null, false)).toEqual({ event: written, line: written.line });
    player.compareInstrument(false);
    player.setMuted(name, true);
    for (const position of [trial, null]) {
      expect(loopFeedback(written, position, player.isMuted(name))).toEqual({ event: null, line: null });
    }
    player.stop();
  });

  it('preserves sharps, numbered comments, implicit step size and unrelated text', () => {
    const score = 'loop light\n  track left\n    note c#-1 #1 important\n  track right\n    note f#4 #2';
    const { tryPart, state, sources, parse } = session(score);
    const { changes } = tryPart(0, sources[0], 'both');
    const text = state.update({ changes }).newDoc.toString();
    expect(text).toContain('note a3 chord minor for 3 #1 important\n');
    expect(text).toContain('  track right\n    note f#4 #2');
    expect(parse(text).tracks[0].step).toBe(sources[0].step);
  });

  it('does not flatten a song, phrases, tied chords or empty tracks', () => {
    const track = session().loop.tracks[0];
    expect(acceptsNotes(track, true)).toBe(false);
    for (const extra of [{ phrases: [{}] }, { events: [{ groupLine: 4 }] }, { events: [] }]) {
      expect(acceptsNotes({ ...track, ...extra }, false)).toBe(false);
    }
  });
});
