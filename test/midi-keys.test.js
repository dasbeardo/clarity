import { describe, expect, it, vi } from 'vitest';
import { createMidiKeys } from '../src/ui/midi-keys.js';

function rig() {
  const start = vi.fn(), stop = vi.fn(), lift = vi.fn(), setBend = vi.fn(), cutSource = vi.fn();
  const holdPad = vi.fn(() => lift);
  const padFor = vi.fn(() => null);
  const keys = createMidiKeys({ start, stop, padFor, holdPad, setBend, cutSource });
  return { keys, start, stop, holdPad, lift, padFor, setBend, cutSource };
}

describe('MIDI note ownership', () => {
  it('releases the original note even if a pad definition appeared while held', () => {
    const { keys, start, stop, padFor, holdPad } = rig();
    keys.note('a', 9, 36, 97);
    padFor.mockReturnValue('pad_1');
    keys.note('a', 9, 36, 0);
    keys.note('a', 9, 36, 0);
    expect(start).toHaveBeenCalledWith(expect.any(String), 36, { velocity: 97, source: expect.any(String) });
    expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[0][0]);
    expect(holdPad).not.toHaveBeenCalled();
  });

  it('lifts a deleted modifier immediately, even with the pedal down', () => {
    const { keys, stop, padFor, holdPad, lift } = rig();
    padFor.mockReturnValueOnce('pad_1');
    keys.sustain('a', 9, true);
    keys.note('a', 9, 36, 100);
    keys.note('a', 9, 36, 0);
    expect(holdPad).toHaveBeenCalledExactlyOnceWith('pad_1');
    expect(lift).toHaveBeenCalledExactlyOnceWith({ reset: false });
    expect(stop).not.toHaveBeenCalled();
  });

  it('separates CC buttons from notes and releases a chord on its last input', () => {
    const { keys, holdPad, lift, stop } = rig();
    keys.note('a', 1, 36, 100);
    keys.button('a', 1, 36, 'cc_36');
    keys.button('a', 1, 36, 'cc_36');
    keys.button('b', 2, 36, 'cc_36');
    keys.button('a', 1, 36, null);
    expect(holdPad).toHaveBeenCalledExactlyOnceWith('cc_36');
    expect(stop).not.toHaveBeenCalled();
    expect(lift).not.toHaveBeenCalled();
    keys.disconnect('b');
    expect(lift).toHaveBeenCalledTimes(1);
    keys.note('a', 1, 36, 0);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('keeps a common modifier until the last controller lets go', () => {
    const { keys, padFor, holdPad, lift } = rig();
    padFor.mockReturnValue('pad_1');
    keys.note('a', 9, 36, 110);
    keys.note('a', 9, 36, 110);
    keys.note('b', 9, 36, 100);
    keys.disconnect('a');
    expect(holdPad).toHaveBeenCalledTimes(1);
    expect(lift).not.toHaveBeenCalled();
    keys.note('b', 9, 36, 0);
    expect(lift).toHaveBeenCalledTimes(1);
  });

  it('separates the same pitch and sustain by input and channel', () => {
    const { keys, start, stop } = rig();
    keys.sustain('a', 0, true);
    for (const [port, channel] of [['a', 0], ['b', 0], ['a', 1]]) {
      keys.note(port, channel, 60, 110);
      keys.note(port, channel, 60, 0);
    }
    const ids = start.mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(3);
    expect(stop.mock.calls).toEqual([[ids[1]], [ids[2]]]);
    keys.sustain('a', 0, false);
    expect(stop).toHaveBeenLastCalledWith(ids[0]);
  });

  it('does not release a retriggered note on pedal-up', () => {
    const { keys, start, stop } = rig();
    keys.sustain('a', 0, true);
    keys.note('a', 0, 60, 70);
    keys.note('a', 0, 60, 0);
    keys.note('a', 0, 60, 110);
    keys.sustain('a', 0, false);
    expect(start).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(1);
    keys.note('a', 0, 60, 0);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('unplugs a sustained note without cutting another device or resetting its bend', () => {
    const { keys, start, stop, setBend } = rig();
    keys.sustain('a', 0, true);
    keys.note('a', 0, 60, 110);
    keys.note('a', 0, 60, 0);
    keys.note('b', 0, 60, 110);
    keys.bend('a', 0, 1);
    keys.bend('b', 0, -0.5);
    keys.disconnect('a');
    expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[0][0]);
    expect(setBend).toHaveBeenLastCalledWith(-0.5);
    keys.disconnect('b');
    expect(stop).toHaveBeenLastCalledWith(start.mock.calls[1][0]);
    expect(setBend).toHaveBeenLastCalledWith(0);
    keys.note('a', 0, 60, 110);
    keys.note('a', 0, 60, 0);
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it('clears all controllers without revoicing, leaks or stale releases', () => {
    const { keys, stop, padFor, lift, setBend } = rig();
    padFor.mockReturnValueOnce('pad_1');
    keys.note('a', 9, 36, 110);
    keys.sustain('b', 0, true);
    keys.note('b', 0, 60, 110);
    keys.bend('b', 0, 1);
    keys.clear();
    keys.clear();
    keys.note('a', 9, 36, 0);
    keys.note('b', 0, 60, 0);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(lift).toHaveBeenCalledExactlyOnceWith({ reset: true });
    expect(setBend).toHaveBeenLastCalledWith(0);
    keys.note('b', 0, 60, 110);
    keys.note('b', 0, 60, 0);
    expect(stop).toHaveBeenCalledTimes(2);
  });
});

describe('MIDI channel messages', () => {
  it('treats All Notes Off as key lifts on this channel, respecting the pedal', () => {
    const { keys, stop, start, cutSource } = rig();
    keys.sustain('a', 1, true);
    for (const [port, ch] of [['a', 0], ['a', 1], ['b', 1]]) keys.note(port, ch, 60, 80);
    expect(keys.channelMode('a', 1, 123)).toBe(true);
    expect(stop).not.toHaveBeenCalled();
    keys.sustain('a', 1, false);
    expect(stop.mock.calls).toEqual([[start.mock.calls[1][0]]]);
    keys.channelMode('a', 0, 123);
    expect(stop.mock.calls[1]).toEqual([start.mock.calls[0][0]]);
    expect(cutSource).not.toHaveBeenCalled();
    keys.clear();
    expect(stop.mock.calls[2]).toEqual([start.mock.calls[2][0]]);
  });

  it('cuts only the matching source with All Sound Off, including pedal holds and tails', () => {
    const { keys, start, stop, cutSource } = rig();
    keys.sustain('a', 0, true);
    keys.note('a', 0, 60, 90);
    keys.note('a', 0, 60, 0);
    keys.note('a', 1, 60, 90);
    keys.note('b', 0, 60, 90);
    const [held, otherChannel, otherPort] = start.mock.calls;
    keys.channelMode('a', 0, 120);
    expect(stop).toHaveBeenCalledExactlyOnceWith(held[0]);
    expect(cutSource).toHaveBeenCalledExactlyOnceWith(held[2].source);
    expect(new Set([held, otherChannel, otherPort].map(args => args[2].source)).size).toBe(3);
    keys.channelMode('a', 0, 120);
    expect(cutSource).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('resets the pedal and its own bend without lifting keys still played', () => {
    const { keys, stop, start, setBend } = rig();
    keys.note('a', 0, 60, 90);
    keys.sustain('a', 0, true);
    keys.note('a', 0, 62, 90);
    keys.note('a', 0, 62, 0);
    keys.bend('a', 1, 0.5);
    keys.channelMode('a', 0, 121);
    expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[1][0]);
    keys.channelMode('b', 1, 121);
    expect(setBend).toHaveBeenLastCalledWith(0.5);
    keys.channelMode('a', 1, 121);
    expect(setBend).toHaveBeenLastCalledWith(0);
    expect(keys.channelMode('a', 0, 74)).toBe(false);
    keys.note('a', 0, 60, 0);
    expect(stop).toHaveBeenLastCalledWith(start.mock.calls[0][0]);
  });

  it('keeps a shared pad until the second controller releases it', () => {
    const { keys, padFor, lift } = rig();
    padFor.mockReturnValue('pad_1');
    keys.note('a', 9, 36, 100);
    keys.note('b', 9, 36, 100);
    keys.channelMode('a', 9, 120);
    expect(lift).not.toHaveBeenCalled();
    keys.channelMode('b', 9, 123);
    expect(lift).toHaveBeenCalledExactlyOnceWith({ reset: false });
  });
});
