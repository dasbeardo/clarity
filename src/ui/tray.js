/**
 * Component palette: a sheet of small stickers in its own column left of
 * the text, one per kind of component (from the same list the command palette's
 * "New ..." entries use), lettered like the panel's section names and
 * grouped by what they do. Drag one onto the document and a line
 * shows where its block will land, always between blocks; drop it and the
 * block is written with a fresh name and its usual starting lines, and the
 * cursor goes to it. Dropped on master (its block in the document or its
 * card in the panel), a filter, compressor or effect is named on master's
 * line for it. Clicking a piece, or tapping it on a touch screen, adds it
 * at the end.
 */
import { componentKinds, componentLines } from '../editor/palette.js';
import {
  dropGaps, insertBlockAt, masterBlock, masterSlot, attachToMaster,
} from '../editor/component-drop.js';
import { colorValue } from './section-colors.js';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, ComponentRole } from '../dsl/schemas.js';

// Pieces sit in groups by what they do, read from the schemas: what makes
// sound, what moves other values, and what shapes the sound (split, as
// master's own lines split it, into filters and effects). Each group has
// its own ink.
function trayGroups() {
  const filters = new Set(TRIGGER_SCHEMAS.master?.attributes?.filter?.acceptsComponents || []);
  const groups = [
    { name: 'sound', ink: 'blue', kinds: [] },
    { name: 'motion', ink: 'green', kinds: [] },
    { name: 'filters', ink: 'orange', kinds: [] },
    { name: 'effects', ink: 'pink', kinds: [] },
  ];
  const [sound, motion, filter, effect] = groups;
  for (const kind of componentKinds()) {
    const role = COMPONENT_SCHEMAS[kind].role;
    if (role === ComponentRole.SOURCE) sound.kinds.push(kind);
    else if (role === ComponentRole.MODULATOR) motion.kinds.push(kind);
    else if (filters.has(kind)) filter.kinds.push(kind);
    else effect.kinds.push(kind);
  }
  return groups.filter(g => g.kinds.length);
}

const DRAG_START = 5; // px of movement before a press becomes a drag

/**
 * @param {HTMLElement} root - the tray element (filled here)
 * @param {() => import('@codemirror/view').EditorView} getView
 */
export function initTray(root, getView) {
  root.classList.add('component-tray');
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Components: drag one into the document, or click to add it at the end');
  root.replaceChildren(...trayGroups().map(({ name, ink, kinds }) => {
    const group = el('div', 'tray-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    group.style.setProperty('--piece-ink', colorValue(ink));
    const pieces = el('div', 'tray-pieces');
    group.append(el('span', 'tray-group-name', name), pieces);
    for (const kind of kinds) {
      const piece = document.createElement('button');
      piece.type = 'button';
      piece.className = 'tray-piece';
      piece.textContent = kind;
      piece.dataset.kind = kind;
      piece.title = `Drag a new ${kind} into the document, or click to add one at the end`;
      pieces.append(piece);
    }
    return group;
  }));

  let press = null; // { kind, piece, x, y, id, dragging }
  let marker = null, ghost = null;

  root.addEventListener('pointerdown', (e) => {
    const piece = e.target.closest('.tray-piece');
    if (!piece || e.button !== 0) return;
    // On a touch screen a piece is tapped, not dragged
    if (e.pointerType === 'touch') return;
    press = { kind: piece.dataset.kind, piece, x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false };
  });

  window.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START) return;
      press.dragging = true;
      document.body.classList.add('tray-dragging');
      ghost = el('div', 'tray-ghost', press.kind);
      ghost.style.setProperty('--piece-ink', getComputedStyle(press.piece).getPropertyValue('--piece-ink'));
      marker = el('div', 'tray-drop');
      document.body.append(ghost, marker);
    }
    e.preventDefault();
    press.cx = e.clientX; press.cy = e.clientY;
    ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    track();
    if (!press.scrolling) autoScroll();
  });

  function track() {
    press.target = target(press.cx, press.cy, press.kind);
    show(press.target);
  }

  // Held near the top or bottom of the document, it scrolls
  function autoScroll() {
    const view = getView();
    if (!press?.dragging || !view) { if (press) press.scrolling = false; return; }
    const box = view.scrollDOM.getBoundingClientRect();
    const edge = 36;
    const inside = press.cx >= box.left && press.cx <= box.right;
    const step = !inside ? 0
      : press.cy < box.top + edge && press.cy > box.top - edge ? -10
      : press.cy > visibleBottom(box) - edge && press.cy < visibleBottom(box) + edge ? 10 : 0;
    press.scrolling = step !== 0;
    if (!step) return;
    view.scrollDOM.scrollTop += step;
    track();
    requestAnimationFrame(autoScroll);
  }

  const finish = (e, cancelled) => {
    if (!press || (e && e.pointerId !== press.id)) return;
    const { dragging, target: t, kind } = press;
    press = null;
    ghost?.remove(); marker?.remove(); ghost = marker = null;
    document.body.classList.remove('tray-dragging');
    if (dragging && !cancelled && t) drop(kind, t);
    // (the click that follows the release mustn't also add one)
    if (dragging) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
  };
  window.addEventListener('pointerup', (e) => finish(e, false));
  window.addEventListener('pointercancel', (e) => finish(e, true));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && press?.dragging) finish(null, true); });

  // A click (mouse without dragging, a tap, Enter or Space) adds at the end
  let suppressClick = false;
  root.addEventListener('click', (e) => {
    const piece = e.target.closest('.tray-piece');
    if (!piece) return;
    if (suppressClick) { suppressClick = false; return; }
    drop(piece.dataset.kind, { at: Infinity });
  });

  /** Where a drop at (x, y) would go: { at } a gap line, { master } or null */
  function target(x, y, kind) {
    const view = getView();
    if (!view) return null;
    const slot = masterSlot(kind);
    const lines = view.state.doc.toString().split('\n');

    // Master's card in the panel
    const card = document.elementFromPoint(x, y)?.closest('#master-section');
    if (card && slot && masterBlock(lines)) {
      const r = card.getBoundingClientRect();
      return { master: true, rect: { left: r.left - 6, right: r.right + 6, top: r.top - 6, bottom: r.bottom + 6 }, slot };
    }

    const box = view.scrollDOM.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;

    // Master's block in the document
    const master = slot && masterBlock(lines);
    if (master) {
      const top = lineTop(view, master.header);
      const bottom = lineBottom(view, master.end);
      if (y >= top && y <= bottom) {
        return { master: true, rect: { left: box.left, right: box.right, top, bottom }, slot };
      }
    }

    // The nearest gap between blocks
    let best = null;
    for (const at of dropGaps(lines)) {
      const gy = gapY(view, lines, at);
      if (!best || Math.abs(gy - y) < Math.abs(best.y - y)) best = { at, y: gy };
    }
    const content = view.contentDOM.getBoundingClientRect();
    return best && { at: best.at, y: best.y, left: content.left, right: Math.min(content.right, box.right) };
  }

  function show(t) {
    marker.hidden = !t;
    if (!t) return;
    marker.classList.toggle('is-master', !!t.master);
    marker.style.setProperty('--piece-ink', ghost.style.getPropertyValue('--piece-ink'));
    if (t.master) {
      const r = t.rect;
      Object.assign(marker.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
      marker.dataset.label = `master's ${t.slot}`;
    } else {
      Object.assign(marker.style, { left: `${t.left}px`, top: `${t.y - 1}px`, width: `${t.right - t.left}px`, height: '' });
      marker.dataset.label = '';
    }
  }

  function drop(kind, t) {
    const view = getView();
    if (!view) return;
    const text = view.state.doc.toString();
    const block = componentLines(kind);
    const attached = t.master && attachToMaster(text, block, kind);
    if (attached) {
      view.dispatch({ changes: attached.changes, selection: { anchor: attached.caret }, scrollIntoView: true, userEvent: 'input.complete' });
    } else {
      const at = Number.isFinite(t.at) ? t.at : text.split('\n').length;
      const { from, insert, caret } = insertBlockAt(text, at, block);
      view.dispatch({ changes: { from, insert }, selection: { anchor: caret }, scrollIntoView: true, userEvent: 'input.complete' });
    }
    view.focus();
  }
}

// The editor runs under the keyboard strip: its visible bottom is the
// strip's top
function visibleBottom(box) {
  const strip = document.querySelector('.keyboard-strip');
  const top = strip?.getBoundingClientRect().top;
  return top && top < box.bottom ? top : Math.min(box.bottom, window.innerHeight);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Screen y of line edges (0-based line index), via the editor's layout
// (lineBlockAt knows every line, even those scrolled out of view)
function lineTop(view, i) {
  return view.documentTop + view.lineBlockAt(view.state.doc.line(i + 1).from).top;
}
function lineBottom(view, i) {
  return view.documentTop + view.lineBlockAt(view.state.doc.line(i + 1).from).bottom;
}

// The y of a gap: in the blank line above the block, or between lines
function gapY(view, lines, at) {
  if (at >= lines.length) {
    let last = lines.length - 1;
    while (last > 0 && !lines[last].trim()) last--;
    return lineBottom(view, last) + 6;
  }
  if (at > 0 && !lines[at - 1].trim()) {
    return (lineTop(view, at - 1) + lineBottom(view, at - 1)) / 2;
  }
  return lineTop(view, at);
}
