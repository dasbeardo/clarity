/**
 * Window-size layouts. The page is one of three, set as
 * <html data-layout="…"> so style.css can arrange it:
 *
 * - wide   (900 and up): the three panes side by side.
 * - tabs   (600 to 899): the full app one pane at a time; text, panel and
 *          scope are tabs under the top bar, the keyboard pinned below.
 * - player (under 600): a phone, one mode at a time as in the iPhone app:
 *          play (what's sounding, the starters, the chord keys and the keys
 *          at touch size), shape (the panel's controls) and write (the text).
 *
 * <html data-pane="text|panel|scope"> is the pane the tabs show;
 * <html data-mode="play|shape|write"> the phone's mode.
 * <html data-keyboard="open"> while a phone's on-screen keyboard is up.
 *
 * index.html sets data-layout once in <head>, before anything is drawn: a
 * phone widens its viewport to fit whatever overflowed before the layout
 * was set, and would then report the wrong width. Keep its numbers in step
 * with these.
 */

export const TABS_BELOW = 900;
export const PLAYER_BELOW = 600;

/**
 * Whether the on-screen keyboard is up: the visible part of the page is
 * much shorter than the window (a toolbar or address bar is less than this).
 */
export const KEYBOARD_MIN = 120;
export function keyboardOpen(windowHeight, visibleHeight) {
  return windowHeight - visibleHeight > KEYBOARD_MIN;
}

export function layoutFor(width) {
  if (width < PLAYER_BELOW) return 'player';
  if (width < TABS_BELOW) return 'tabs';
  return 'wide';
}

const PANES = ['text', 'panel', 'scope'];
export const MODES = ['play', 'shape', 'write'];
const MODE_KEY = 'hotmix.phoneMode';

/**
 * @param {{
 *   starters?: { name: string, description?: string, run: () => void }[],
 *   onStop?: () => void,
 * }} opts
 */
export function initLayout({ starters = [], onStop } = {}) {
  const root = document.documentElement;
  const tabs = document.querySelector('.pane-tabs');
  const starterRow = document.getElementById('player-starters');
  const playerBar = document.querySelector('.player-bar');
  const octave = document.querySelector('.octave-shift');
  const octaveHome = octave?.parentElement;
  const modeBar = document.querySelector('.mode-bar');
  const more = document.getElementById('topbar-more');
  const hear = document.getElementById('hear-strip');

  // No zoom on a touch screen: this is an instrument. The viewport tag stops
  // it on Android and stops Safari zooming into the editor when it's tapped;
  // Safari ignores the tag for pinches, so its gesture events are cancelled.
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });

  function showMode(mode) {
    if (!MODES.includes(mode)) mode = 'play';
    root.dataset.mode = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* private mode */ }
    for (const button of modeBar?.querySelectorAll('button[data-mode]') ?? []) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    setLinksOpen(false);
    window.dispatchEvent(new Event('resize'));
  }

  function setLinksOpen(open) {
    if (open) root.dataset.links = 'open';
    else delete root.dataset.links;
    more?.setAttribute('aria-expanded', String(!!open));
  }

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
    if (starterRow) starterRow.hidden = next !== 'player';
    if (modeBar) modeBar.hidden = next !== 'player';
    if (more) more.hidden = next !== 'player';
    if (hear) hear.hidden = next !== 'player';
    if (next !== 'player') setLinksOpen(false);
    // On a phone the octave control sits at the end of the starters' row
    // rather than on a row of its own
    if (octave && playerBar && octaveHome) {
      const home = next === 'player' ? playerBar : octaveHome;
      if (octave.parentElement !== home) home.append(octave);
    }
    window.dispatchEvent(new Event('resize'));
  }

  tabs?.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-pane]');
    if (button) showPane(button.dataset.pane);
  });

  modeBar?.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.mode) showMode(button.dataset.mode);
    else if (button.classList.contains('mode-stop')) onStop?.();
  });
  more?.addEventListener('click', () => setLinksOpen(root.dataset.links !== 'open'));
  // a link chosen from the folded row closes it again
  document.querySelector('.topbar-links')?.addEventListener('click', () => setLinksOpen(false));

  if (starterRow) {
    starterRow.replaceChildren(...starters.map(({ name, description, run }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      if (description) button.title = description;
      button.addEventListener('click', () => {
        for (const b of starterRow.children) b.removeAttribute('aria-current');
        button.setAttribute('aria-current', 'true');
        run();
      });
      return button;
    }));
  }

  // The on-screen keyboard: on a phone the page is sized to what's visible
  // above it (--visible-height), so the keyboard shrinks the text instead of
  // pushing the page up over it; while it's up, writing is a screen of its
  // own (data-keyboard="open": the bars fold away and the text fills it)
  const viewport = window.visualViewport;
  function followKeyboard() {
    if (!viewport) return;
    const open = applied === 'player' && keyboardOpen(window.innerHeight, viewport.height);
    root.style.setProperty('--visible-height', `${Math.round(viewport.height)}px`);
    if (open) root.dataset.keyboard = 'open';
    else delete root.dataset.keyboard;
    // Safari scrolls the whole page to show the caret; the page is already
    // the visible height, so put it back (the editor scrolls itself)
    if (applied === 'player' && (window.scrollY || viewport.offsetTop)) window.scrollTo(0, 0);
  }
  viewport?.addEventListener('resize', followKeyboard);
  viewport?.addEventListener('scroll', followKeyboard);

  showPane(root.dataset.pane || 'text');
  let savedMode = null;
  try { savedMode = localStorage.getItem(MODE_KEY); } catch { /* private mode */ }
  showMode(savedMode || 'play');
  apply();
  followKeyboard();
  window.addEventListener('resize', apply);
  for (const px of [TABS_BELOW, PLAYER_BELOW]) {
    window.matchMedia?.(`(max-width: ${px - 0.02}px)`).addEventListener?.('change', apply);
  }
  return { showPane, showMode, apply };
}
