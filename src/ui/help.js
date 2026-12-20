/**
 * About Clarity: what it is, how to make a sound, where the commands are.
 * Opened from the wordmark, the top bar's "help" and the palette ("Help").
 * The music guide teaches by ear. The cheatsheet lists syntax and shortcuts.
 */
import { toggleCheatsheet, closeCheatsheet } from './cheatsheet.js';
import { holdFocus } from './dialog.js';
import { PRESETS } from '../presets.js';
import { encodeShare } from '../share.js';

const escapeHTML = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const REPO_URL = 'https://github.com/npyati/clarity';

// Shared with the Claude panel's hosted-site explainer
export const LOCAL_SETUP_HTML = `
  <ol class="help-steps">
    <li>Install <a href="https://claude.com/claude-code" target="_blank" rel="noopener">Claude Code</a> and sign in once by running <code>claude</code> in a terminal.</li>
    <li>Get Clarity and start it:
      <pre>git clone ${REPO_URL}
cd clarity
npm ci
npm run dev</pre>
    </li>
    <li>Open the address it prints (usually <code>localhost:5173</code>). The Claude button is live there.</li>
  </ol>`;

const lessons = new Map([
  ['Fourths', 'Move a chord shape across the pads'],
  ['Parts', 'Try, save and reuse a sound or riff'],
  ['Hear selection', 'Play a few written lines once'],
  ['Wire', 'Shape the attack and the ringing strings'],
]);

// Prefer what is on screen over the kind of instrument in the score.
// The full set of chapters stays available in the Music guide.
export function currentLesson(page) {
  if (page.documentElement.dataset.performing === 'fourths') return 'Fourths';
  if (page.querySelector('#tape:not([hidden])')) return 'Parts';
  if (page.querySelector('#loop-hear:not([hidden])')) return 'Hear selection';
  if (page.documentElement.hasAttribute('data-wire')) return 'Wire';
}

export function content(lesson) {
  return `
    <p class="help-lede">Clarity is a synthesizer you write. Change a number to hear the difference.
    Move a control and the text follows.</p>

    <h3>make a sound</h3>
    <p>Tap the piano or click the keys and press <kbd>Z</kbd> for C3. Use <kbd>-</kbd> and <kbd>=</kbd> to change octaves.
    Choose a track to play its sound. <strong>Try</strong> lets you play along. <strong>Write</strong> adds notes to the score.</p>
    <p>Tap the grid icon beside the keys for a larger piano or <strong>Fourths</strong>.
    In either view, tap the Clarity logo for help. The crossed speaker silences everything.</p>

    <nav class="help-more" aria-label="Learning Clarity">
      <a href="./docs/" target="_blank" rel="noopener">Clarity docs</a>
      <button class="help-link" data-action="syntax">Syntax and shortcuts</button>
      <button class="help-link" data-action="guide">Music guide</button>
    </nav>
    ${lessons.has(lesson) ? `<nav class="help-lessons" aria-label="Music guide lesson">
      <button data-chapter="${lesson}"><strong>${lesson}</strong><span>${lessons.get(lesson)}</span></button>
    </nav>` : ''}

    <h3>commands</h3>
    <p>Type <kbd>/</kbd> on an empty line or press <kbd>Cmd/Ctrl + P</kbd> to save, share, record or connect MIDI.
    A dot beside the name marks unsaved changes. Drop a <code>.clarity</code> file on the page to open it.</p>
    <p>To try a sound or riff, choose <strong>parts…</strong> in a track’s sound menu or search for <strong>Browse Parts</strong>.</p>
    <p>Drag a component from the panel into the text or click it to add it at the end.
    Drop a filter or effect on <strong>master</strong> to attach it.</p>
    <details class="help-starters">
      <summary tabindex="0">Starters to play or share</summary>
      <nav aria-label="Starter links">${PRESETS.map((preset, i) =>
        `<a href="#${new URLSearchParams({ starter: preset.name.toLowerCase() })}" data-starter="${i}" title="${escapeHTML(preset.description)}">${escapeHTML(preset.name)}${preset.experimental ? ' (experimental)' : ''}</a>`
      ).join('')}</nav>
    </details>
    <details>
      <summary tabindex="0">Chord keys and MIDI</summary>
      <p>In the starting instrument, hold <kbd>2</kbd> for minor and play a letter for the root.
      Hold <kbd>2</kbd> and <kbd>3</kbd> together for minor7. The chord lasts until you lift the root.</p>
      <p>Choose <strong>Connect MIDI</strong> for velocity, aftertouch and pitch bend.
      Use <strong>Controller</strong> to draw the device and map a knob, pad or key.
      Use <strong>Learn</strong> beside a variable to assign one knob directly.
      A <code>key c1</code> section can turn a low MIDI key into a chord key.</p>
    </details>

    <p><a href="${REPO_URL}#readme" target="_blank" rel="noopener">Run the original Clarity locally</a></p>

    <p class="help-foot">Built in 2026 by Nick Pyati · <a href="${REPO_URL}" target="_blank" rel="noopener">source</a>.
    The sequencer, the First Light starters and the Terrain and Trace displays are by Corey Bricker.
    Kalimba and Aurora in this fork use <a href="./h1-LICENSE.txt" target="_blank" rel="noopener">h1 by Jake Handy</a>.
    Set in <a href="https://github.com/Omnibus-Type/Archivo" target="_blank" rel="noopener">Archivo</a> by Omnibus-Type,
    <a href="https://github.com/hafontia/Fredoka-One" target="_blank" rel="noopener">Fredoka</a> by the Fredoka Project Authors,
    and <a href="https://www.jetbrains.com/lp/mono/" target="_blank" rel="noopener">JetBrains Mono</a> by JetBrains, all under the SIL Open Font License.</p>`;
}

let openExample;
export function setGuideExampleHandler(handler) {
  openExample = handler;
}

let dialog = null;
let release = null;

function onKey(e) {
  if (e.key === 'Escape') closeHelp();
}

export function closeHelp({ restore = true } = {}) {
  if (!dialog) return;
  dialog.remove();
  dialog = null;
  document.removeEventListener('keydown', onKey);
  release?.({ restore });
  release = null;
}

export function toggleHelp() {
  if (dialog) {
    closeHelp();
    return;
  }

  openDialog('About Clarity');
  dialog.innerHTML = `
    <div class="cheat-header"><strong>clarity</strong><button class="cheat-close" aria-label="Close help">close</button></div>
    <div class="cheat-body help-body">${content(currentLesson(document))}</div>`;

  // The short links work immediately. Build portable copies of the actual
  // scores only if the player asks for the list, never during playback setup.
  const starters = dialog.querySelector('.help-starters');
  starters.addEventListener('toggle', () => {
    for (const link of starters.querySelectorAll('[data-starter]')) {
      const preset = PRESETS[Number(link.dataset.starter)];
      encodeShare(preset.doc).then(encoded => { link.hash = 'doc=' + encoded; }).catch(() => {});
    }
  }, { once: true });
  starters.addEventListener('click', e => {
    if (!e.target.closest('a') || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    closeHelp({ restore: false });
  });

  dialog.querySelector('.cheat-close').addEventListener('click', closeHelp);
  dialog.querySelector('[data-action="guide"]').addEventListener('click', () => openGuide());
  for (const link of dialog.querySelectorAll('[data-chapter]')) {
    link.addEventListener('click', () => openGuide(link.dataset.chapter));
  }
  dialog.querySelector('[data-action="syntax"]').addEventListener('click', () => {
    closeHelp();
    toggleCheatsheet();
  });
}

// Keep one focus trap for all three readers. Loading the guide only on
// demand keeps the score examples out of the initial instrument bundle.
function openDialog(label) {
  closeCheatsheet();
  closeHelp();
  dialog = document.createElement('div');
  dialog.id = 'help';
  dialog.className = 'overlay-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-label', label);
  document.body.appendChild(dialog);
  document.addEventListener('keydown', onKey);
  release = holdFocus(dialog, () => closeHelp({ restore: false }));
}

export async function openGuide(chapter) {
  openDialog('Music guide');
  const reader = dialog;
  reader.textContent = 'Opening music guide…';
  try {
    const { mountGuide } = await import('./guide/reader.js');
    if (dialog !== reader) return;
    mountGuide(reader, {
      chapter,
      close: closeHelp,
      openScore(text) {
        closeHelp();
        openExample(text);
      },
    });
  } catch {
    if (dialog !== reader) return;
    reader.textContent = 'Could not open the music guide. Try again in a moment.';
    reader.classList.remove('guide-reader');
    const back = document.createElement('button');
    back.textContent = 'back to help';
    back.onclick = () => { closeHelp(); toggleHelp(); };
    reader.append(back);
  }
}
