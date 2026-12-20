/**
 * The top bar's status, beside the wordmark: the open instrument's name
 * ("untitled" when it has none) with a dot when it has unsaved changes.
 * When something happens ("link copied", "saved") a short message takes
 * its place for a couple of seconds. A held message ("recording 0:12")
 * stays until it is cleared, with an optional action beside it (stop).
 *
 * The pure part (statusView) decides what shows; the rest draws it.
 */

export const FLASH_MS = 2500;

/**
 * What the status shows, given its state. Pure, for tests.
 * state: { name, dirty, flash, held } → { text, dirty, kind }
 * kind is 'name' | 'flash' | 'held'.
 */
export function statusView({ name = null, dirty = false, flash = null, held = null } = {}) {
  if (flash) return { text: flash, dirty: false, kind: 'flash' };
  if (held) return { text: held.text, dirty: false, kind: 'held' };
  return { text: name || 'untitled', dirty: !!dirty, kind: 'name' };
}

/** m:ss for a recording's running time */
export function formatElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const state = { name: null, dirty: false, flash: null, held: null };
let flashTimer = null;
let drawn = false;

function render() {
  const el = typeof document !== 'undefined' && document.getElementById('topbar-status');
  if (!el) return;
  drawn = true;
  const view = statusView(state);
  el.dataset.kind = view.kind;
  el.replaceChildren();
  const text = document.createElement('span');
  text.className = 'topbar-status-text';
  text.textContent = view.text;
  el.append(text);
  if (view.dirty) {
    const dot = document.createElement('span');
    dot.className = 'topbar-status-dot';
    dot.title = 'Unsaved changes (Cmd/Ctrl-S saves)';
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', 'unsaved changes');
    el.append(dot);
  }
  if (view.kind === 'held' && state.held.action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = state.held.action.label;
    button.addEventListener('click', () => state.held?.action?.run());
    el.append(button);
  }
}

/** The open instrument's name (null = untitled) and whether it has unsaved changes */
export function setInstrumentStatus(name, dirty) {
  if (drawn && state.name === name && state.dirty === dirty) return;
  state.name = name;
  state.dirty = dirty;
  render();
}

/** A message in place of the name for a couple of seconds */
export function flashStatus(message, ms = FLASH_MS) {
  clearTimeout(flashTimer);
  state.flash = message;
  render();
  flashTimer = setTimeout(() => {
    state.flash = null;
    render();
  }, ms);
}

/** A message that stays until clearHeldStatus, e.g. "recording 0:12", with an optional { label, run } */
export function holdStatus(text, action = null) {
  // A message from before the take (e.g. "opened Wire") must not hide
  // its first seconds or Stop. Later actions can still flash over the clock.
  if (!state.held && state.flash) {
    clearTimeout(flashTimer);
    state.flash = null;
  }
  const sameAction = state.held && state.held.action?.label === action?.label;
  state.held = { text, action };
  // A ticking clock only changes the text: keep the button (and its focus)
  const el = typeof document !== 'undefined' && document.getElementById('topbar-status');
  const textEl = el?.querySelector('.topbar-status-text');
  if (state.flash) return; // shows when the message is done
  if (sameAction && el?.dataset.kind === 'held' && textEl) {
    textEl.textContent = text;
    return;
  }
  render();
}

export function clearHeldStatus() {
  state.held = null;
  render();
}
