/**
 * Every docs page runs this: the theme the app uses, the top line, the
 * list of pages (a column on wide screens, a menu on phones), and the
 * examples. Each `<pre class="clarity">` becomes an example with a play
 * button (HOT MIX's own engine, in the page) and an "open in HOT MIX"
 * link made by the app's share-link encoder.
 *
 * A page that holds `<div data-generate="reference">` or
 * `data-generate="commands"` gets that part written from the same source
 * the app uses (the schemas, the palette), so it can't drift.
 */
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import { initTheme } from '../src/ui/themes.js';
import { mountWordmarks } from '../src/ui/wordmark.js';
import { encodeShare } from '../src/share.js';
import { PAGES, REPO_URL } from './pages.js';

const GROUPS = { start: 'start', guide: 'the language', playing: 'playing', reference: 'reference' };

function here() {
  // The host may serve /docs/filters.html as /docs/filters
  const file = location.pathname.split('/').pop() || 'index.html';
  return file.includes('.') ? file : `${file}.html`;
}

function escapeHTML(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildChrome() {
  const current = here();
  const header = document.createElement('header');
  header.className = 'docs-top';
  header.innerHTML = `
    <a class="docs-mark" href="./" aria-label="HOT MIX docs, start"><img src="../hotmix-line-level-flat.svg" alt="HOT MIX" width="518" height="102"></a>
    <span class="docs-title">docs</span>
    <button class="docs-menu" aria-expanded="false" aria-controls="docs-nav">pages</button>
    <a class="docs-app" href="../">open HOT MIX</a>`;

  const nav = document.createElement('nav');
  nav.id = 'docs-nav';
  nav.className = 'docs-nav';
  nav.setAttribute('aria-label', 'Docs pages');
  let html = '';
  let group = null;
  for (const page of PAGES) {
    if (page.group !== group) {
      if (group) html += '</ul>';
      group = page.group;
      html += `<h2>${GROUPS[group] || group}</h2><ul>`;
    }
    const on = page.file === current;
    html += `<li><a href="./${page.file}"${on ? ' aria-current="page"' : ''}>${page.title}</a></li>`;
  }
  html += `</ul><p class="docs-nav-foot"><a href="${REPO_URL}">source on GitHub</a></p>`;
  nav.innerHTML = html;

  const main = document.querySelector('main');
  document.body.insertBefore(header, document.body.firstChild);
  main.parentNode.insertBefore(nav, main);

  const menu = header.querySelector('.docs-menu');
  menu.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    menu.setAttribute('aria-expanded', String(open));
  });

  // Previous and next page, at the foot
  const index = PAGES.findIndex((p) => p.file === current);
  if (index >= 0) {
    const prev = PAGES[index - 1];
    const next = PAGES[index + 1];
    const foot = document.createElement('nav');
    foot.className = 'docs-pager';
    foot.setAttribute('aria-label', 'Previous and next page');
    foot.innerHTML = `${prev ? `<a rel="prev" href="./${prev.file}">← ${prev.title}</a>` : '<span></span>'}
      ${next ? `<a rel="next" href="./${next.file}">${next.title} →</a>` : ''}`;
    main.appendChild(foot);
  }
}

/** Colour a HOT MIX block the way the editor reads it: section words, comments */
export function highlight(text) {
  return text.split('\n').map((line) => {
    const hash = line.search(/(^|\s)#/);
    const code = hash >= 0 ? line.slice(0, hash) : line;
    const comment = hash >= 0 ? line.slice(hash) : '';
    let out = escapeHTML(code);
    if (/^\S/.test(code)) out = out.replace(/^(\S+)/, '<b class="tok-section">$1</b>');
    else out = out.replace(/^(\s+)(\S+)/, '$1<span class="tok-attr">$2</span>');
    return out + (comment ? `<span class="tok-comment">${escapeHTML(comment)}</span>` : '');
  }).join('\n');
}

let playModule = null;

function wireExamples() {
  for (const pre of document.querySelectorAll('pre.clarity')) {
    const text = pre.textContent.replace(/^\n/, '').replace(/\s+$/, '') + '\n';
    pre.innerHTML = highlight(text.replace(/\n$/, ''));

    const figure = document.createElement('figure');
    figure.className = 'example';
    pre.replaceWith(figure);
    figure.appendChild(pre);

    const bar = document.createElement('div');
    bar.className = 'example-bar';
    figure.appendChild(bar);

    if (/^loop\s/m.test(text)) {
      bar.appendChild(loopButton(text));
    } else if (!('noplay' in pre.dataset)) {
      // data-noplay: an example a single note can't show (two keys held at once)
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'example-play';
      play.textContent = 'hold to play';
      // data-hold="key_1" plays as if that key were held (a chord key)
      const hold = pre.dataset.hold || null;
      play.title = hold ? `Hold to hear middle C with ${hold.replace('_', ' ')} held` : 'Hold to hear this example on middle C';
      wirePlay(play, text, pre.dataset.note ? Number(pre.dataset.note) : 60, hold);
      bar.appendChild(play);
    }

    const open = document.createElement('a');
    open.className = 'example-open';
    open.textContent = 'open in HOT MIX →';
    open.href = '../';
    bar.appendChild(open);
    encodeShare(text).then((payload) => { open.href = `../#doc=${payload}`; });
  }
}

// An example with a loop: press to play the loop (or song), press again to stop
function loopButton(text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'example-play';
  const isSong = /^song\s*$/m.test(text);
  const label = isSong ? 'play song' : 'play loop';
  button.textContent = label;
  button.setAttribute('aria-pressed', 'false');
  let stop = null;
  const ended = () => {
    stop = null;
    button.classList.remove('is-playing');
    button.textContent = label;
    button.setAttribute('aria-pressed', 'false');
  };
  button.addEventListener('click', async () => {
    if (stop) { stop(); ended(); return; }
    button.classList.add('is-playing');
    button.textContent = 'stop';
    button.setAttribute('aria-pressed', 'true');
    playModule ??= await import('./play.js');
    stop = playModule.startLoop(text, ended);
  });
  return button;
}

function wirePlay(button, text, note, hold) {
  let stop = null;
  const begin = async () => {
    if (stop) return;
    button.classList.add('is-playing');
    stop = () => {}; // claimed while the engine loads
    playModule ??= await import('./play.js');
    if (!button.classList.contains('is-playing')) { stop = null; return; }
    stop = playModule.start(text, note, hold);
  };
  const end = () => {
    button.classList.remove('is-playing');
    stop?.();
    stop = null;
  };
  button.addEventListener('pointerdown', (e) => { e.preventDefault(); button.setPointerCapture?.(e.pointerId); begin(); });
  button.addEventListener('pointerup', end);
  button.addEventListener('pointercancel', end);
  button.addEventListener('lostpointercapture', end);
  // From the keyboard: held while the key is down
  button.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); begin(); }
  });
  button.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') end(); });
  button.addEventListener('blur', end);
}

async function generate() {
  for (const el of document.querySelectorAll('[data-generate]')) {
    if (el.dataset.generate === 'reference') {
      const { referenceHTML } = await import('./reference.js');
      el.innerHTML = referenceHTML();
    } else if (el.dataset.generate === 'commands') {
      const { commandsHTML } = await import('./commands.js');
      el.innerHTML = commandsHTML();
    } else if (el.dataset.generate === 'chords') {
      const { chordsHTML } = await import('./reference.js');
      el.innerHTML = chordsHTML();
    } else if (el.dataset.generate === 'controllers') {
      const { controllersHTML } = await import('./commands.js');
      el.innerHTML = controllersHTML();
    } else if (el.dataset.generate === 'keys') {
      const { keyboardHTML } = await import('./commands.js');
      el.innerHTML = keyboardHTML();
    }
  }
  // Generated parts can hold examples too, and the address may name an anchor in them
  wireExamples();
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

initTheme();
buildChrome();
mountWordmarks();
generate();
