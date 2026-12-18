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
    <p class="help-lede">Clarity is a synthesizer you write. The text on the left is the instrument:
    change a line and you hear it. The panel beside it shows a control for each number, and moving one rewrites the text.</p>

    <p><button class="help-link" type="button" data-action="guide"><strong>Music guide</strong> · loops, songs, sounds and playing live</button></p>

    <h3>make a sound</h3>
    <p>Click the keyboard strip along the bottom, then play your computer keys. The letter rows are notes,
    from C3 on <kbd>Z</kbd> upwards. In the starting document, hold a number key from <kbd>1</kbd> to <kbd>8</kbd>
    for a chord while you play a letter for its root. A MIDI keyboard works too. <kbd>Esc</kbd> takes you back to the text.</p>
    <p>Choose <em>+ loop</em> to write a phrase one key press at a time, then add tracks and arrange them into a song.
    Open the Dusk or First Light starters to hear one.</p>
    <p>Try the <em>Daybreak</em> starter for Kalimba and Aurora. Press play, then move <em>dawn</em>
    to change both sounds. Select <em>lantern mallet</em> or <em>mist glow</em> to find its line in the text.
    Choose <em>unlink</em> to keep that setting at its current value.</p>
    <p>Tap a dotted setting name, like <em>ripple</em>, to follow <em>dawn</em> or make a new control.
    Give each setting its own range. <em>Swap</em> reverses it. Tap <em>learn</em> by the variable,
    turn a MIDI knob, drag the scale or type a CC number, then tap <em>link</em>. Move the hollow tick to the solid handle
    to take over. Tap the CC tag and choose remove to drop the assignment.</p>
    <p>The keys play the selected track. Dots mark the notes in its phrase across octaves.
    <em>Try</em> plays freely. <em>Write</em> appends each note to the phrase.
    Open <em>arrange</em> (<em>steps</em> on a phone) to add tracks.</p>
    <p>Choose a <em>sound</em> to try it on the selected track and the keys. Hold the original to compare.
    A plus sign adds a new instrument when you choose <em>keep</em>. Other sounds share an existing definition.
    <em>Cancel</em>, switching tracks or editing the text brings back the original.
    With the piano focused, browse with the arrow keys, hold <kbd>Shift</kbd> to compare,
    press <kbd>Enter</kbd> to keep or <kbd>Esc</kbd> to cancel.</p>
    <p>Tap the name beside the song map to repeat a passage. Adjacent rows with the same
    name play together. Tap again to finish the pass and continue. For an unnamed section,
    use <em>repeat</em> to stay on that row.</p>
    <p>Speaker buttons mute individual tracks. Turn on <em>mute on beat</em> under
    <em>arrange</em> or <em>steps</em> to time changes to the next beat.
    Tap the same speaker again before the beat to cancel.</p>
    <p>Tap the circle to record the master output. Tap the square beside the timer to finish,
    then <em>save take</em> before leaving Clarity. Switching apps ends the recording.</p>
    <p>For an immediate stop, tap the crossed speaker or press <kbd>Esc</kbd> twice.
    This clears held notes, the pedal, loops and effect tails. Play again whenever you’re ready.</p>
    <p>Tap the visualizer to switch between Terrain and Trace.</p>

    <h3>commands</h3>
    <p>Type <kbd>/</kbd> on an empty line, or press <kbd>Cmd/Ctrl + P</kbd> anywhere, for every command:
    new sections, starters, saving, share links, recording. The top bar has the common ones.</p>

    <p class="help-more"><button class="help-link" data-action="syntax">Syntax reference and shortcuts</button>
    · <a href="${REPO_URL}#readme" target="_blank" rel="noopener">Run the original Clarity locally</a></p>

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
    <div class="cheat-header">clarity<button class="cheat-close" aria-label="Close help">✕</button></div>
    <div class="cheat-body help-body">${content()}</div>`;

  dialog.querySelector('.cheat-close').addEventListener('click', closeHelp);
  dialog.querySelector('[data-action="guide"]').addEventListener('click', openGuide);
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

export async function openGuide() {
  openDialog('Music guide');
  const reader = dialog;
  reader.textContent = 'Opening music guide…';
  try {
    const { mountGuide } = await import('./guide/reader.js');
    if (dialog !== reader) return;
    mountGuide(reader, {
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
