/**
 * About Clarity: what it is, how to make a sound, where the commands are.
 * Opened from the wordmark, the top bar's "help" and the palette ("Help").
 * Everything else is a link away: the syntax and shortcuts live in the
 * schema-generated cheatsheet, the rest in the README.
 */
import { toggleCheatsheet, closeCheatsheet } from './cheatsheet.js';
import { holdFocus } from './dialog.js';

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

export function content() {
  return `
    <p class="help-lede">Clarity is a synthesizer you write. The text on the left is the instrument:
    change a line and you hear it. The panel beside it shows a control for each number, and moving one rewrites the text.</p>

    <h3>make a sound</h3>
    <p>Click the keyboard strip along the bottom, then play your computer keys. The letter rows are notes,
    from C3 on <kbd>Z</kbd> upwards. In the starting document, hold a number key from <kbd>1</kbd> to <kbd>8</kbd>
    for a chord while you play a letter for its root. A MIDI keyboard works too. <kbd>Esc</kbd> takes you back to the text.</p>
    <p>Choose <em>+ loop</em> to write a phrase one key press at a time, then add tracks and arrange them into a song.
    Open the Dusk or First Light starters to hear one.</p>
    <p>Try the <em>Daybreak</em> starter for Kalimba and Aurora. Press play, then move <em>dawn</em>
    to change both sounds together. Select a track to play its instrument. Dots on the keyboard mark the notes in its phrase across octaves. Choose <em>unlink</em>
    beside a control to give it a value of its own.
    Kalimba and Aurora use <a href="./h1-LICENSE.txt" target="_blank" rel="noopener">h1 by Jake Handy</a>.</p>
    <p>Tap the visualizer to switch between Terrain and Trace.</p>

    <h3>commands</h3>
    <p>Type <kbd>/</kbd> on an empty line, or press <kbd>Cmd/Ctrl + P</kbd> anywhere, for every command:
    new sections, starters, saving, share links, recording. The top bar has the common ones.</p>

    <p class="help-more"><button class="help-link" data-action="syntax">Syntax reference and shortcuts</button>
    · <a href="${REPO_URL}#readme" target="_blank" rel="noopener">How it works, and running it on your computer</a></p>

    <p class="help-foot">Built in 2026 by Nick Pyati · <a href="${REPO_URL}" target="_blank" rel="noopener">source</a>.
    The sequencer, the First Light starters and the Terrain and Trace displays are by Corey (dasbeardo).
    Set in <a href="https://github.com/Omnibus-Type/Archivo" target="_blank" rel="noopener">Archivo</a> by Omnibus-Type,
    <a href="https://github.com/hafontia/Fredoka-One" target="_blank" rel="noopener">Fredoka</a> by the Fredoka Project Authors,
    and <a href="https://www.jetbrains.com/lp/mono/" target="_blank" rel="noopener">JetBrains Mono</a> by JetBrains, all under the SIL Open Font License.</p>`;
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

  // One dialog at a time: help and the cheatsheet never stack
  // (focus goes back to where it was first, so it returns there after)
  closeCheatsheet();

  dialog = document.createElement('div');
  dialog.id = 'help';
  dialog.className = 'overlay-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-label', 'About Clarity');
  dialog.innerHTML = `
    <div class="cheat-header">clarity<button class="cheat-close" aria-label="Close help">✕</button></div>
    <div class="cheat-body help-body">${content()}</div>`;

  dialog.querySelector('.cheat-close').addEventListener('click', closeHelp);
  dialog.querySelector('[data-action="syntax"]').addEventListener('click', () => {
    closeHelp();
    toggleCheatsheet();
  });

  document.body.appendChild(dialog);
  document.addEventListener('keydown', onKey);
  release = holdFocus(dialog, () => closeHelp({ restore: false }));
}
