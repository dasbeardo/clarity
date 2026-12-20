import { selectionSpan } from '../editor/selection-audition.js';
import { createSelectionPlayer } from '../engine/selection-player.js';
import './selection-audition.css';

// Keep the action beside the selected music only if there is genuine empty
// space. On a phone, a long line or a scrolled selection, use the toolbar.
function placement(view, span, button) {
  const { first, last } = span;
  if (matchMedia('(max-width: 760px), (max-height: 520px)').matches || last.number - first.number > 12) return null;
  const box = view.scrollDOM.getBoundingClientRect();
  const a = view.coordsAtPos(first.from), b = view.coordsAtPos(last.to, -1);
  if (!a || !b || a.top < box.top || b.bottom > box.bottom) return null;
  const top = (a.top + b.bottom - button.offsetHeight) / 2;
  if (top < box.top || top + button.offsetHeight > box.bottom) return null;
  let left = 0;
  const { doc } = view.state;
  for (let n = Math.max(1, first.number - 1); n <= Math.min(doc.lines, last.number + 1); n++) {
    const line = doc.line(n);
    const end = view.coordsAtPos(line.to, -1);
    const start = view.coordsAtPos(line.from);
    if (!start || !end) return null;
    if (n < first.number && end.bottom < top) continue;
    if (n > last.number && start.top > top + button.offsetHeight) continue;
    if (start.bottom < end.top) return null; // wrapped text
    left = Math.max(left, end.right + 32);
  }
  if (!left || left + button.offsetWidth + 12 > box.right) return null;
  return { top, left };
}

export function createSelectionAudition({ view, engine, prepareVoice, track, tempo, flush, refresh }) {
  const player = createSelectionPlayer(engine, prepareVoice);
  const button = document.createElement('button');
  button.id = 'loop-hear';
  button.type = 'button';
  button.hidden = true;
  button.setAttribute('aria-keyshortcuts', 'Meta+Shift+Enter Control+Shift+Enter');
  button.innerHTML = `<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true">
    <path fill="currentColor" d="M1 7h4l6-5v16l-6-5H1z"/>
    <path fill="none" stroke="currentColor" stroke-width="1.8" d="M13 6q4 4 0 8M16 3q6 7 0 14"/>
  </svg><span></span>`;
  const label = button.querySelector('span');
  document.getElementById('loop-name').before(button);
  const parts = document.getElementById('loop-parts');
  const section = document.getElementById('sequencer');
  const editor = view.dom.parentElement;
  const other = ['tape', 'loop-audition'].map(id => document.getElementById(id));
  let span, range, event, failed = false;

  function measure() {
    if (!span) return;
    view.requestMeasure({
      key: button,
      read: () => span && placement(view, span, button),
      write(pos) {
        button.classList.toggle('beside', !!pos);
        if (pos) {
          button.style.top = pos.top + 'px';
          button.style.left = pos.left + 'px';
        }
      },
    });
  }

  function paint() {
    if (!span) return;
    const count = span.steps + (span.steps === 1 ? ' step' : ' steps');
    label.textContent = (player.active ? 'stop ' : failed ? 'retry ' : 'hear ') + count;
    const hint = player.active ? 'Stop selection' : failed ? 'Sound unavailable. Retry' : 'Hear selection once';
    button.title = hint + ' (Cmd/Ctrl+Shift+Enter)';
    button.setAttribute('aria-pressed', player.active);
    measure();
  }

  function cancel() {
    player.stop();
    event = null;
    failed = false;
    paint();
  }

  function sync() {
    const current = other.every(node => node.hidden) && track();
    if (span && current === span.track && range === view.state.selection.main) return;
    const next = current && selectionSpan(view.state, current);
    if (!next && !span) return;
    range = view.state.selection.main;
    span = next;
    button.hidden = !span;
    parts.classList.toggle('selection-span', !!span);
    editor.classList.toggle('selection-span', !!span);
    if (span) {
      editor.style.setProperty('--hear-ink', section.style.getPropertyValue('--track-ink'));
      const percent = n => 100 * n / span.track.length + '%';
      parts.style.setProperty('--hear-in', percent(span.offset));
      parts.style.setProperty('--hear-out', percent(span.track.length - span.offset - span.steps));
    }
    cancel();
  }

  function toggle() {
    flush();
    sync();
    if (!span) return false;
    if (player.active) cancel();
    else {
      player.start(span, tempo()).then(ready => {
        if (ready === undefined) return; // cancelled during voice preparation
        failed = !ready;
        paint();
        refresh();
      });
      paint();
    }
    return true;
  }

  function tick() {
    const active = player.active;
    event = player.tick();
    if (active && !player.active) paint();
    return event;
  }

  // WebKit can omit click after a tap that preserves an editor selection.
  // Release inside the button is the audio gesture. Keep keyboard/AT clicks.
  button.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
  };
  button.onpointerup = e => {
    if (!button.hasPointerCapture(e.pointerId) || e.button !== 0) return;
    if (button.contains(document.elementFromPoint(e.clientX, e.clientY))) toggle();
  };
  button.onclick = e => { if (!e.detail) toggle(); };
  view.dom.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.shiftKey || !(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggle();
  }, true);
  document.addEventListener('focusin', e => {
    if (player.active && !view.dom.contains(e.target) && e.target !== button) cancel();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && player.active) cancel();
  }, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('scroll', e => {
    if (span && e.target.contains?.(view.contentDOM)) measure();
  }, true);
  new ResizeObserver(measure).observe(view.scrollDOM);
  const observer = new MutationObserver(sync);
  for (const node of other) observer.observe(node, { attributeFilter: ['hidden'] });
  return { sync, toggle, tick, cancel, get available() { return !!span; }, get event() { return event; } };
}
