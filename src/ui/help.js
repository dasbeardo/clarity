/**
 * About HOT MIX: what it is, how to make a sound, where the commands are.
 * Opened from the wordmark, the top bar's "help" and the palette ("Help").
 * Everything else is a link away: the syntax and shortcuts live in the
 * schema-generated cheatsheet, the rest in the README.
 */
import { toggleCheatsheet, closeCheatsheet } from './cheatsheet.js';
import { holdFocus } from './dialog.js';
import { PRESETS } from '../presets.js';
import { encodeShare } from '../share.js';

const escapeHTML = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const REPO_URL = 'https://github.com/npyati/hotmix';

// Shared with the Claude panel's hosted-site explainer
export const LOCAL_SETUP_HTML = `
  <ol class="help-steps">
    <li>Install <a href="https://claude.com/claude-code" target="_blank" rel="noopener">Claude Code</a> and sign in once by running <code>claude</code> in a terminal.</li>
    <li>Get HOT MIX and start it:
      <pre>git clone ${REPO_URL}
cd hotmix
npm ci
npm run dev</pre>
    </li>
    <li>Open the address it prints (usually <code>localhost:5173</code>). The Claude button is live there.</li>
  </ol>`;

export function content() {
  return `
    <p class="help-lede">HOT MIX is a synthesizer you write. The text on the left is the instrument:
    change a line and you hear it. The panel beside it shows a control for each number, and moving one rewrites the text.</p>

    ${PRESETS.some(p => p.initial) ? `<h3>six voices on Labs</h3>
    <p>On a phone, swipe the names above the keys and tap a sound. Hull opens two octaves lower for bass.
    Use <em>Shape</em> to adjust the sound and <em>Write</em> to edit its text.
    For a backing track, choose <em>First Light · Crossing</em> or <em>Night Ferry</em> and press play.
    Your Labs drafts stay in this browser. <a href="../six-voices/" target="_blank" rel="noopener">Hear the listening study</a>.</p>` : ''}

    <h3>make a sound</h3>
    <p>Click the keyboard strip along the bottom, then play your computer keys. The letter rows are notes,
    from C3 on <kbd>Z</kbd> upwards. In the starting document, hold a number key from <kbd>1</kbd> to <kbd>8</kbd>
    for a chord while you play a letter for its root; hold two for one chord (<kbd>2</kbd>, minor, with <kbd>3</kbd>, dominant7, plays minor7).
    <kbd>-</kbd> and <kbd>=</kbd> move the keys down or up an octave. A MIDI keyboard works too, with velocity, aftertouch and its pitch wheel:
    choose <em>Connect MIDI</em> in the commands; a <code>key c1</code> section makes its low keys chord keys. The <em>Controller</em> command draws it, and a click on a knob, pad or key chooses what it drives. <kbd>Esc</kbd> takes you back to the text.</p>
    <p>Choose <em>+ loop</em> to write a phrase one key press at a time, then add tracks and arrange them into a song.
    Tap the visualizer to switch between Terrain and Trace.</p>
    <p class="help-starters">Starters to hear, each a link you can copy and send:
    ${PRESETS.map((preset, i) => `<a href="#" data-starter="${i}" title="${escapeHTML(preset.description)}">${escapeHTML(preset.name)}</a>`).join(', ')}.</p>

    <h3>commands</h3>
    <p>Type <kbd>/</kbd> on an empty line, or press <kbd>Cmd/Ctrl + P</kbd> anywhere, for every command:
    new sections, starters, saving (to the browser or a <code>.mix</code> file), share links, recording.
    The top bar has the common ones, and beside the wordmark it shows the instrument's name, with a dot when it has unsaved changes.
    Drop a <code>.mix</code> file on the page to open it, or a sound file to add it as a <code>sample</code> (kept in this browser). The column left of the text offers what can be written where the cursor is:
    outside a section, each kind of component; in a section, the settings it hasn't written, the components it could name
    and, on a number, what could move it; after a setting's name, the variables or choices that fit.
    Click one to write it at the cursor, or drag it into place (a component onto master attaches it).</p>

    <p class="help-more"><a href="./docs/" target="_blank" rel="noopener">The docs: a guide, every attribute, every command</a>
    · <button class="help-link" data-action="syntax">Syntax reference and shortcuts</button>
    · <a href="${REPO_URL}#readme" target="_blank" rel="noopener">How it works, and running it on your computer</a></p>

    <p class="help-foot">Built in 2026 by Nick Pyati · <a href="${REPO_URL}" target="_blank" rel="noopener">source</a>.
    The sequencer, the First Light starters and the Terrain and Trace displays are by Corey (dasbeardo).
    Set in <a href="https://rsms.me/inter/" target="_blank" rel="noopener">Inter</a> by Rasmus Andersson,
    <a href="https://github.com/Omnibus-Type/Archivo" target="_blank" rel="noopener">Archivo</a> by Omnibus-Type,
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
  dialog.setAttribute('aria-label', 'About HOT MIX');
  dialog.innerHTML = `
    <div class="cheat-header">HOT MIX<button class="cheat-close" aria-label="Close help">✕</button></div>
    <div class="cheat-body help-body">${content()}</div>`;

  dialog.querySelector('.cheat-close').addEventListener('click', closeHelp);
  dialog.querySelector('[data-action="syntax"]').addEventListener('click', () => {
    closeHelp();
    toggleCheatsheet();
  });

  // Each starter is a share link: its address opens it here or anywhere
  const base = `${location.origin}${location.pathname}`;
  for (const link of dialog.querySelectorAll('[data-starter]')) {
    const preset = PRESETS[Number(link.dataset.starter)];
    const payload = encodeShare(preset.doc);
    payload.then((encoded) => { link.href = `${base}#doc=${encoded}`; }).catch(() => {});
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      const encoded = await payload;
      closeHelp({ restore: false });
      location.hash = `doc=${encoded}`;
    });
  }

  document.body.appendChild(dialog);
  document.addEventListener('keydown', onKey);
  release = holdFocus(dialog, () => closeHelp({ restore: false }));
}
