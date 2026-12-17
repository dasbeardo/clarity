/**
 * What every overlay dialog (help, the syntax cheatsheet) does about focus:
 * it takes focus when it opens, so typing no longer edits the document
 * behind it; Tab stays inside it; a click outside it closes it; and focus
 * goes back where it was when it closes.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The element Tab should move to from `current` inside a dialog, wrapping at the ends */
export function nextFocus(items, current, backwards) {
  if (!items.length) return null;
  const i = items.indexOf(current);
  if (i < 0) return backwards ? items[items.length - 1] : items[0];
  const n = items.length;
  return items[(i + (backwards ? n - 1 : 1)) % n];
}

/**
 * Give `dialog` (already in the page) focus. `onOutside` is called on a
 * click outside it (focus then stays where that click put it). Returns a
 * release function: call it when the dialog closes, to remove the
 * listeners and put focus back ({ restore: false } leaves focus alone).
 */
export function holdFocus(dialog, onOutside) {
  const previous = document.activeElement;
  dialog.setAttribute('aria-modal', 'true');
  if (!dialog.hasAttribute('tabindex')) dialog.tabIndex = -1;
  dialog.focus();

  const onKey = (e) => {
    if (e.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
    const next = nextFocus(items, document.activeElement, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  // Outside clicks are watched from the next turn, so the click that opened
  // the dialog doesn't close it. (Bubbling, so a link that toggles the
  // dialog closes it first and this never sees the click.)
  const onClick = (e) => {
    if (!dialog.contains(e.target)) onOutside();
  };
  dialog.addEventListener('keydown', onKey);
  const timer = setTimeout(() => document.addEventListener('click', onClick), 0);

  return function release({ restore = true } = {}) {
    clearTimeout(timer);
    dialog.removeEventListener('keydown', onKey);
    document.removeEventListener('click', onClick);
    if (restore && previous && previous.isConnected && typeof previous.focus === 'function') {
      previous.focus();
    }
  };
}
