/**
 * About Clarity: what it is, how to make a sound, where the commands are.
 * Opened from the wordmark, the top bar's "help" and the palette ("Help").
 * The music guide teaches by ear. The cheatsheet lists syntax and shortcuts.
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
    <p class="help-lede">Clarity is a synthesizer you write. Change a number to hear the difference.
    Move a control and the text follows.</p>

    <h3>make a sound</h3>
    <p>Tap a piano key or play a MIDI keyboard. On a computer, click the keys and press <kbd>Z</kbd> for C3.
    Choose a track to play its sound. <strong>Try</strong> lets you play along. <strong>Write</strong> adds notes to the score.</p>
    <p>Tap the grid icon beside the keys for a larger piano or <strong>Fourths</strong>.
    In either view, tap the Clarity logo for help. The crossed speaker silences everything.</p>

    <nav class="help-lessons" aria-label="Music guide lessons">
      <button data-chapter="Fourths"><strong>Fourths</strong><span>Move a chord shape across the pads</span></button>
      <button data-chapter="Wire"><strong>Wire</strong><span>Shape the attack and the ringing strings</span></button>
      <button data-chapter="Hear selection"><strong>Hear selection</strong><span>Play a few written lines once</span></button>
      <button data-chapter="Parts"><strong>Parts</strong><span>Try, save and reuse a sound or riff</span></button>
    </nav>
    <p><button class="help-link" type="button" data-action="guide"><strong>Music guide</strong></button>
    · loops, songs, MIDI and live playing</p>

    <h3>commands</h3>
    <p>Type <kbd>/</kbd> on an empty line or press <kbd>Cmd/Ctrl + P</kbd> for starters, saving, sharing and recording.</p>
    <p class="help-more"><button class="help-link" data-action="syntax">Syntax reference and shortcuts</button>
    <a href="${REPO_URL}#readme" target="_blank" rel="noopener">Run the original Clarity locally</a></p>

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
    <div class="cheat-body help-body">${content()}</div>`;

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
