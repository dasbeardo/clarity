/**
 * Favicon: a bold "c" in the theme's ink with the spot ink overprinted
 * slightly off-register, like the wordmark. Redrawn whenever the theme
 * changes, so the tab matches the page.
 */
import { onThemeApplied } from './themes.js';
import { token } from './theme.js';

/** The icon as SVG text. spot may be empty (non-riso themes). */
export function faviconSvg({ paper, ink, spot, blend = 'multiply' }) {
  // A thick ring open to the right: the "c"
  const c = 'M23.1 9.2A9.6 9.6 0 1 0 23.1 22.8';
  const stroke = 'fill="none" stroke-width="6.4" stroke-linecap="butt"';
  const overprint = spot
    ? `<path d="${c}" ${stroke} stroke="${spot}" transform="translate(1.7 2)" style="mix-blend-mode:${blend}"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">`
    + `<rect width="32" height="32" fill="${paper}"/>`
    + `<path d="${c}" ${stroke} stroke="${ink}"/>`
    + overprint
    + `</svg>`;
}

function currentColors() {
  return {
    paper: token('--paper') || token('--bg-deep', '#1d1f21'),
    ink: token('--ink') || token('--accent', '#5fd3bc'),
    spot: token('--spot'),
    blend: token('--spot-blend') || 'multiply',
  };
}

function render() {
  let link = document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml,${encodeURIComponent(faviconSvg(currentColors()))}`;
}

export function initFavicon() {
  render();
  onThemeApplied(render);
}
