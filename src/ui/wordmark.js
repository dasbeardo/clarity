/**
 * The HOT MIX logo wherever the page marks a spot with data-wordmark (the
 * looks other than ruled, which puts the logo in its own cell). The logo
 * is public/hotmix-line-level-flat.svg, the same file the ruled top bar
 * and the docs use.
 */
const LOGO_SRC = './hotmix-line-level-flat.svg';

export function mountWordmarks() {
  for (const el of document.querySelectorAll('[data-wordmark]')) {
    const img = document.createElement('img');
    img.src = LOGO_SRC;
    img.alt = 'HOT MIX';
    img.width = 518;
    img.height = 102;
    el.replaceChildren(img);
    el.classList.remove('overprint');
    el.removeAttribute('data-t');
  }
}
