import { keyToNote } from './key-layout.js';
import './compact.css';

// Three C-to-C octaves. The top page overlaps the third so the entire
// number row fits together and ends exactly on the last mapped D#6.
const starts = [48, 60, 72, 76];
const sharps = new Set([1, 3, 6, 8, 10]);
const pitches = Object.entries(keyToNote).sort((a, b) => a[1] - b[1]);

function piano(notes) {
  let column = 0;
  const keys = notes.map(([key, midi]) => {
    const sharp = sharps.has(midi % 12);
    if (!sharp) column++;
    return { key, column, shape: sharp ? 'sharp' : 'natural' };
  });
  // With no E6 to overlap, D#6 sits inside the last white key. Give
  // its neighbour a little extra space so the two remain distinct.
  if (keys.at(-1).shape === 'sharp') {
    keys.at(-1).shape = 'edge';
    keys.at(-3).shape = 'inset';
  }
  return keys;
}

export function pianoPages() {
  return starts.map(start => piano(pitches.filter(([, midi]) => midi >= start && midi <= start + 12)));
}

// Reuse the original nodes and their live markings. Changing the register
// never adds a note or moves an element away from a held pointer.
function wireCompactKeys() {
  const layout = document.querySelector('.keyboard-layout');
  const lower = document.getElementById('keys-lower');
  const higher = document.getElementById('keys-higher');
  if (!layout || !lower || !higher) return;
  const compact = matchMedia('(max-width: 760px)');
  const keys = new Map([...layout.children].map(el => [el.dataset.key, el]));
  const pages = pianoPages();
  const full = piano(pitches);
  let page = starts.indexOf(60);
  // The key under a finger can leave the page while held. Route its
  // release through the piano, which remains visible across page turns.
  layout.addEventListener('pointerdown', event => {
    if (compact.matches && event.pointerType === 'touch' && event.isTrusted) {
      layout.setPointerCapture(event.pointerId);
    }
  });
  function show() {
    const notes = compact.matches ? pages[page] : full;
    layout.closest('.keyboard-strip').toggleAttribute('data-paged', compact.matches);
    for (const el of keys.values()) delete el.dataset.piano;
    for (const { key, column, shape } of notes) {
      const el = keys.get(key);
      el.dataset.piano = shape;
      el.style.setProperty('--key-column', column);
    }
    layout.style.setProperty('--naturals', notes.at(-1).column);
    lower.disabled = page === 0;
    higher.disabled = page === pages.length - 1;
  }
  function pageButton(button, delta) {
    const move = () => {
      if (button.disabled) return;
      page += delta;
      show();
    };
    // A second finger in Safari may never produce a click. Use the
    // pointer press directly and leave focus with the held chord.
    button.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      move();
    };
    button.onclick = event => {
      if (event.detail === 0) move(); // keyboard / assistive activation
    };
  }
  pageButton(lower, -1);
  pageButton(higher, 1);
  compact.addEventListener('change', show);
  show();
}

globalThis.document?.addEventListener('DOMContentLoaded', wireCompactKeys);

// iOS can put the number pad's accessory bar over the selected tempo.
// Only lift by the overlap. Leave the browser in charge of pinch zoom.
export function numberFieldLift(bottom, viewport, layoutHeight) {
  if (viewport.scale !== 1) return 0;
  const edge = viewport.offsetTop + viewport.height;
  // Constrain the adjustment on short screens where the top panels
  // may already be at their minimum height.
  return Math.max(0, Math.min(layoutHeight - edge, Math.ceil(bottom + 20 - edge)));
}

function wireNumberFields() {
  const viewport = window.visualViewport;
  const section = document.getElementById('sequencer');
  if (!viewport || !section) return;
  const compact = matchMedia('(max-width: 760px)');
  let lift = 0;

  function fit() {
    const field = document.activeElement;
    const editing = compact.matches && field?.matches('#loop-bpm, #loop-volume');
    // Restore the unshifted bottom before measuring the next frame.
    const next = editing
      ? numberFieldLift(field.getBoundingClientRect().bottom + lift, viewport, window.innerHeight)
      : 0;
    if (next === lift) return;
    lift = next;
    section.style.marginBottom = lift ? lift + 'px' : '';
  }

  section.addEventListener('focusin', fit);
  section.addEventListener('focusout', () => requestAnimationFrame(fit));
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  compact.addEventListener('change', fit);
}

globalThis.document?.addEventListener('DOMContentLoaded', wireNumberFields);
