import { keyVelocity } from './held-keys.js';
import './fourths.css';

const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const columns = 7;
const rows = 4;
const bottomLeft = (rows - 1) * columns;

export function padName(midi) {
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}

// One semitone across, a perfect fourth up. Two pads can play the same
// pitch, and two fingers on one pad still own separate note releases.
export function createFourths({ element, press, release }) {
  const held = new Map();
  let serial = 0;
  let octave;
  let cursor = bottomLeft;

  function down(owner, pad, velocity) {
    if (held.has(owner)) return;
    const id = 'fourths:' + ++serial;
    held.set(owner, { id, pad });
    pad.setAttribute('aria-pressed', 'true');
    press(id, Number(pad.dataset.midi), velocity);
  }

  function up(owner, pad) {
    const gate = held.get(owner);
    if (!gate || gate.pad !== pad) return;
    held.delete(owner);
    if (![...held.values()].some(other => other.pad === pad)) pad.setAttribute('aria-pressed', 'false');
    release(gate.id);
  }

  function clear() {
    for (const [owner, { pad }] of held) up(owner, pad);
  }

  function setOctave(next) {
    if (!Number.isInteger(next) || next < -1 || next > 7 || next === octave) return;
    clear();
    octave = next;
    pads.forEach((pad, i) => {
      const row = rows - 1 - Math.floor(i / columns);
      const midi = (octave + 1) * 12 + row * 5 + i % columns;
      const note = names[midi % 12];
      const register = Math.floor(midi / 12) - 1;
      pad.dataset.midi = String(midi);
      pad.classList.toggle('accidental', note.length > 1);
      pad.textContent = padName(midi);
      pad.setAttribute('aria-label', note.replace('♯', ' sharp').replace('♭', ' flat') + ' ' + register);
    });
  }

  function makePad(_, index) {
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.className = 'fourths-pad';
    pad.tabIndex = index === cursor ? 0 : -1;
    pad.setAttribute('aria-pressed', 'false');

    // Keep the onset velocity and pitch even if a finger drifts off its pad.
    pad.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (event.isTrusted) pad.setPointerCapture(event.pointerId);
      const { top, height } = pad.getBoundingClientRect();
      down(event.pointerId, pad, keyVelocity((event.clientY - top) / height));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      pad.addEventListener(type, event => up(event.pointerId, pad));
    }

    pad.addEventListener('focus', () => {
      pads[cursor].tabIndex = -1;
      cursor = index;
      pad.tabIndex = 0;
    });
    pad.addEventListener('keydown', event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      const col = index % columns;
      const next = {
        ArrowLeft: col ? index - 1 : index,
        ArrowRight: col < columns - 1 ? index + 1 : index,
        ArrowUp: index - columns,
        ArrowDown: index + columns,
      }[key];
      if (next === undefined && key !== ' ' && key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (next !== undefined) pads[next]?.focus();
      else if (!event.repeat) down(key, pad, 100);
    });
    pad.addEventListener('keyup', event => up(event.key, pad));
    pad.addEventListener('blur', () => {
      up('Enter', pad);
      up(' ', pad);
    });

    // Assistive technology may activate a button without a pointer or key.
    pad.addEventListener('click', event => {
      if (event.detail || event.pointerType) return;
      const owner = Symbol();
      down(owner, pad, 100);
      setTimeout(() => up(owner, pad), 220);
    });
    return pad;
  }

  const pads = Array.from({ length: rows * columns }, makePad);
  element.classList.add('fourths');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Fourths. Play lower on each pad for a stronger note.');
  element.replaceChildren(...pads);
  setOctave(3);
  window.addEventListener('blur', clear);
  window.addEventListener('pagehide', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
  return { setOctave, clear };
}
