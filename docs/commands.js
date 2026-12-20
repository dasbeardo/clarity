/**
 * The commands page and the keyboard map, written from what the app uses:
 * the palette's "New ..." commands come from buildCommands (the schemas),
 * the starters from PRESETS, the shortcuts from the cheatsheet's KEYS.
 * The app's own commands are defined inside src/app.js, so they are
 * listed here by hand; test/docs.test.js fails if the two lists differ.
 */
import { buildCommands } from '../src/editor/palette.js';
import { PRESETS } from '../src/presets.js';
import { KEYS } from '../src/ui/cheatsheet.js';
import { CONTROLLERS } from '../src/controllers/index.js';

// Every command src/app.js adds to the palette, by group, as named there
export const APP_COMMANDS = [
  ['saving and sharing', [
    ['Save Instrument', 'Name this document and keep it in your library. Cmd/Ctrl + S.'],
    ['Save Instrument As…', 'Keep a copy under a new name.'],
    ['Save to File', 'Download this instrument as a .clarity file (plain text).'],
    ['Open File…', 'Open a .clarity file. You can also drop one on the page.'],
    ['Copy Share Link', 'Copy a link that opens this exact instrument.'],
    ['Reset to Seed Document', 'Go back to the starting document. Your current one is kept in the library.'],
  ]],
  ['loops', [
    ['Browse Parts', 'Try a sound or pattern on a track, or save a part.'],
    ['Hear Selection', 'Play complete selected events from one track once.'],
    ['New Loop', 'Add a loop, or find the one already in the document.'],
    ['Play or Stop Loop', 'Space does the same with the keyboard focused.'],
  ]],
  ['recording', [
    ['Start Recording', 'Record everything Clarity plays. The top bar shows the time.'],
    ['Stop Recording & Download', 'Stop and download a compressed audio file.'],
    ['Stop Recording & Download WAV', 'Stop and download full-quality WAV.'],
  ]],
  ['playing', [
    ['Silence All Sound', 'Stop notes, the transport and effect tails.'],
    ['Play in Fourths', 'Open the touch grid and play the selected instrument.'],
    ['Connect MIDI', 'Play from a MIDI keyboard or controller. The browser asks first.'],
    ['Controller', 'Draw your MIDI controller. Click a knob, pad or key to map it.'],
  ]],
  ['the editor', [
    ['Chat with Claude', 'Open the Claude panel for this instrument.'],
    ['Format Document', 'Tidy indents, spacing and blank lines. Shift + Alt + F.'],
    ['Increase Text Size', 'Larger editor text. Cmd/Ctrl + =.'],
    ['Decrease Text Size', 'Smaller editor text. Cmd/Ctrl + −.'],
    ['Increase Line Spacing', 'More space between lines. Cmd/Ctrl + ].'],
    ['Decrease Line Spacing', 'Less space between lines. Cmd/Ctrl + [.'],
    ['Toggle Top Bar', 'Show or hide the bar along the top.'],
    ['Toggle Ruled Panes', 'One open sheet, or three panes divided by rules.'],
  ]],
  ['help', [
    ['Music Guide', 'Explore the score, instruments and keyboard with examples.'],
    ['Help', 'What Clarity is and where to start.'],
    ['Syntax Cheatsheet', 'Every component and section on one sheet, with the shortcuts.'],
  ]],
];

// The playing keyboard: four rows, chromatic from C3 on Z (src/app.js keyToNote)
export const KEY_ROWS = ['zxcvbnm,./', 'asdfghjkl;', 'qwertyuiop', '1234567890'];
const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
export function keyNotes() {
  const map = {};
  KEY_ROWS.join('').split('').forEach((key, i) => { map[key] = 48 + i; });
  return map;
}
const noteName = (midi) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function table(rows, head) {
  return `<table class="docs-table"><thead><tr><th>${head[0]}</th><th>${head[1]}</th></tr></thead><tbody>${
    rows.map(([a, b]) => `<tr><td>${a}</td><td>${esc(b)}</td></tr>`).join('')}</tbody></table>`;
}

export function shortcutsHTML() {
  return table(KEYS.map(([keys, what]) => [`<kbd>${esc(keys)}</kbd>`, what]), ['keys', 'what they do']);
}

export function keyboardHTML() {
  const notes = keyNotes();
  // Bottom row first on screen is the lowest; show the top row first, like a keyboard
  const rows = [...KEY_ROWS].reverse().map((row, r) => `<div class="kb-row kb-row-${r}">${
    row.split('').map((key) => {
      const name = noteName(notes[key]);
      return `<span class="kb-key${name.includes('#') ? ' is-sharp' : ''}"><kbd>${esc(key.toUpperCase())}</kbd><small>${name}</small></span>`;
    }).join('')}</div>`).join('');
  return `<div class="kb-map" role="img" aria-label="Keyboard map: Z is C3, each key one semitone higher, rows continue from Z to slash, A to semicolon, Q to P, then 1 to 0">${rows}</div>`;
}

export function commandsHTML() {
  const fromSchemas = buildCommands([]);
  const groups = APP_COMMANDS.map(([title, rows]) =>
    `<h3>${title}</h3>${table(rows.map(([n, d]) => [`<strong>${esc(n)}</strong>`, d]), ['command', 'what it does'])}`).join('');
  const starters = table(PRESETS.map((p) => [`<strong>${p.experimental ? 'Experimental' : 'Open'} Starter: ${esc(p.name)}</strong>`, p.description || '']), ['command', 'what it opens']);
  const inserts = table(fromSchemas.map((c) => [`<strong>${esc(c.name)}</strong>`, c.description || '']), ['command', 'what it adds']);
  return `
    <h2 id="palette">The command palette</h2>
    <p>Type <kbd>/</kbd> on an empty line, or press <kbd>Cmd/Ctrl + P</kbd> anywhere. Type a few letters to narrow the list, then press <kbd>Enter</kbd>.</p>
    ${groups}
    <h3 id="starters">starters</h3>
    <p>Search for <strong>Daybreak</strong> in commands to try the experimental voices. The standard starters stay available from the top bar.</p>
    ${starters}
    <h3 id="library">your library</h3>
    ${table([
      ['<strong>Open Instrument: <em>name</em></strong>', 'One for each saved instrument. The current one is saved first.'],
      ['<strong>Delete Instrument: <em>name</em></strong>', 'Remove a saved instrument from the library. The open document stays.'],
    ], ['command', 'what it does'])}
    <h3 id="new">new sections</h3>
    <p>One for every component and section. Each writes the section with its defaults where the cursor is. New Kalimba and New Aurora appear when a score already uses either voice.</p>
    ${inserts}
    <h2 id="shortcuts">Keyboard shortcuts</h2>
    ${shortcutsHTML()}`;
}

/** The controllers Clarity can draw (src/controllers/index.js) */
export function controllersHTML() {
  return `<ul>${CONTROLLERS.map((c) => `<li><strong>${esc(c.maker)} ${esc(c.name)}</strong></li>`).join('')}
    <li>Any other device: a plain view with 25 keys, plus a knob or pad for each one you move.</li></ul>`;
}
