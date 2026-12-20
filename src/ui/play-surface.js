import { showStarters } from './layout.js';
import { createFourths, padName } from './fourths.js';
import { drawPrint, voicePrint } from './voice-panel.js';
import { trackInk } from './section-colors.js';
import { voiceValues } from '../engine/resolve.js';
import './play-surface.css';

// Track miniatures each represent one full repeat. Label the selected
// repeat, thinning the ticks as phrases get longer.
export function barMarks(track) {
  const bars = track?.length * track?.step;
  if (!Number.isFinite(bars) || bars <= 0) return [];
  const marks = [];
  let stride = .25;
  while (bars / stride > 24) stride *= 2;
  for (let position = 0; position < bars; position += stride) {
    const whole = position % Math.max(1, 4 * stride) === 0;
    marks.push({ at: position / bars, label: whole ? position + 1 : '' });
  }
  return marks;
}

// The surface borrows the score's transport, track picker, piano and
// write-back path. Only the playing layout and register are local.
export function createPlaySurface({ sequencer, flush, target, colors, store, valid, write, press, release,
  releasePiano, updateDisplay }) {
  const root = document.documentElement;
  const el = name => document.getElementById('play-' + name);
  const back = document.getElementById('back-to-score');
  const grid = document.getElementById('fourths-grid');
  const print = el('sound').querySelector('.voice-print');
  const pads = createFourths({ element: grid, press, release });
  const controls = ['damp', 'pair'];
  let active = false;
  let octave = 3;
  let layout = 'fourths';
  let current, lastValues, lastBars;
  const rails = new Map();

  function clear() {
    pads.clear();
    releasePiano();
  }

  function choose(next) {
    if (layout !== next) clear();
    layout = next;
    root.dataset.performing = next;
    for (const name of ['fourths', 'piano']) el(name).setAttribute('aria-pressed', name === layout);
    grid.hidden = el('register').hidden = layout !== 'fourths';
  }

  function register(delta) {
    octave = Math.max(-1, Math.min(7, octave + delta));
    pads.setOctave(octave);
    el('lower').disabled = octave === -1;
    el('higher').disabled = octave === 7;
  }

  function ruler() {
    const track = sequencer.currentTrack;
    const bars = track ? track.length * track.step : 0;
    if (bars === lastBars) return;
    lastBars = bars;
    el('bars').hidden = !bars;
    el('bars').replaceChildren(...barMarks(track).map(({ at, label }) => {
      const tick = document.createElement('span');
      tick.style.left = at * 100 + '%';
      tick.textContent = label;
      return tick;
    }));
  }

  function refresh() {
    if (!active) return;
    const name = target();
    if (current !== name) clear();
    current = name;
    const voice = name && store.getInstrumentVoice('instrument_' + name);
    const ink = trackInk({ instrument: name }, Math.max(0, sequencer.trackIndex), colors());
    el('surface').style.setProperty('--track-ink', ink);
    el('name').textContent = name || 'global';
    el('model').textContent = voice && name !== voice.model ? voice.model : '';
    el('sound').dataset.voiceModel = voice?.model ?? '';
    print.hidden = !voice;
    el('controls').hidden = voice?.model !== 'wire';
    ruler();
    if (!voice) return;
    const values = voiceValues(store, voice, voice.scopeKey);
    const key = [name, voice.model, ...Object.values(values)].join(',');
    if (key !== lastValues) {
      print.dataset.instrument = name;
      drawPrint(print, voicePrint(voice.model, values));
      lastValues = key;
    }
    if (voice.model !== 'wire') return;
    for (const prop of controls) {
      const slider = el(prop);
      const raw = voice.attributes[prop]?.value;
      // Literal settings (and defaults) can be moved in place. A linked
      // value must never turn into a number just by brushing the rail.
      const linked = raw?.type === 'variable_ref' || raw?.type === 'expression';
      slider.disabled = linked || !valid();
      slider.title = linked ? 'Linked in the score' : 'Change ' + prop + ' in the score';
      slider.value = values[prop];
      slider.style.setProperty('--amount', values[prop] + '%');
      slider.previousElementSibling.value = values[prop];
      slider.parentElement.classList.toggle('linked', linked);
    }
  }

  function open({ focus = true, mode = layout } = {}) {
    if (active) return choose(mode);
    flush();
    clear();
    showStarters(false);
    sequencer.setPerforming(true);
    active = true;
    el('surface').hidden = el('readout').hidden = back.hidden = false;
    el('expand').setAttribute('aria-expanded', 'true');
    choose(mode);
    refresh();
    updateDisplay();
    if (focus) back.focus({ preventScroll: true });
  }

  function close() {
    if (!active) return;
    const keyboardFocus = document.activeElement?.matches(':focus-visible');
    clear();
    rails.clear();
    active = false;
    delete root.dataset.performing;
    el('surface').hidden = el('readout').hidden = back.hidden = el('bars').hidden = true;
    lastBars = null;
    el('expand').setAttribute('aria-expanded', 'false');
    sequencer.setPerforming(false);
    if (keyboardFocus) {
      el('expand').focus({ preventScroll: true });
    }
  }

  for (const prop of controls) {
    // A second finger may change tracks during a drag. That gesture
    // belongs to the instrument it started on, never its replacement.
    el(prop).onpointerdown = e => rails.set(prop, { id: e.pointerId, name: current });
    el(prop).oninput = event => {
      const slider = event.currentTarget;
      const voice = store.getInstrumentVoice('instrument_' + current);
      if (!active || !valid() || voice?.model !== 'wire' || slider.disabled) return;
      if (rails.has(prop) && rails.get(prop).name !== current) return refresh();
      if (!write('voice', voice.name, prop, slider.valueAsNumber)) refresh();
    };
  }
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, event => {
      for (const [prop, rail] of rails) if (rail.id === event.pointerId) rails.delete(prop);
    }, true);
  }
  window.addEventListener('blur', () => rails.clear());
  el('expand').onclick = () => open();
  back.onclick = close;
  el('fourths').onclick = () => choose('fourths');
  el('piano').onclick = () => choose('piano');
  for (const [id, delta] of [['lower', -1], ['higher', 1]]) {
    // A second finger in Safari may not generate a click.
    el(id).onpointerdown = event => {
      if (event.button !== 0 || el(id).disabled) return;
      event.preventDefault();
      register(delta);
    };
    el(id).onclick = event => { if (!event.detail) register(delta); };
  }
  document.getElementById('loop-parts').addEventListener('click', event => {
    if (active && event.target.closest('.track-select')) {
      refresh();
      updateDisplay();
    }
  });
  document.getElementById('loop-name').addEventListener('click', event => {
    if (!active) return;
    event.stopImmediatePropagation();
    close();
  }, true);
  document.addEventListener('keydown', event => {
    if (active && event.key === 'Escape' && !event.repeat && !event.defaultPrevented &&
      !event.target.closest?.('#command-modal, dialog, [role=dialog]')) {
      event.preventDefault();
      close();
    }
  }, true);

  return {
    open, close, clear, refresh,
    get active() { return active; },
    showNotes(held) {
      if (!active) return;
      ruler();
      const notes = [...new Set([...held.values()].map(note => note.midiNote))];
      const line = notes.sort((a, b) => a - b).map(pitch => padName(pitch).toLowerCase()).join('  ');
      if (line !== el('notes').textContent) el('notes').textContent = line;
    },
  };
}
