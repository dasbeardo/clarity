/**
 * Component palette: a column left of the text that offers what can be
 * written where the cursor is (src/editor/palette-context.js works it
 * out from the text):
 *
 * - Outside every block: the sections (play, master, keys, instrument,
 *   loop, song...) and a variable, then each kind of component, grouped
 *   by what it does.
 *   Click one and its block is written at the cursor (on a blank line
 *   between blocks, or after the block the cursor is in); drag one and a
 *   rule shows where it will land, always between blocks. Dropped on
 *   master (its block or its card in the panel), a filter, compressor or
 *   effect is also named on master's line for it.
 * - In a block: the settings it hasn't written, the document's components
 *   it could name (filter tone, effect room) and, on a number, the
 *   sources that could move it. Click adds the line after the cursor's
 *   line; drag puts it where it's dropped in the block.
 * - After a setting's name: what can go there (variables, choices,
 *   components). Click puts it in as the value; drag it onto any line
 *   that takes it.
 *
 * The cursor's place is kept when focus moves here; after a change, focus
 * goes back to the text. Tapping on a touch screen clicks.
 */
import { componentKinds, blockFor, findSection, sectionInsertion } from '../editor/palette.js';
import {
  dropGaps, insertBlockAt, masterBlock, masterSlot, attachToMaster,
} from '../editor/component-drop.js';
import { paletteContext, actChange, dropPlace, acceptsOn } from '../editor/palette-context.js';
import { colorValue } from './section-colors.js';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, ComponentRole } from '../dsl/schemas.js';

// Outside a block, kinds sit in groups by what they do, read from the
// schemas: what makes sound, what moves other values, and what shapes
// the sound (split, as master's own lines split it, into filters and
// effects). Each group has its own ink (in the riso themes).
const SCORE_TITLES = {
  loop: 'A repeating pattern of notes, in tracks that each play an instrument',
  song: 'The order the loop\'s tracks play in, once through',
};

function kindGroups() {
  const filters = new Set(TRIGGER_SCHEMAS.master?.attributes?.filter?.acceptsComponents || []);
  const groups = [
    { name: 'sound', ink: 'blue', items: [] },
    { name: 'motion', ink: 'green', items: [] },
    { name: 'filters', ink: 'orange', items: [] },
    { name: 'effects', ink: 'pink', items: [] },
  ];
  const [sound, motion, filter, effect] = groups;
  for (const kind of componentKinds()) {
    const role = COMPONENT_SCHEMAS[kind].role;
    const item = { label: kind, act: { type: 'kind', kind }, title: `Drag a new ${kind} into the document, or click to add one at the cursor` };
    if (role === ComponentRole.SOURCE) sound.items.push(item);
    else if (role === ComponentRole.MODULATOR) motion.items.push(item);
    else if (filters.has(kind)) filter.items.push(item);
    else effect.items.push(item);
  }
  // Sections (how the keys play, master, the bass...) and variables
  const sections = { name: 'sections', ink: 'yellow', items: [] };
  for (const kind of [...Object.keys(TRIGGER_SCHEMAS), 'loop', 'song']) {
    sections.items.push({ label: kind, act: { type: 'kind', kind }, title: TRIGGER_SCHEMAS[kind]?.description || SCORE_TITLES[kind] });
  }
  sections.items.push({ label: 'variable', act: { type: 'kind', kind: 'variable' }, title: 'A named number to use in settings: drag it into the document, or click to add one at the cursor' });
  groups.unshift(sections);
  return groups.filter(g => g.items.length);
}

const GROUP_INK = { settings: 'blue', link: 'orange', variables: 'yellow', choices: 'pink', components: 'orange', sources: 'green', instruments: 'orange', notes: 'pink', add: 'blue', tracks: 'orange', rows: 'green' };
const inkOf = (name) => GROUP_INK[name] || (name.startsWith('move ') ? 'green' : 'blue');

function titleOf(item, ctx) {
  const where = ctx.owner?.name || ctx.owner?.type || 'here';
  switch (item.act.type) {
    case 'line': return `Add "${item.act.content.trim()}" to ${where}: click to put it after the cursor's line, or drag it into place`;
    case 'replace': return `Make it ${item.label}: click, or drag it onto a line that takes it`;
    case 'modulate': return `Move it with ${item.act.source}: click, or drag it onto a number`;
    default: return item.label;
  }
}

const DRAG_START = 5; // px of movement before a press becomes a drag

/**
 * @param {HTMLElement} root - the palette element (filled here)
 * @param {() => import('@codemirror/view').EditorView} getView
 * @returns {{ refresh(): void }} call when the text or the cursor changes
 */
export function initTray(root, getView) {
  root.classList.add('component-tray');
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'What can be written at the cursor: click to add it there, or drag it into the document');

  let ctx = { kind: 'top' };
  let groups = [];
  let shown = null; // what is drawn, to skip redrawing the same

  function render() {
    groups = ctx.kind === 'top'
      ? kindGroups()
      : ctx.groups.map(g => ({ ...g, ink: inkOf(g.name), items: g.items.map(i => ({ ...i, title: titleOf(i, ctx) })) }));
    const key = JSON.stringify([ctx.heading || '', groups.map(g => [g.name, g.items.map(i => i.label)])]);
    if (key === shown) return;
    shown = key;
    const parts = [];
    if (ctx.heading) parts.push(el('div', 'tray-heading', ctx.heading));
    groups.forEach(({ name, ink, items }, g) => {
      const group = el('div', 'tray-group');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', name);
      group.style.setProperty('--piece-ink', colorValue(ink));
      const pieces = el('div', 'tray-pieces');
      group.append(el('span', 'tray-group-name', name), pieces);
      items.forEach((item, i) => {
        const piece = document.createElement('button');
        piece.type = 'button';
        piece.className = 'tray-piece';
        piece.textContent = item.label;
        piece.dataset.group = String(g);
        piece.dataset.item = String(i);
        if (item.act.type === 'kind') piece.dataset.kind = item.act.kind;
        piece.title = item.title || item.label;
        pieces.append(piece);
      });
      parts.push(group);
    });
    root.replaceChildren(...parts);
  }

  // Follow the cursor: the editor's selection stays put while focus is
  // here, so reading it again always gives the cursor's last place
  let timer = null;
  function update() {
    const view = getView();
    if (!view || press?.dragging) return;
    ctx = paletteContext(view.state.doc.toString(), view.state.selection.main.head);
    render();
  }
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(update, 60);
  }
  render();

  const itemOf = (piece) => groups[Number(piece.dataset.group)]?.items[Number(piece.dataset.item)] || null;

  let press = null; // { item, piece, ctx, x, y, id, dragging }
  let marker = null, ghost = null;

  root.addEventListener('pointerdown', (e) => {
    const piece = e.target.closest('.tray-piece');
    if (!piece || e.button !== 0) return;
    // On a touch screen a piece is tapped, not dragged
    if (e.pointerType === 'touch') return;
    const item = itemOf(piece);
    if (!item) return;
    press = { item, piece, ctx, x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false };
  });

  window.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START) return;
      press.dragging = true;
      document.body.classList.add('tray-dragging');
      ghost = el('div', 'tray-ghost', press.item.label);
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
    press.target = target(press.cx, press.cy, press);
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
    const { dragging, target: t, item } = press;
    press = null;
    ghost?.remove(); marker?.remove(); ghost = marker = null;
    document.body.classList.remove('tray-dragging');
    if (dragging && !cancelled && t) drop(item, t);
    // (the click that follows the release mustn't also add one)
    if (dragging) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
    refresh();
  };
  window.addEventListener('pointerup', (e) => finish(e, false));
  window.addEventListener('pointercancel', (e) => finish(e, true));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && press?.dragging) finish(null, true); });

  // A click (mouse without dragging, a tap, Enter or Space) writes it at
  // the cursor
  let suppressClick = false;
  root.addEventListener('click', (e) => {
    const piece = e.target.closest('.tray-piece');
    if (!piece) return;
    if (suppressClick) { suppressClick = false; return; }
    const item = itemOf(piece);
    const view = getView();
    if (!item || !view) return;
    const text = view.state.doc.toString();
    if (item.act.type === 'kind') {
      const block = blockFor(item.act.kind, text);
      if (block && !goToSingle(view, block)) {
        const { from, insert, caret } = sectionInsertion(text, view.state.selection.main.head, block.lines);
        apply(view, { changes: { from, insert }, caret });
      }
    } else {
      apply(view, actChange(text, item.act));
    }
  });

  // A section there can only be one of: go to it rather than add a copy
  function goToSingle(view, block) {
    if (!block.single) return false;
    const at = findSection(view.state.doc.toString().split('\n'), block.lines[0]);
    if (at < 0) return false;
    view.dispatch({ selection: { anchor: view.state.doc.line(at + 1).to }, scrollIntoView: true });
    view.focus();
    return true;
  }

  function apply(view, change) {
    if (!change) return;
    view.dispatch({ changes: change.changes, selection: { anchor: change.caret }, scrollIntoView: true, userEvent: 'input.complete' });
    view.focus();
  }

  /** Where a drop at (x, y) would go, for this press; or null */
  function target(x, y, { item, ctx: at }) {
    const view = getView();
    if (!view) return null;
    if (item.act.type === 'kind') return kindTarget(view, x, y, item.act.kind);
    const box = view.scrollDOM.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > visibleBottom(box)) return null;
    const text = view.state.doc.toString();
    const lines = text.split('\n');
    const block = view.lineBlockAtHeight(y - view.documentTop);
    const i = view.state.doc.lineAt(block.from).number - 1;
    const content = view.contentDOM.getBoundingClientRect();
    const left = content.left, right = Math.min(content.right, box.right);
    if (item.act.type === 'line') {
      // Between the lines nearest the pointer, inside the block it was offered for
      const mid = view.documentTop + (block.top + block.bottom) / 2;
      const place = dropPlace(lines, at.owner, y < mid ? i - 1 : i);
      return place && { place, y: lineBottom(view, place.after), left, right };
    }
    if (!acceptsOn(text, item.act, i)) return null;
    return { line: i, rect: { left, right, top: lineTop(view, i), bottom: lineBottom(view, i) } };
  }

  /** A kind: { at } a gap line, { master }, or null */
  function kindTarget(view, x, y, kind) {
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
    marker.classList.toggle('is-master', !!t.rect);
    marker.style.setProperty('--piece-ink', ghost.style.getPropertyValue('--piece-ink'));
    if (t.rect) {
      const r = t.rect;
      Object.assign(marker.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
      marker.dataset.label = t.master ? `master's ${t.slot}` : '';
    } else {
      Object.assign(marker.style, { left: `${t.left}px`, top: `${t.y - 1}px`, width: `${t.right - t.left}px`, height: '' });
      marker.dataset.label = '';
    }
  }

  function drop(item, t) {
    const view = getView();
    if (!view) return;
    const text = view.state.doc.toString();
    if (item.act.type !== 'kind') {
      apply(view, actChange(text, item.act, t.place ? { place: t.place } : { line: t.line }));
      return;
    }
    const found = blockFor(item.act.kind, text);
    if (!found || goToSingle(view, found)) return;
    const block = found.lines;
    const attached = t.master && attachToMaster(text, block, item.act.kind);
    if (attached) {
      apply(view, { changes: attached.changes, caret: attached.caret });
    } else {
      const at = Number.isFinite(t.at) ? t.at : text.split('\n').length;
      const { from, insert, caret } = insertBlockAt(text, at, block);
      apply(view, { changes: { from, insert }, caret });
    }
  }

  return { refresh };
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
