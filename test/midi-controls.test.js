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
  const onPickup = vi.fn();
  const controls = createMidiControls({ snapshot, apply, onPickup, schedule: fn => frames.push(fn) });
  return {
    ...controls, apply, snapshot, frames, onPickup,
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
    knobs.move(74, 0); // pick up the new starting value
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
    knobs.move(75, 13);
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
    knobs.move(74, 13);
    knobs.move(74, 127);
    expect(knobs.flush()).toBe(remapped.replace('a = 10', 'a = 100'));
  });
});

describe('Soft pickup', () => {
  it('shows the direction and MIDI target, then catches without writing the learned position', () => {
    const knobs = rig();
    knobs.prime(74, 92, 'usb', 2);
    expect(knobs.flush()).toBe(text);
    expect(knobs.onPickup).toHaveBeenLastCalledWith({
      name: 'b', value: 20, min: 0, max: 100, number: 74, raw: 92, target: 25,
      direction: 'down', port: 'usb', channel: 2,
    });
    knobs.move(74, 45, 'usb', 2);
    knobs.move(74, 25, 'usb', 2);
    knobs.move(74, 25, 'usb', 2);
    expect(knobs.flush()).toBe(text);
    expect(knobs.onPickup).toHaveBeenLastCalledWith(null);
    expect(knobs.apply).not.toHaveBeenCalled();
    knobs.move(74, 24, 'usb', 2);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 19'));
  });

  it('finds a crossing even when a quick reversal ends on the starting side in one frame', () => {
    const knobs = rig();
    for (const raw of [0, 10, 25, 12]) knobs.move(74, raw);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 9'));
    expect(knobs.apply).toHaveBeenCalledTimes(1);
    expect(knobs.snapshot).toHaveBeenCalledOnce();
  });

  it('stays smooth when messages skip the target and returns to absolute values at a hard stop', () => {
    const knobs = rig();
    knobs.move(74, 10);
    knobs.move(74, 80); // a big jump over 25
    expect(knobs.flush()).toBe(text);
    knobs.move(74, 81); // 1/47 of the remaining range
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 22'));
    knobs.move(74, 80);
    expect(knobs.flush()).toBe(text);
    knobs.move(74, 40);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 10'));
    knobs.move(74, 127);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 100'));
    knobs.move(74, 64);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 50'));
  });

  it('catches at either hard stop without needing a second movement', () => {
    const knobs = rig();
    knobs.move(74, 108);
    knobs.move(75, 2);
    expect(knobs.flush()).toBe(text);
    knobs.move(74, 0);
    knobs.move(75, 127);
    expect(knobs.flush()).toBe(text.replace('b = 20', 'b = 0').replace('a = 10', 'a = 100'));
  });

  it('re-arms after an edit, undo, destination or range change but keeps unrelated edits', () => {
    const knobs = rig();
    knobs.move(74, 25);
    knobs.flush();
    knobs.write('# note\n' + text);
    knobs.move(74, 127);
    expect(knobs.flush()).toContain('b = 100');
    knobs.write(text);
    knobs.move(74, 120);
    expect(knobs.flush()).toBe(text);
    knobs.move(74, 25);
    knobs.flush();
    const range = text.replace('20 [0, 100]', '20 [0, 1000]');
    knobs.write(range);
    knobs.move(74, 27);
    expect(knobs.flush()).toBe(range);
    const remapped = text.replace('controls b', 'controls a');
    knobs.write(remapped);
    knobs.move(74, 0);
    expect(knobs.flush()).toBe(remapped);
    expect(knobs.onPickup).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'a', direction: 'up' }));
  });

  it('separates ports, channels and controllers sharing a variable', () => {
    const knobs = rig();
    knobs.move(74, 25, 'A', 1);
    knobs.move(74, 25, 'A', 2);
    knobs.move(74, 25, 'B', 1);
    knobs.move(76, 25, 'A', 1);
    knobs.flush();
    knobs.move(74, 64, 'A', 1);
    const changed = text.replace('b = 20', 'b = 50');
    expect(knobs.flush()).toBe(changed);
    knobs.move(74, 26, 'A', 2);
    knobs.move(74, 26, 'B', 1);
    knobs.move(76, 26, 'A', 1);
    expect(knobs.flush()).toBe(changed);
    expect(knobs.onPickup).toHaveBeenLastCalledWith(expect.objectContaining({
      port: 'A', number: 76, channel: 1, target: 64, direction: 'up',
    }));
  });

  it('discards only the disconnected or reset channel, including its pending input', () => {
    const knobs = rig();
    knobs.move(74, 25, 'A', 2);
    knobs.move(75, 13, 'A', 1);
    knobs.flush();
    knobs.move(74, 80, 'A', 2);
    knobs.move(75, 64, 'A', 1);
    knobs.reset('A', 2);
    const changed = text.replace('a = 10', 'a = 50');
    expect(knobs.flush()).toBe(changed);
    knobs.move(74, 80, 'A', 2);
    expect(knobs.flush()).toBe(changed);
    knobs.reset('A');
    expect(knobs.onPickup).toHaveBeenLastCalledWith(null);
    knobs.move(75, 120, 'A', 1);
    expect(knobs.flush()).toBe(changed);
    knobs.reset();
    knobs.move(75, 0, 'A', 1);
    expect(knobs.flush()).toBe(changed);
  });

  it('never rewrites formatting at contact or when a sweep comes back to the same value', () => {
    const knobs = rig();
    const doc = text.replace('b = 20', 'b = 20.00');
    knobs.write(doc);
    knobs.prime(74, 25);
    expect(knobs.flush()).toBe(doc);
    knobs.move(74, 48);
    knobs.move(74, 25);
    expect(knobs.flush()).toBe(doc);
    expect(knobs.apply).not.toHaveBeenCalled();
  });

  it('only moves forward after pickup, even when rounding a finely written value', () => {
    const knobs = rig();
    const doc = text.replace('20 [0, 100]', '0.210469 [0.03125, 1]');
    knobs.write(doc);
    knobs.move(74, 23); // nearest physical step
    knobs.move(74, 24); // ordinary rounding would move backwards to 0.21
    expect(knobs.flush()).toBe(doc);
    knobs.move(74, 25);
    expect(knobs.flush()).toBe(doc.replace('0.210469', '0.22'));
    knobs.move(74, 0);
    expect(knobs.flush()).toBe(doc.replace('0.210469', '0.03125'));
  });

  it('preserves exact boundaries across fractional, signed and descending ranges', () => {
    for (const [min, max] of [[0.0001, 20], [-100, 100], [0.03125, 1], [10, -10]]) {
      const knobs = rig();
      const withValue = value => text.replace('20 [0, 100]', value + ' [' + min + ', ' + max + ']');
      const doc = withValue((min + max) / 2);
      knobs.write(doc);
      knobs.move(74, 0);
      expect(knobs.flush()).toBe(doc);
      knobs.move(74, 127);
      expect(knobs.flush()).toBe(withValue(max));
      knobs.move(74, 0);
      expect(knobs.flush()).toBe(withValue(min));
    }
  });

  it('preserves direct pedal behavior for a hand-written binding', () => {
    const knobs = rig();
    const doc = text.replace('cc 74', 'cc 64');
    knobs.write(doc);
    knobs.prime(64, 127);
    knobs.prime(120, 0);
    expect(knobs.frames).toHaveLength(0);
    knobs.move(64, 127);
    expect(knobs.flush()).toBe(doc.replace('b = 20', 'b = 100'));
  });

  it('clears stale pickup feedback immediately after an edit without dropping new input', () => {
    const m = rig();
    m.move(74, 0);
    m.flush();
    m.reconcile(m.snapshot().store);
    expect(m.onPickup).toHaveBeenCalledTimes(1);
    m.write(text.replace('b = 20', 'b = 50'));
    m.move(74, 120);
    m.reconcile(m.snapshot().store);
    expect(m.onPickup).toHaveBeenLastCalledWith(null);
    expect(m.flush()).toContain('b = 50');
    expect(m.onPickup).toHaveBeenLastCalledWith(expect.objectContaining({ direction: 'down', value: 50 }));
  });

  it('relearning a controller removes its previous latch and pending writes', () => {
    const knobs = rig();
    knobs.move(74, 25);
    knobs.flush();
    knobs.move(74, 127);
    knobs.prime(74, 0);
    expect(knobs.flush()).toBe(text);
    knobs.move(74, 12);
    expect(knobs.flush()).toBe(text);
  });
});
