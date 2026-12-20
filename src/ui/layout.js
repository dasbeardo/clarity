/**
 * Window-size layouts. The page is one of three, set as
 * <html data-layout="…"> so style.css can arrange it:
 *
 * - wide   (900 and up): the three panes side by side.
 * - tabs   (600 to 899): the full app one pane at a time; text, panel and
 *          scope are tabs under the top bar, the keyboard pinned below.
 * - player (under 600): a phone. The score, panel and scope scroll together
 *          above the chord keys and one octave of touch keys. The starters fold away.
 *
 * <html data-pane="text|panel|scope"> is the pane the tabs show.
 *
 * index.html sets data-layout once in <head>, before anything is drawn: a
 * phone widens its viewport to fit whatever overflowed before the layout
 * was set, and would then report the wrong width. Keep its numbers in step
 * with these.
 */

export const TABS_BELOW = 900;
export const PLAYER_BELOW = 600;

export function layoutFor(width) {
  if (width < PLAYER_BELOW) return 'player';
  if (width < TABS_BELOW) return 'tabs';
  return 'wide';
}

const PANES = ['text', 'panel', 'scope'];

// On phones keep the keyboard and chord keys still. The existing top
// bar opens the starter list above the score without summoning a keyboard.
export function showStarters(open) {
  const row = document.getElementById('player-starters');
  const toggle = document.querySelector('[data-action="starters"]');
  if (!row || !toggle) return;
  const root = document.documentElement;
  const player = root.dataset.layout === 'player';
  row.hidden = !player || !open || root.hasAttribute('data-performing') || root.dataset.topbar === 'off';
  if (player) {
    toggle.setAttribute('aria-controls', row.id);
    toggle.setAttribute('aria-expanded', String(!row.hidden));
  } else {
    toggle.removeAttribute('aria-controls');
    toggle.removeAttribute('aria-expanded');
  }
}

// Mark a starter only when the document actually changes. The same
// transition covers the phone strip, the command palette and direct URLs.
export function markStarter(name = null) {
  showStarters(false);
  const row = document.getElementById('player-starters');
  if (!row) return;
  for (const button of row.children) {
    if (button.textContent === name) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

/**
 * @param {{ starters?: { name: string, description?: string, run: () => boolean }[] }} opts
 */
export function initLayout({ starters = [] } = {}) {
  const root = document.documentElement;
  const tabs = document.querySelector('.pane-tabs');
  const starterRow = document.getElementById('player-starters');
  const toggle = document.querySelector('[data-action="starters"]');

  function showPane(pane) {
    if (!PANES.includes(pane)) pane = 'text';
    root.dataset.pane = pane;
    for (const button of tabs?.querySelectorAll('button[data-pane]') ?? []) {
      button.setAttribute('aria-pressed', String(button.dataset.pane === pane));
    }
    // Canvases size themselves to their boxes, which were hidden
    window.dispatchEvent(new Event('resize'));
  }

  let applied = null;
  function apply() {
    const next = layoutFor(window.innerWidth);
    if (applied === next) return;
    applied = next;
    root.dataset.layout = next;
    if (tabs) tabs.hidden = next !== 'tabs';
    showStarters(false);
    window.dispatchEvent(new Event('resize'));
  }

  tabs?.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-pane]');
    if (button) showPane(button.dataset.pane);
  });

  // A hidden pane cannot take focus. Reveal it before a jump dispatches
  // a selection or the keyboard shortcut hands focus to a field.
  function reveal(pane) {
    if (applied === 'tabs' && pane !== root.dataset.pane) showPane(pane);
    if (applied === 'player' && pane === 'text') {
      const stack = document.querySelector('.container');
      if (stack) stack.scrollTop = 0;
    }
  }
  document.addEventListener('click', e => {
    if (root.hasAttribute('data-performing')) return;
    const jump = e.target.closest?.(
      '.var-link, .voice-destinations button, .tray-piece, .ctl-picker [data-action="edit"], ' +
      '[data-action="loop"], #loop-name, #loop-edit, #loop-arrange, #loop-song-name, #loop-song-map'
    );
    if (jump && !document.body.classList.contains('tray-dragging')) reveal('text');
  }, true);
  window.addEventListener('keydown', e => {
    if (applied !== 'tabs' || root.hasAttribute('data-performing')) return;
    const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
    if ((e.key.toLowerCase() === 'f' && e.shiftKey && (e.metaKey || e.ctrlKey)) ||
        (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) reveal('panel');
    if (e.key === 'Escape' && e.target.id === 'virtual-keyboard') reveal('text');
  }, true);

  if (starterRow && toggle) {
    document.addEventListener('click', e => {
      if (!starterRow.hidden && !starterRow.contains(e.target) && !toggle.contains(e.target)) showStarters(false);
    }, true);
    document.addEventListener('keydown', e => {
      if (starterRow.hidden || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      showStarters(false);
      toggle.focus({ preventScroll: true });
    }, true);
    starterRow.replaceChildren(...starters.map(({ name, description, run }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      if (description) button.title = description;
      button.addEventListener('click', () => {
        reveal('text');
        run();
      });
      return button;
    }));
  }

  showPane(root.dataset.pane || 'text');
  apply();
  window.addEventListener('resize', apply);
  for (const px of [TABS_BELOW, PLAYER_BELOW]) {
    window.matchMedia?.(`(max-width: ${px - 0.02}px)`).addEventListener?.('change', apply);
  }
  return { showPane, apply };
}
