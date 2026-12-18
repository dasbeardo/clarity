import { describe, expect, it, vi } from 'vitest';
import { createHeldKeys } from '../src/ui/held-keys.js';

function piano() {
  const press = vi.fn(() => true);
  const release = vi.fn();
  return { press, release, keys: createHeldKeys(press, release) };
}

describe('shared piano keys', () => {
  it.each([
    ['KeyD', 1, 'KeyD', 1],
    ['KeyD', 1, 1, 'KeyD'],
    [1, 'KeyD', 'KeyD', 1],
    [1, 'KeyD', 1, 'KeyD'],
    [1, 2, 1, 2],
  ])('down %s, %s then up %s, %s plays once', (first, second, lift, last) => {
    const { keys, press, release } = piano();
    keys.down(first, 'd');
    keys.down(second, 'd');
    expect(press).toHaveBeenCalledExactlyOnceWith('d');
    keys.up(lift);
    expect(release).not.toHaveBeenCalled();
    keys.up(last);
    expect(release).toHaveBeenCalledExactlyOnceWith('d');
  });

  it('ignores key repeat, unmatched releases and a second release after pointercancel', () => {
    const { keys, press, release } = piano();
    keys.down('Digit1', '1');
    keys.down('Digit1', '1');
    keys.down(1, 'f');
    expect(keys.up('KeyD')).toBe(false);
    expect(keys.up(1)).toBe(true);
    expect(keys.up(1)).toBe(false);
    expect(press).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledExactlyOnceWith('f');
    keys.up('Digit1');
    expect(release).toHaveBeenLastCalledWith('1');
  });

  it('clears physical keys while preserving touches, including a shared note', () => {
    const { keys, press, release } = piano();
    keys.down('KeyD', 'd');
    keys.down(1, 'd');
    keys.down(2, 'a');
    keys.down('KeyF', 'f');
    keys.clearPhysical();
    keys.clearPhysical();
    expect(release).toHaveBeenCalledExactlyOnceWith('f');
    expect(keys.up('KeyD')).toBe(false);
    expect(keys.up('KeyF')).toBe(false);
    keys.down('KeyF', 'f');
    expect(press).toHaveBeenCalledTimes(4);
    keys.up(1);
    keys.up(2);
    keys.up('KeyF');
    expect(release.mock.calls).toEqual([['f'], ['d'], ['a'], ['f']]);
  });

  it('releases each key once on blur, then accepts the same inputs again', () => {
    const { keys, press, release } = piano();
    keys.down(1, 'd');
    keys.down('KeyD', 'd');
    keys.down('KeyF', 'f');
    keys.clear();
    keys.clear();
    keys.up(1);
    expect(release.mock.calls).toEqual([['d'], ['f']]);
    keys.down('KeyD', 'd');
    expect(press).toHaveBeenCalledTimes(3);
  });

  it('does not capture an unmapped key', () => {
    const { keys, press, release } = piano();
    press.mockReturnValue(false);
    expect(keys.down('Enter', 'enter')).toBe(false);
    expect(keys.up('Enter')).toBe(false);
    expect(release).not.toHaveBeenCalled();
  });
});
