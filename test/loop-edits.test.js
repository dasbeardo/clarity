import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, isolateHistory, undo, undoDepth } from '@codemirror/commands';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { MAX_LOOP_TRACKS } from '../src/dsl/loop.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import {
  addLoop, addSong, addTrack, appendSteps, changeStep, changeTempo, changeTrackInstrument, changeTrackVolume, extendStep,
} from '../src/editor/loop-edits.js';
import { DUSK_PHRASE } from '../src/presets.js';

schemas.initializeChordValues();

function parse(doc) {
  const text = doc.toString();
  const store = new InstanceStore();
  const { loop, sourceMap, errors } = new Parser(schemas, store).parse(text);
  expect(errors).toEqual([]);
  return { text, store, loop, sourceMap };
}

// Run each gesture as one editor transaction. Reparse its output and verify
// a single undo restores the preceding source, including the whitespace.
function edit(text, gesture) {
  const state = EditorState.create({ doc: text, extensions: [history()] });
  const changes = gesture(state.doc, parse(state.doc));
  expect(changes).not.toBeNull();
  const first = Array.isArray(changes) ? changes[0] : changes;
  const next = state.update({
    changes, userEvent: 'input.loop', annotations: isolateHistory.of('full'),
    selection: { anchor: first.from + first.insert.length },
  }).state;
  expect(undoDepth(next)).toBe(1);
  let restored;
  undo({ state: next, dispatch: tr => { restored = tr.newDoc; } });
  expect(restored.eq(state.doc)).toBe(true);
  return { ...parse(next.doc), cursorLine: next.doc.lineAt(next.selection.main.head).number };
}

describe('Writing loop events', () => {
  it('arranges the sounding parts in one undoable edit and leaves later blocks alone', () => {
    const phrase = 'loop rise\n  track bell\n    note b4\n  track spare\n  track low-end\n    note e2 # ring';
    const tail = '\n\n# reusable sound\noscillator lead\n  wave sine';
    const added = edit(phrase + tail, (doc, { loop }) => addSong(doc, loop));
    expect(added.text).toBe(phrase + '\n\nsong\n  2 bars bell\n  2 bars bell low-end' + tail);
    expect(added.loop.song.beats).toBe(16);
    expect(addSong(null, added.loop)).toBeNull();
  });

  it('writes a level only on the selected track, preserving its comments and spacing', () => {
    const text = 'loop light\n  track keys\n    step 1/8 # keep\n    note c4\n  track air\n     volume  35 # lift';
    const one = edit(text, (doc, { loop }) => changeTrackVolume(doc, loop.tracks[0], '90'));
    expect(one.text).toBe(text.replace('# keep', '# keep\n    volume 90'));
    const two = edit(one.text, (doc, { loop }) => changeTrackVolume(doc, loop.tracks[1], '18'));
    expect(two.text).toBe(one.text.replace('35', '18'));
    const three = edit(two.text, (doc, { loop }) => appendSteps(doc, loop.tracks[1], ['note g4']));
    expect(three.text).toContain('# lift\n     note g4');
  });
  it.each(['', '   ', '\n \n\t', '# sketch'])('adds a playable empty loop to %j', text => {
    const result = edit(text, addLoop);
    expect(result.loop).toMatchObject({ step: 1/8, events: [], length: 0 });
    expect(Object.keys(result.store.components.global.oscillators)).toHaveLength(1);
    if (text.includes('#')) expect(result.text).toContain(text);
  });

  it('preserves the instrument when adding a loop and writes Dusk as one change', () => {
    const patch = 'oscillator keys\n  wave sine\n\n# phrase below\n';
    const empty = edit(patch, addLoop);
    expect(empty.text).toBe(patch + '\nloop phrase\n  step 1/8');
    const { loop } = edit(empty.text, (doc, score) => appendSteps(doc, score.loop, DUSK_PHRASE));
    expect(loop.length).toBe(16);
    const [sus, dominant] = loop.events.slice(-2);
    expect(sus.groupLine).toBeTruthy();
    expect(dominant.groupLine).toBe(sus.groupLine);
  });

  it('appends at the root indentation after nested changes, before the next section', () => {
    const group = 'loop light\n\tnote G#3\n\t\tchord sus4\n\t\tchord dominant7 # resolve';
    const tail = '\n\n# live trigger\nnote c4\n  chord major\n';
    const added = edit(group + tail, (doc, { loop }) => appendSteps(doc, loop, ['rest', 'note Bb2']));
    expect(added.text).toBe(group + '\n\trest\n\tnote Bb2' + tail);
    expect(added.loop.events.map(e => e.midi)).toEqual([56, 56, null, 46]);
    expect(added.store.getTriggerAttribute('note_c4', 'chord')).toBe('major');
  });

  it('inserts an explicit duration before the comment, leaving a sharp intact', () => {
    const text = 'loop idea\n  note C#4   # for 99  \n  rest';
    const added = edit(text, (doc, { loop }) => extendStep(doc, loop.events[0]));
    expect(added.text).toBe(text.replace('C#4', 'C#4 for 2'));
    expect(added.loop.events[0]).toMatchObject({ midi: 61, duration: 2 });
  });

  it('extends just one nested chord and shifts the next change one step', () => {
    const text = 'loop idea\n  note g3\n    chord sus4 for   9 # 9\n    chord dominant7 for 2';
    const added = edit(text, (doc, { loop }) => extendStep(doc, loop.events[0]));
    expect(added.text).toBe(text.replace('9 #', '10 #'));
    expect(added.loop.events.map(e => [e.groupLine, e.start, e.duration])).toEqual([[2, 0, 10], [2, 10, 2]]);
  });
});

describe('Writing tracks', () => {
  it('moves the original notes and their comments under main, ready to write a second track', () => {
    const head = 'loop dusk # demo\n  # time\n  step 1/16 # shared';
    const tail = '\n\n# patch\nmaster\n  tempo 96\n';
    const notes = ['  # held', '  note G#3', '    chord sus4', '    chord dominant7 # resolve', '', '  rest'];
    const text = [head, ...notes].join('\n') + tail;
    const result = edit(text, (doc, { loop }) => {
      const change = addTrack(doc, loop);
      expect(change.insert.endsWith('track part2')).toBe(true);
      return change;
    });
    expect(result.text).toBe([
      head, '  track main', '    # held', '    note G#3', '      chord sus4',
      '      chord dominant7 # resolve', '', '    rest', '  track part2',
    ].join('\n') + tail);
    expect(result.loop.tracks).toMatchObject([
      { name: 'main', step: 1/16, length: 3 }, { name: 'part2', step: 1/16, length: 0 },
    ]);
    expect(result.loop.tracks[0].events.map(e => e.groupLine)).toEqual([6, 6, null]);
  });

  it('keeps a late step global and preserves the tab style', () => {
    const text = 'loop pulse\n\tnote d3 for 2\n\tstep 1/4  # shared\n\trest';
    const result = edit(text, (doc, { loop }) => addTrack(doc, loop));
    expect(result.text).toBe('loop pulse\n\tstep 1/4  # shared\n\ttrack main\n\t\tnote d3 for 2\n\t\trest\n\ttrack part2');
    expect(result.loop.tracks.map(t => t.step)).toEqual([1/4, 1/4]);
  });

  it('picks an unused name without reformatting existing tracks or the next section', () => {
    const head = 'loop many\n    track first\n        note c4\n    track part3\n        rest for 2';
    const tail = '\nmaster\n  tempo 95';
    const result = edit(head + tail, (doc, { loop }) => addTrack(doc, loop));
    expect(result.text).toBe(head + '\n    track part4' + tail);
  });

  it('writes the Dusk chord changes under an empty track before its sibling', () => {
    const head = 'loop pulse\n\ttrack upper';
    const tail = '\n\ttrack lower\n\t\tnote d3 for 8';
    const result = edit(head + tail, (doc, { loop }) => appendSteps(doc, loop.tracks[0], DUSK_PHRASE));
    expect(result.text).toContain('\t\tnote g3\n\t\t\tchord sus4 for 2\n\t\t\tchord dominant7 for 2' + tail);
    expect(result.loop.tracks.map(t => t.length)).toEqual([16, 8]);
  });

  it('changes the step only inside the selected track, including its first edit', () => {
    const head = 'loop duet\n  step 1/16\n  track bass\n    note a2\n  track lead # play here';
    const writeStep = value => (doc, { loop }) => changeStep(doc, loop.tracks[1], value);
    const added = edit(head, writeStep('1/4'));
    const changed = edit(added.text, writeStep('1/8'));
    expect(changed.text).toBe(head + '\n    step 1/8');
    expect(changed.loop.tracks.map(t => t.step)).toEqual([1/16, 1/8]);
  });

  it('leaves empty flat loops and full track lists alone', () => {
    const full = Array.from({ length: MAX_LOOP_TRACKS }, (_, i) => '  track p' + i).join('\n');
    for (const body of ['  step 1/8', full]) {
      const { doc } = EditorState.create({ doc: 'loop song\n' + body });
      expect(addTrack(doc, parse(doc).loop)).toBeNull();
    }
  });
});

describe('Choosing a track instrument', () => {
  const tines = 'instrument tines\n  oscillator bell\n    wave sine';
  const reed = 'instrument reed\n  oscillator wind\n    wave triangle';
  const choose = (name, definition) => (doc, { loop }) =>
    changeTrackInstrument(doc, loop.tracks[0], name, definition);

  it.each(['', '\n', '\n\n'])('adds a definition with the assignment as one gesture at EOF %j', suffix => {
    const header = 'loop duo\n\ttrack left # play';
    const result = edit(header + suffix, choose('tines', tines));
    expect(result.text).toBe(header + '\n\t\tinstrument tines\n\n' + tines);
    expect(result.loop.tracks[0].instrument).toBe('tines');
    expect(result.cursorLine).toBe(result.loop.tracks[0].instrumentLine);
  });

  it('reuses a definition and leaves the other track and trailing comments alone', () => {
    const head = 'loop duo\n  track left';
    const tail = '\n     step 1/8 # pulse\n     note c4\n  track right\n    instrument reed\n    note c4\n\n' + reed;
    const result = edit(head + tail, choose('reed'));
    expect(result.text).toBe(head + '\n     instrument reed' + tail);
    expect(result.loop.tracks.map(t => t.instrument)).toEqual(['reed', 'reed']);
  });

  it('replaces just the name, preserves inline notes, and can restore the shared sound', () => {
    const head = 'loop solo\n  track left\n     ';
    const tail = '# keep reed\n     note g4\n\n' + reed;
    const original = head + 'instrument\t reed   ' + tail;
    const result = edit(original, choose('tines', tines));
    expect(result.text).toBe(head + 'instrument\t tines   ' + tail + '\n\n' + tines);
    expect(result.cursorLine).toBe(3);
    const cleared = edit(result.text, choose(''));
    expect(cleared.text).toBe(head + tail + '\n\n' + tines);
    expect(cleared.loop.tracks[0].instrument).toBeUndefined();
  });

  it('removes a bare assignment at the end without deleting the track or definition', () => {
    const original = tines + '\n\nloop solo\n  track left';
    const result = edit(original + '\n    instrument tines', choose(''));
    expect(result.text).toBe(original);
    expect(result.cursorLine).toBe(result.loop.tracks[0].line);
  });

  it('uses the instrument indentation for new events, step and volume', () => {
    const head = tines + '\n\nloop solo\n  track left\n     instrument tines';
    const result = edit(head, (doc, { loop }) => appendSteps(doc, loop.tracks[0], ['note g4']));
    const level = edit(result.text, (doc, { loop }) => changeTrackVolume(doc, loop.tracks[0], '75'));
    const step = edit(level.text, (doc, { loop }) => changeStep(doc, loop.tracks[0], '1/4'));
    expect(step.text).toBe(head + '\n     step 1/4\n     volume 75\n     note g4');
  });

  it('does nothing when reselecting the same sound', () => {
    const { doc } = EditorState.create({ doc: tines + '\n\nloop duo\n  track left\n    instrument tines\n  track right' });
    const [left, right] = parse(doc).loop.tracks;
    expect(changeTrackInstrument(doc, left, 'tines')).toBeNull();
    expect(changeTrackInstrument(doc, right, '')).toBeNull();
  });
});

describe('Step size and tempo', () => {
  it('replaces only the step fraction and keeps references to other fractions in comments', () => {
    const text = 'loop dusk # 1/8\n    step   1/8  # was 1/4\n    rest for 2';
    const result = edit(text, (doc, { loop }) => changeStep(doc, loop, '1/16'));
    expect(result.text).toBe(text.replace('step   1/8', 'step   1/16'));
    expect(result.loop).toMatchObject({ step: 1/16, length: 2 });
  });

  it('inserts a missing step under the header at the note indentation', () => {
    const text = 'loop dusk  # sketch\n\tnote g3\n\t\tchord sus4';
    const result = edit(text, (doc, { loop }) => changeStep(doc, loop, '1/4'));
    expect(result.text).toBe(text.replace('sketch', 'sketch\n\tstep 1/4'));
    expect(result.loop.step).toBe(1/4);
  });

  it.each(['', '\nmaster\n  volume 75'])('adds a missing master tempo with %j', suffix => {
    const text = 'loop idea\n  note c4' + suffix;
    const result = edit(text, (doc, { sourceMap }) => changeTempo(doc, sourceMap, '110'));
    expect(result.store.getTriggerAttribute('master', 'tempo')).toBe(110);
    expect(result.loop.length).toBe(1);
    expect(result.text.match(/^master$/gm)).toHaveLength(1);
    if (suffix) expect(result.store.getTriggerAttribute('master', 'volume')).toBe(75);
  });

  it('updates a numeric tempo without changing spacing or comments', () => {
    const text = 'master\n  tempo   96.5  # pulse\nloop idea\n  note c4';
    const result = edit(text, (doc, { sourceMap }) => changeTempo(doc, sourceMap, '120'));
    expect(result.text).toBe(text.replace('96.5', '120'));
    expect(result.store.getTriggerAttribute('master', 'tempo')).toBe(120);
  });

  it('uses the last tempo declaration just as the engine does', () => {
    const text = 'master\n  tempo 90\n  tempo 100\nloop idea\n  note c4';
    const result = edit(text, (doc, { sourceMap }) => changeTempo(doc, sourceMap, '104'));
    expect(result.text).toBe(text.replace('100', '104'));
    expect(result.store.getTriggerAttribute('master', 'tempo')).toBe(104);
  });

  it.each(['pulse', 'pulse - 6', '96 + 6'])('protects the tempo binding %s', expression => {
    const { doc } = EditorState.create({ doc: 'variable pulse = 96\nmaster\n  tempo 80\n  tempo ' + expression });
    expect(changeTempo(doc, parse(doc).sourceMap, '114')).toBeNull();
  });
});

import { Text } from '@codemirror/state';
import * as edits from '../src/editor/loop-edits.js';
import { Parser as LoopParser } from '../src/dsl/parser.js';
import { InstanceStore as LoopStore } from '../src/dsl/instance-store.js';
import * as loopSchemas from '../src/dsl/schemas.js';

describe('Editing recorded timing', () => {
  loopSchemas.initializeChordValues();
  const parse = text => new LoopParser(loopSchemas, new LoopStore()).parse(text);
  const apply = (text, changes) => {
    const list = [changes].flat().filter(Boolean).sort((a, b) => a.from - b.from);
    let out = text, shift = 0;
    for (const c of list) {
      out = out.slice(0, c.from + shift) + c.insert + out.slice((c.to ?? c.from) + shift);
      shift += c.insert.length - ((c.to ?? c.from) - c.from);
    }
    return out;
  };
  const doc = 'loop take\n  step 1/8\n  note c4 # keep\n  note e4 for 2\n  rest\n  note g4 at 2 late 0.3 for 1.5 velocity 90';

  it('changes a note length, turns notes into rests and back', () => {
    const { loop } = parse(doc);
    const text = Text.of(doc.split('\n'));
    expect(apply(doc, edits.resizeNote(text, loop.events[0], 3))).toContain('note c4 for 3 # keep');
    expect(apply(doc, edits.resizeNote(text, loop.events[1], 1))).toContain('  note e4\n');
    expect(apply(doc, edits.noteToRest(text, loop.events[1]))).toContain('  rest for 2\n');
    expect(apply(doc, edits.noteToRest(text, loop.events[3]))).not.toContain('g4');
    expect(apply(doc, edits.restToNote(text, loop.events[2], 'note a4 chord minor'))).toContain('  note a4 chord minor\n');
  });

  it('snaps timing onto the grid and refines the grid without changing the sound', () => {
    const { loop } = parse(doc);
    const text = Text.of(doc.split('\n'));
    const snapped = apply(doc, edits.snapNotes(text, loop));
    expect(snapped).toContain('note g4 at 2 for 2 velocity 90');
    const fine = apply(doc, edits.refineGrid(text, loop, 1 / 16));
    expect(fine).toContain('step 1/16');
    expect(fine).toContain('note c4 for 2 # keep');
    expect(fine).toContain('note e4 for 4');
    expect(fine).toContain('rest for 2');
    expect(fine).toContain('note g4 at 3 late 0.6 for 3 velocity 90');
    const before = parse(doc).loop, after = parse(fine).loop;
    expect(after.length * after.step).toBe(before.length * before.step);
  });

  it('writes a played note and a quantize line', () => {
    expect(edits.playedNote({ pitch: 'c4', step: 4, late: -0.123, duration: 1.456, velocity: 70 }))
      .toBe('note c4 at 5 late -0.12 for 1.46 velocity 70');
    const { loop } = parse(doc);
    const text = Text.of(doc.split('\n'));
    expect(apply(doc, edits.changeQuantize(text, loop, 80))).toContain('step 1/8\n  quantize 80\n');
    expect(parse(apply(doc, edits.changeQuantize(text, loop, 80))).loop.quantize).toBe(80);
  });
});
