import { PRESETS } from '../../presets.js';
import source from '../../../docs/guide.md?raw';
import { readGuide } from './book.js';
import { drawScore } from './diagram.js';
import { drawFourths } from './fourths.js';
import './reader.css';

const book = readGuide(source);
const number = index => String(index + 1).padStart(2, '0');
let lastChapter = 0;
let lastOffset = 0;

function element(tag, text = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function button(text, run) {
  const el = element('button', text);
  el.type = 'button';
  el.addEventListener('click', run);
  return el;
}

// Insert the handbook as text, including code and example scores.
function prose({ type, text }) {
  const node = element(type === 'exercise' ? 'aside' : type);
  if (type === 'exercise') node.append(element('strong', 'Try it'));
  for (const [index, chunk] of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).entries()) {
    if (index % 2 === 0) node.append(chunk);
    else if (chunk.startsWith('`')) node.append(element('code', chunk.slice(1, -1)));
    else node.append(element('strong', chunk.slice(2, -2)));
  }
  return node;
}

function example(text, openScore) {
  const box = element('section');
  box.className = 'guide-score';
  const pre = element('pre', text);
  const actions = element('div');
  const status = element('span');
  status.setAttribute('role', 'status');
  const copy = button('copy score', async () => {
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'copied';
    } catch {
      if (!box.isConnected) return;
      const range = document.createRange();
      range.selectNodeContents(pre);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Use Copy on the selected text.';
    }
  });
  actions.append(copy);
  if (openScore) actions.append(button('open in editor', () => openScore(text)));
  box.append(drawScore(text), pre, actions, status);
  return box;
}

// Keep the chapter in memory between visits so the player can return
// to the instructions after trying a score. No URL or storage changes.
export function mountGuide(root, { close, openScore, chapter } = {}) {
  root.classList.add('guide-reader');
  root.setAttribute('aria-label', book.title);
  const header = element('header');
  const contents = button('contents', () => {
    const open = root.toggleAttribute('data-index');
    contents.setAttribute('aria-expanded', String(open));
    if (open) links[lastChapter].focus();
    else article.focus();
  });
  contents.setAttribute('aria-expanded', 'false');
  contents.setAttribute('aria-controls', 'guide-index');
  header.append(element('strong', 'music guide'), contents);
  if (close) header.append(button('close', close));

  const nav = element('nav');
  nav.id = 'guide-index';
  nav.setAttribute('aria-label', 'Guide chapters');
  const links = book.chapters.map(({ title }, i) => {
    const link = button(title, () => show(i));
    link.prepend(element('span', number(i) + ' '));
    nav.append(link);
    return link;
  });
  const article = element('article');
  article.tabIndex = 0;
  article.setAttribute('aria-labelledby', 'guide-title');

  article.addEventListener('scroll', () => {
    if (article.isConnected && article.offsetHeight) lastOffset = article.scrollTop;
  });

  function show(index, resume = false) {
    root.removeAttribute('data-index');
    contents.setAttribute('aria-expanded', 'false');
    links[lastChapter].removeAttribute('aria-current');
    links[index].setAttribute('aria-current', 'page');
    lastChapter = index;
    const { title, blocks } = book.chapters[index];
    const heading = element('h2', title);
    heading.id = 'guide-title';
    heading.prepend(element('span', number(index) + ' '));
    article.replaceChildren(heading);
    for (const block of blocks) {
      article.append(block.type === 'score' ? example(block.text, openScore) : prose(block));
      if (title === 'Fourths' && block === blocks[0]) article.append(drawFourths());
      // The walkthrough follows the complete, playable starter.
      const preset = PRESETS.find(p => block.text.includes('**starters → ' + p.name + '**'));
      if (preset) {
        const box = element('section');
        box.className = 'guide-score';
        box.append(drawScore(preset.doc));
        if (openScore) box.append(button('open ' + preset.name, () => openScore(preset.doc)));
        article.append(box);
      }
    }
    const footer = element('footer');
    for (const i of [index - 1, index + 1]) {
      if (!book.chapters[i]) continue;
      const label = (i < index ? '← ' : '') + book.chapters[i].title + (i > index ? ' →' : '');
      // Replacing the footer removes the click target before the dialog’s
      // outside-click listener runs.
      footer.append(button(label, event => {
        event.stopPropagation();
        show(i);
      }));
    }
    article.append(footer);
    if (!resume) lastOffset = 0;
    article.scrollTop = lastOffset;
    article.focus({ preventScroll: true });
    if (nav.offsetHeight) links[index].scrollIntoView({ block: 'nearest' });
  }

  root.replaceChildren(header, nav, article);
  // An explicit lesson starts at the top. Music guide resumes the last page.
  const requested = book.chapters.findIndex(entry => entry.title === chapter);
  if (requested >= 0) show(requested);
  else show(lastChapter, true);
}
