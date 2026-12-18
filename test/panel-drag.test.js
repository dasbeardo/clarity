import { describe, expect, it } from 'vitest';
import { UIGenerator } from '../src/ui/panel.js';

function setup() {
  const store = { value: 49 };
  const ui = new UIGenerator(store, {});
  const listeners = {};
  const events = { addEventListener(type, fn) { listeners[type] = fn; } };
  ui.trackSliderDrags(events, events);
  const sliders = [0, 1].map(() => {
    const element = { type: 'range', isConnected: true, value: 49 };
    ui._refreshers.push({ element, refresh: () => { element.value = store.value; } });
    return element;
  });
  function sendCC() {
    store.value = 76;
    ui.refreshValues();
  }
  return { sendCC, listeners, sliders };
}

describe('panel edits from MIDI', () => {
  it('a released thumb follows the next edit even if focus stays on it', () => {
    const { sendCC, listeners, sliders: [slider] } = setup();
    listeners.pointerdown({ target: slider, pointerId: 1 });
    listeners.pointerup({ pointerId: 1 });
    sendCC();
    expect(slider.value).toBe(76);
  });

  it('protects only the held slider and catches up immediately on release', () => {
    const { sendCC, listeners, sliders: [held, other] } = setup();
    listeners.pointerdown({ target: held, pointerId: 1 });
    listeners.pointerup({ pointerId: 2 });
    sendCC();
    expect([held.value, other.value]).toEqual([49, 76]);
    listeners.pointerup({ pointerId: 1 });
    expect(held.value).toBe(76);
  });

  it('cancels one touch independently and clears any others on window blur', () => {
    const { sendCC, listeners, sliders: [a, b] } = setup();
    listeners.pointerdown({ target: a, pointerId: 1 });
    listeners.pointerdown({ target: b, pointerId: 2 });
    sendCC();
    expect([a.value, b.value]).toEqual([49, 49]);
    listeners.pointercancel({ pointerId: 2 });
    expect([a.value, b.value]).toEqual([49, 76]);
    listeners.blur();
    expect(a.value).toBe(76);
  });
});
