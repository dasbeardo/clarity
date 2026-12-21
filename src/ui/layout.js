/**
 * Window-size layouts. The page is one of three, set as
 * <html data-layout="…"> so style.css can arrange it:
 *
 * - wide   (900 and up): the three panes side by side.
 * - tabs   (600 to 899): the full app one pane at a time; text, panel and
 *          scope are tabs under the top bar, the keyboard pinned below.
 * - player (under 600): a phone. The text to read and tweak, the starters,
 *          the chord keys and one octave of keys at touch size.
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

/**
 * @param {{ starters?: { name: string, description?: string, run: () => void }[] }} opts
 */
export function initLayout({ starters = [] } = {}) {
  const root = document.documentElement;
  const tabs = document.querySelector('.pane-tabs');
  const starterRow = document.getElementById('player-starters');
  const playerBar = document.querySelector('.player-bar');
  const octave = document.querySelector('.octave-shift');
  const octaveHome = octave?.parentElement;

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

  showPane(root.dataset.pane || 'text');
  apply();
  window.addEventListener('resize', apply);
  for (const px of [TABS_BELOW, PLAYER_BELOW]) {
    window.matchMedia?.(`(max-width: ${px - 0.02}px)`).addEventListener?.('change', apply);
  }
  return { showPane, apply };
}
