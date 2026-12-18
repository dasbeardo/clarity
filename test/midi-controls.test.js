import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { createMidiControls } from '../src/ui/midi-controls.js';

schemas.initializeChordValues();

const text = `variable a = 10 [0, 100]
variable b = 20 [0, 100] # linked
cc 74
  controls b
cc 75
  controls a
cc 76
  controls b
oscillator lead
  volume b`;

function rig() {
  let state = EditorState.create({ doc: text });
  const frames = [];
  const snapshot = vi.fn(() => {
    const store = new InstanceStore();
    const result = new Parser(schemas, store).parse(state.doc.toString());
    return result.success ? { store, doc: state.doc, sourceMap: result.sourceMap } : null;
  });
  const apply = vi.fn(changes => { state = state.update({ changes }).state; });
  const controls = createMidiControls({ snapshot, apply, schedule: fn => frames.push(fn) });
  return {
    ...controls, apply, snapshot, frames,
    write(doc) {
      controls.clear();
      state = EditorState.create({ doc });
    },
    flush() {
      frames.shift()();
      return state.doc.toString();
    },
  };
}

describe('MIDI knob edits', () => {
  it('resolves a moved declaration and its edited range at the frame boundary', () => {
    const knobs = rig();
    const doc = '# new line\n' + text.replace('20 [0, 100]', '0 [0, 1]');
    knobs.write(doc);
    knobs.move(74, 64);
    expect(knobs.flush()).toBe(doc.replace('b = 0 ', 'b = 0.5 '));
  });

  it('lets a newer edit or silence withdraw a pending write', () => {
    const knobs = rig();
    knobs.move(74, 127);
    knobs.write('# new line\n' + text);
    expect(knobs.flush()).toBe('# new line\n' + text);
    knobs.move(75, 0);
    knobs.clear();
    knobs.flush();
    expect(knobs.snapshot).not.toHaveBeenCalled();
    expect(knobs.apply).not.toHaveBeenCalled();
  });

  it('applies one change per variable and resolves collisions by arrival order', () => {
    const knobs = rig();
    knobs.move(74, 12);
    knobs.move(76, 80);
    knobs.move(74, 127);
    knobs.move(75, 0);
    expect(knobs.frames).toHaveLength(1);
    expect(knobs.flush()).toBe(text.replace('a = 10', 'a = 0').replace('b = 20', 'b = 100'));
    expect(knobs.apply).toHaveBeenCalledTimes(1);
    expect(knobs.apply.mock.calls[0][0]).toHaveLength(2);
    knobs.move(74, 127);
    knobs.move(79, 100);
    knobs.flush();
    expect(knobs.apply).toHaveBeenCalledTimes(1);
  });

  it('skips incomplete scores and resumes with the new mapping', () => {
    const knobs = rig();
    knobs.write(text + '\n  wave typo');
    knobs.move(74, 127);
    knobs.flush();
    expect(knobs.apply).not.toHaveBeenCalled();
    const remapped = text.replace('controls b', 'controls a');
    knobs.write(remapped);
    knobs.move(74, 127);
    expect(knobs.flush()).toBe(remapped.replace('a = 10', 'a = 100'));
  });
});
