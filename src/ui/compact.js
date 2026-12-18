import './compact.css';

// A single playable row on phones. The same keys and note handlers are
// used at every size. Moving the window never sends a note to the score.
function wireCompactKeys() {
  const layout = document.querySelector('.keyboard-layout');
  const lower = document.getElementById('keys-lower');
  const higher = document.getElementById('keys-higher');
  if (!layout || !lower || !higher) return;
  const compact = matchMedia('(max-width: 760px)');
  let first = [...layout.children].findIndex(key => key.dataset.key === 'd'); // C4
  const pageSize = 8;
  function show(start) {
    if (!compact.matches || !layout.clientWidth) return;
    const stride = layout.children[1].offsetLeft - layout.children[0].offsetLeft;
    if (!stride) return;
    const last = layout.children.length - pageSize;
    first = Math.max(0, Math.min(last, start));
    layout.scrollLeft = layout.children[first].offsetLeft - layout.children[0].offsetLeft;
    lower.disabled = first === 0;
    higher.disabled = first === last;
  }
  function pageButton(button, delta) {
    const move = () => {
      if (button.disabled) return;
      show(first + delta * pageSize);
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
  new ResizeObserver(() => show(first)).observe(layout);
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
