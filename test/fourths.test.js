import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFourths } from '../src/ui/fourths.js';

function emit(target, type, values) {
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values));
}

function surface() {
  const press = vi.fn();
  const release = vi.fn();
  const element = {
    classList: { add() {} },
    setAttribute() {},
    replaceChildren(...pads) { this.pads = pads; },
  };
  let focus;
  function createElement() {
    return Object.assign(new EventTarget(), {
      dataset: {},
      classList: { toggle() {} },
      setAttribute(key, value) { this[key] = value; },
      getBoundingClientRect: () => ({ top: 40, height: 60 }),
      focus() {
        if (focus) emit(focus, 'blur');
        focus = this;
        emit(this, 'focus');
      },
    });
  }
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { createElement }));
  const grid = createFourths({ element, press, release });
  const { pads } = element;
  const strike = (i, pointerId, clientY = 70) => emit(pads[i], 'pointerdown', { pointerId, clientY, button: 0 });
  return { ...grid, pads, press, release, strike };
}

describe('Fourths', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('lays out four ascending fourths with chromatic steps from C3', () => {
    const { pads, setOctave } = surface();
    expect(pads.map(p => p.textContent)).toEqual([
      'E♭4', 'E4', 'F4', 'F♯4', 'G4', 'A♭4', 'A4',
      'B♭3', 'B3', 'C4', 'C♯4', 'D4', 'E♭4', 'E4',
      'F3', 'F♯3', 'G3', 'A♭3', 'A3', 'B♭3', 'B3',
      'C3', 'C♯3', 'D3', 'E♭3', 'E3', 'F3', 'F♯3',
    ]);
    expect(pads[0]['aria-label']).toBe('E flat 4');
    setOctave(4);
    expect(pads[21].dataset.midi).toBe('60');
    expect(pads[6].textContent).toBe('A5');
  });

  it('keeps independent velocities and releases for two copies of F3 and two fingers on one pad', () => {
    const { pads, press, release, strike } = surface();
    strike(26, 7, 40);
    strike(14, 8, 100);
    strike(26, 9, 100);
    strike(26, 9, 50);
    emit(pads[26], 'pointermove', { pointerId: 7, clientY: 150 });
    emit(pads[26], 'click', { detail: 1 });
    const ids = press.mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.every(id => id.startsWith('fourths:'))).toBe(true);
    expect(press.mock.calls.map(([, midi, vel]) => [midi, vel])).toEqual([[53, 51], [53, 127], [53, 127]]);
    emit(pads[26], 'pointercancel', { pointerId: 7 });
    emit(pads[26], 'lostpointercapture', { pointerId: 7 });
    expect(pads[26]['aria-pressed']).toBe('true');
    emit(pads[26], 'pointerup', { pointerId: 9 });
    expect(pads[26]['aria-pressed']).toBe('false');
    expect(pads[14]['aria-pressed']).toBe('true');
    emit(pads[14], 'lostpointercapture', { pointerId: 8 });
    expect(release.mock.calls).toEqual([[ids[0]], [ids[2]], [ids[1]]]);
  });

  it('releases once before retuning or losing visibility and never reuses a gate ID', () => {
    const { pads, press, release, strike, setOctave, clear } = surface();
    strike(21, 1);
    setOctave(3);
    expect(release).not.toHaveBeenCalled();
    setOctave(4);
    expect(release).toHaveBeenCalledTimes(1);
    emit(pads[21], 'pointerup', { pointerId: 1 });
    strike(21, 1);
    expect(press.mock.calls.map(([, midi]) => midi)).toEqual([48, 60]);
    expect(press.mock.calls[1][0]).not.toBe(press.mock.calls[0][0]);
    emit(window, 'blur');
    strike(21, 1);
    document.hidden = true;
    emit(document, 'visibilitychange');
    expect(release).toHaveBeenCalledTimes(3);
    strike(21, 1);
    clear();
    clear();
    expect(release.mock.calls).toEqual(press.mock.calls.map(([id]) => [id]));
  });

  it('offers one tab stop, arrow navigation, keyboard gates and a bounded assistive click', () => {
    vi.useFakeTimers();
    const { pads, press, release } = surface();
    expect(pads[21].tabIndex).toBe(0);
    pads[21].focus();
    emit(pads[21], 'keydown', { key: ' ' });
    emit(pads[21], 'keydown', { key: ' ', repeat: true });
    emit(pads[21], 'keydown', { key: 'ArrowUp' });
    expect(press).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(pads[14].tabIndex).toBe(0);
    expect(pads.filter(pad => pad.tabIndex === 0)).toHaveLength(1);
    emit(pads[14], 'keydown', { key: 'Enter' });
    emit(pads[14], 'keyup', { key: 'Enter' });
    emit(pads[14], 'click', { detail: 0 });
    expect(release).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    expect(release).toHaveBeenCalledTimes(3);
  });
});
