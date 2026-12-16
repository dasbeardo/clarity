/**
 * The drawn wordmark (src/ui/wordmark.svg, built from design/wordmark.svg
 * by scripts/build-wordmark.mjs). Faces and outline are
 * classed wm-face and wm-outline, so style.css prints them in paper and
 * ink; the shadows keep their drawn colours.
 */
import wordmarkSvg from './wordmark.svg?raw';

export function mountWordmarks() {
  let n = 0;
  for (const el of document.querySelectorAll('[data-wordmark]')) {
    // Each copy needs its own ids (shapes, mask, filter)
    const k = n++;
    el.innerHTML = wordmarkSvg.replace(/(id="|href="#|url\(#)wm-/g, `$1wm${k}-`);
    el.classList.remove('overprint');
    el.removeAttribute('data-t');
    el.setAttribute('aria-label', 'clarity');
  }
}
