/**
 * Help / readme — what Clarity is and how to drive it. Opened from the
 * command palette ("Help") or by clicking the clarity.instrument header.
 * Syntax details live in the schema-generated cheatsheet; this links to it
 * rather than duplicating it.
 */
import { toggleCheatsheet } from './cheatsheet.js';

const REPO_URL = 'https://github.com/npyati/clarity';

// Shared with the Claude panel's hosted-site explainer
export const LOCAL_SETUP_HTML = `
  <ol class="help-steps">
    <li>Install <a href="https://claude.com/claude-code" target="_blank" rel="noopener">Claude Code</a> and sign in once by running <code>claude</code> in a terminal.</li>
    <li>Get Clarity and start it:
      <pre>git clone ${REPO_URL}
cd clarity
npm install
npm run dev</pre>
    </li>
    <li>Open the address it prints (usually <code>localhost:5173</code>). The Claude button is live there.</li>
  </ol>`;

const SHORTCUTS = [
  ['/', 'command palette, on an empty line'],
  ['⌘P', 'command palette, anywhere'],
  ['⌘↑ ⌘↓', 'nudge the number under the cursor (add ⇧ for ×10)'],
  ['⌘K', 'focus the playing keyboard'],
  ['Space', 'play or stop the loop or song with the keyboard focused'],
  ['⌘S', 'save instrument'],
  ['⌘= ⌘−', 'text size'],
  ['⌘] ⌘[', 'line spacing'],
  ['⌘/', 'comment out a line'],
  ['⇧⌥F', 'format document: tidy indents and spacing'],
  ['⌘J', 'Claude panel (when running locally)'],
  ['Esc', 'close this'],
];

function content() {
  return `
    <p class="help-lede">Clarity is a synthesizer you write. The document on the left <em>is</em> the instrument:
    every line becomes sound, and the panel in the middle is generated from the text.</p>

    <h3>how it works</h3>
    <p>Declare components (<code>oscillator</code>, <code>lfo</code>, <code>filter</code>, <code>envelope</code>, effects…)
    and indent their attributes under them. Edits are heard immediately. The middle panel shows sliders for whatever
    your cursor is on; moving a slider rewrites the number in the text, so the document stays the single source of truth.</p>
    <p>Wire things together by name: <code>modulation vibrato</code> under an attribute modulates it,
    <code>variable</code>s can be shared and given ranges, and attributes accept math like <code>vibrato_rate * 2</code>.</p>
    <p><button class="help-link" data-action="syntax">Open the syntax reference →</button></p>

    <h3>playing</h3>
    <p>Click the keyboard at the bottom (or press ⌘K), then play your computer keyboard in four rows,
    chromatic from C3, from <kbd>Z</kbd> up to <kbd>0</kbd>. Keys can carry their own settings with a <code>key</code> scope.
    A key with a <code>chord</code> is a chord key: hold it and play roots with the other hand (the starter document puts chords on <kbd>1</kbd>–<kbd>8</kbd>).
    <code>play</code> strums or arpeggiates held chords (name one, like <code>play sparkle</code>, and give an oscillator <code>play sparkle</code> to play it differently from the rest), and <code>bass</code> adds a bass line. Try the starters from the <kbd>/</kbd> palette.
    A MIDI keyboard works too, and MIDI CC can drive any variable that has a range.</p>

    <h3>visualizer</h3>
    <p>On a phone, tap the waveform beside the Clarity logo. Tap or click the graph to cycle through four views.
    <em>Terrain</em> puts the newest spectrum at the front. <em>Pocket</em> shows 24 bands with peak markers.
    <em>Trace</em> pairs the waveform with 64 bands. <em>Memory</em> shows 4.8 seconds of stereo levels
    and frequency history, with the newest sound on the right.</p>
    <p>Use the corner arrows below the graph to enlarge it or return to the regular layout. Playback continues as you switch views.</p>

    <h3>loops</h3>
    <p>Open <em>starters → Dusk</em> and press <em>play</em>. A solid line holds the note. A thinner line shows the chord.
    Click a note to find it in the score. With playback stopped, clicking also previews it.</p>
    <p>Choose <em>+ loop</em> to add a phrase to your instrument. In <em>write</em>, each press adds one note.
    Hold a chord key first to write a chord. <em>Extend</em> holds the selected note for another step.
    <em>Rest</em> adds a gap. Switch to <em>try</em> to play freely.</p>
    <p>Choose <em>+ track</em> to write a second part over the first. Each track repeats at its own length.
    Select a name to see its notes or adjust its step size and volume. Tap its speaker to mute or unmute.
    Try <em>starters → First Light</em> and follow the long G on <em>horizon</em>.</p>
    <p>Use the <em>sound</em> menu to choose an instrument. The keyboard follows the selected track.
    Pick a name to share its controls, or choose one with a <em>+</em> to create an independent copy.
    Press <em>edit</em> to find the definition. Choose <em>global patch</em> to play the main sound again.</p>
    <p>Sound controls stay live. Track edits take effect on that track’s next repeat. A tempo change
    restarts the tracks together at the next bar. While you fix a mistake, the last valid music keeps playing.</p>

    <h3>songs</h3>
    <p>Choose <em>+ song</em> to arrange named tracks. Each line gives a length and the tracks to hear.
    Try <code>2 bars keys horizon</code> followed by <code>2 beats horizon</code>. The keys drop out
    and horizon keeps going. Each bar has four beats. Plain tracks keep counting during gaps.</p>
    <p>Tap the song map to find a section in the editor. Add a track name to bring it in or remove it to
    let it drop out. Changes to the arrangement or song tempo take effect the next time you press play.
    The song ends after its last line. Remove the song block to loop freely.</p>

    <h3>phrases</h3>
    <p>Choose <em>+ phrase</em> on a track to keep your notes as a verse and write a chorus.
    A line like <code>8 bars chorus: keys bass melody</code> calls each part’s chorus.
    Plain tracks carry on. Write <code>melody.lift</code> to choose a different phrase just for the lead.</p>
    <p>Named phrases start on entry. The same phrase across adjacent rows plays straight through.
    Stop to choose a phrase in the menu, or press <em>write</em> to edit the one you’re hearing.
    Try the last chorus in <em>First Light · Full Song</em>.</p>

    <h3>shortcuts</h3>
    <div class="help-keys">
      ${SHORTCUTS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('')}
    </div>

    <h3>keeping & sharing</h3>
    <p>Your document saves in this browser automatically. <em>Copy Share Link</em> puts the whole instrument
    in a URL. Shared links open in a separate draft that lasts for the life of the tab. Use <em>save a copy</em>
    to keep it in your library, or <em>return to my draft</em> to resume your previous instrument.</p>
    <p>In the palette, <em>Start Recording</em> captures the output as audio and <em>Reset to Seed Document</em>
    brings back the example.</p>

    <h3>colours</h3>
    <p>In <em>Splash</em>, the dot beside a section matches its controls. Each track carries its colour
    into the sequencer. When tracks share an instrument, its controls use the first track’s colour.</p>
    <p>Open <em>themes</em> to choose Splash, one of thirteen risograph ink pairs, or classic dark and light.
    Clarity remembers your choice. Add <code>?theme=splash</code> to the address to try Splash for one visit.
    <em>Toggle Top Bar</em> and <em>Toggle Ruled Panes</em> change the layout.</p>

    <h3>claude</h3>
    <p>When Clarity runs on your own computer, the Claude button opens a chat with Claude Code that edits the
    instrument live: ask for "a warmer pad" or "add a slow filter sweep" and watch the text and sound change.
    Each tab is its own conversation. On the web version the button explains this instead, because the hosted
    site has no way to reach Claude Code on your machine.</p>
    ${LOCAL_SETUP_HTML}

    <p class="help-foot">Built in 2026 by Nick Pyati · <a href="${REPO_URL}" target="_blank" rel="noopener">source</a></p>
    <p class="help-foot">Splash uses Nick’s Spray wordmark and palette.
    Archivo by Omnibus-Type, Fredoka by the Fredoka Project Authors and JetBrains Mono by JetBrains
    are licensed under the SIL Open Font License.</p>`;
}

let dialog = null;

function onKey(e) {
  if (e.key === 'Escape') closeHelp();
}

export function closeHelp() {
  if (!dialog) return;
  dialog.remove();
  dialog = null;
  document.removeEventListener('keydown', onKey);
}

export function toggleHelp() {
  if (dialog) {
    closeHelp();
    return;
  }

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
}
