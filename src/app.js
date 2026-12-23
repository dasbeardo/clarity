/**
 * HOT MIX — application shell.
 *
 * Wires the CodeMirror editor (src/editor/), the DSL pipeline (src/dsl/),
 * the audio engine (src/engine/), and the generated instrument panel
 * (src/ui/) together. The document text is the single source of truth:
 * edits parse into the instance store, which drives both the panel and
 * the audio engine; panel edits write back into the text.
 */
import { Transaction } from '@codemirror/state';
import { SEED_DOCUMENT } from './seed-document.js';
import { TRIGGER_SCHEMAS, initializeChordValues } from './dsl/schemas.js';
import { InstanceStore, instanceStore } from './dsl/instance-store.js';
import { parser, initializeParser } from './dsl/parser.js';
import { uiGenerator, initializeUIGenerator } from './ui/panel.js';
import { initializeVisualizer } from './ui/visualizer.js';
import { audioEngine, initializeAudioEngine } from './engine/engine.js';
import { Transport } from './engine/transport.js';
import { loadNewEngine, chosenEngine, chooseEngine, onEngineChange, DEFAULT_ENGINE } from './engine/dsp/next.js';
import workletUrl from './engine/dsp/worklet.js?worker&url';
import { PRESETS } from './presets.js';
import { initLayout } from './ui/layout.js';
import { tapRelease } from './ui/tap.js';
import { stepOctave, shiftedNote, octaveLabel, OCTAVE_KEYS } from './ui/octave.js';
import { currentKey, keyModeNote, snapToKey } from './dsl/scales.js';
import { createLibrary } from './instruments.js';
import { encodeShare, decodeShare, sharePayload } from './share.js';
import { showNotice, hideNotice } from './ui/notice.js';
import { writeBackQuery, writeBackLine, writeBackChange, insertionPoint, formatWriteBackValue } from './ui/write-back.js';
import { createEditor, uiEditAnnotation, setEditorDark } from './editor/editor.js';
import { makeIncrementKeymap } from './editor/increment.js';
import { mergeUpdate } from './editor/doc-merge.js';
import { buildCommands, setupPalette, openPalette, askInPalette, chooseInPalette, setSectionColorSource } from './editor/palette.js';
import { setInstrumentStatus, flashStatus, holdStatus, clearHeldStatus, formatElapsed } from './ui/status.js';
import { recordingExtension, startTake, startPcmCapture, downloadBlob, recordingStem } from './recording.js';
import { MIX_FILE_EXTENSION, OLD_FILE_EXTENSION, fileNameFor, nameFromFileName, readInstrumentFile } from './instrument-file.js';
import { formatDocumentCommand } from './editor/format.js';
import { hotmixDiagnostics } from './editor/diagnostics.js';
import { changeFontSize, changeLineHeight } from './editor/appearance.js';
import { toggleCheatsheet } from './ui/cheatsheet.js';
import { toggleHelp } from './ui/help.js';
import { initClaudePanel } from './ui/claude-panel.js';
import { readoutHTML, chordHTML, fitChordSize } from './ui/readout.js';
import { setupMediaSession } from './ui/media-session.js';
import { tempoOf } from './engine/resolve.js';
import { initTheme, themeCommands, themeIsDark, currentTheme, onThemeApplied, setClassicLook, nightOn, setNight } from './ui/themes.js';
import { mountWordmarks } from './ui/wordmark.js';
import { sectionColors } from './ui/section-colors.js';
import { sectionColorHighlight, refreshSectionColors } from './editor/section-colors.js';
import { initFilter, applyFilter } from './ui/filter.js';
import { initTray } from './ui/tray.js';
import { isAudioFile, importAudioFile, restoreSamples, missingSamples, usesSamples, sampleNameFor, sampleBlock } from './engine/samples.js';
import { insertBlockAt } from './editor/component-drop.js';
import { variableLinks, goToVariable, goToDefinitionCommand } from './editor/variable-links.js';
import { createSequencer } from './ui/sequencer.js';
import { setupController, toggleController, refreshController, controllerMIDI, controllerDevices } from './ui/controller-view.js';
import { inputsOff, setInputOn, learnedPads } from './midi-inputs.js';
import { padFor } from './midi-pads.js';
import { matchController } from './controllers/index.js';

let palette = null; // the component palette, which follows the cursor (src/ui/tray.js)

// ============================================================================
// BOOTSTRAP
// ============================================================================

let audioContext;
let editorView = null;
let panelFilter = null; // the top bar's panel filter (src/ui/filter.js)
let sequencer = null;   // the loop sequencer under the panes (src/ui/sequencer.js)

function initializeNewArchitecture() {
  initializeChordValues();
  initializeParser();
  initializeUIGenerator();
  // Variable names in the panel link to their definitions in the editor
  uiGenerator.onVariableLink = (name) => editorView && goToVariable(editorView, name);
  const filterRoot = document.querySelector('.panel-filter');
  if (filterRoot) {
    panelFilter = initFilter({
      root: filterRoot,
      getContainer: () => document.getElementById('oscillators-container'),
      onChange: () => updateFocusedPanel(),
    });
  }
  const tray = document.getElementById('component-tray');
  if (tray) palette = initTray(tray, () => editorView);
  // The parser resets its store on every keystroke. The engine keeps its
  // own, so a half-typed score can't change the patch a loop is playing
  const engine = initializeAudioEngine(audioContext, new InstanceStore());
  // Arpeggios and bass rhythms schedule through the lookahead transport
  const transport = new Transport(audioContext);
  engine.setTransport(transport);
  transport.start();
}

// ============================================================================
// DOCUMENT PERSISTENCE
// ============================================================================

const DOC_STORAGE_KEY = 'hotmix.doc';

// Autosave is best-effort; the text itself is the source of truth, so a
// restored document with errors is shown with inline markers, never discarded
function autosaveDocument(text) {
  try {
    localStorage.setItem(DOC_STORAGE_KEY, JSON.stringify({
      version: 1,
      text,
      savedAt: Date.now(),
    }));
  } catch (e) {
    // Storage full or denied — keep playing without persistence
  }
}

function loadSavedDocument() {
  try {
    const raw = localStorage.getItem(DOC_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return typeof saved.text === 'string' ? saved.text : null;
  } catch (e) {
    console.warn('Saved document unreadable, starting from seed:', e);
    return null;
  }
}

// Shared instruments travel in the URL fragment (#doc=..., src/share.js)
async function copyShareLink() {
  const url = `${location.origin}${location.pathname}#doc=${await encodeShare(getDocumentText())}`;
  try {
    await navigator.clipboard.writeText(url);
    // A link carries the text; sound files stay in this browser
    flashStatus(usesSamples(getDocumentText())
      ? 'link copied: it carries the text, not the sound files' : 'link copied',
    usesSamples(getDocumentText()) ? 5000 : undefined);
  } catch (e) {
    // Clipboard denied: show the link, selected, so it can be copied by hand
    askInPalette({
      prompt: 'Copy this share link',
      value: url,
      hint: 'Cmd/Ctrl-C copies it · Esc closes',
      onSubmit: () => {},
    });
  }
}

// ============================================================================
// PARSE/APPLY PIPELINE
// ============================================================================
// The editor calls scheduleSync() on text changes. Parsing and applying
// stay distinct so a future transport can quantize the apply step
// (engine.applySnapshot takes an `at` timestamp).

const SYNC_DEBOUNCE_MS = 60;
let syncTimer = null;
let lastParseResult = null;
let currentSectionColors = new Map();
let visualizer = null;   // the live display (src/ui/visualizer.js)

function getDocumentText() {
  return editorView ? editorView.state.doc.toString() : '';
}

// Text from outside the editor (Claude panel edits), applied as just the
// changed lines (src/editor/doc-merge.js): the caret stays where it is and
// typing elsewhere during a turn survives. `base` is the text the outside
// edit started from. Unannotated, so it flows through the normal debounced
// parse -> audio -> panel pipeline like any user edit.
function setDocumentText(text, base = null) {
  if (!editorView) return;
  const changes = mergeUpdate(editorView.state.doc.toString(), base, text);
  if (changes.length) editorView.dispatch({ changes });
}

function getSourceMap() {
  return lastParseResult ? lastParseResult.sourceMap : null;
}

// Debounced full sync — coalesces rapid keystrokes into one parse + apply
function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncUIFromText();
  }, SYNC_DEBOUNCE_MS);
}

// A key press or transport action may arrive before the typing debounce
function flushSync() {
  if (syncTimer === null) return;
  clearTimeout(syncTimer);
  syncTimer = null;
  syncUIFromText();
}

// Surface parse errors in the status strip under the editor
function updateParseStatus(result) {
  const statusEl = document.getElementById('parse-status');
  if (!statusEl) return;

  const errors = result.errors || [];
  if (errors.length === 0) {
    statusEl.classList.add('hidden');
    statusEl.textContent = '';
  } else {
    statusEl.classList.remove('hidden');
    const shown = errors.slice(0, 3).map(e => `line ${e.line}: ${e.message}`);
    const more = errors.length > 3 ? `  (+${errors.length - 3} more)` : '';
    statusEl.textContent = shown.join('   ·   ') + more;
  }
}

// Apply a parse result to the UI and audio engine
function applyParseResult(result, { rebuildUI = true } = {}) {
  lastParseResult = result;

  // Errors show in the status strip; the panel and audio still update
  updateParseStatus(result);

  // Each section's colour, for the panel, the editor and the keyboard
  currentSectionColors = sectionColors(instanceStore, result.sourceMap);
  if (uiGenerator) uiGenerator.sectionColors = currentSectionColors;
  if (editorView) editorView.dispatch({ effects: refreshSectionColors.of(null) });

  markDefinedKeys();
  setClassicLook(result.look === 'classic');
  visualizer?.configure(instanceStore);

  // With a loop in the document, only a clean parse reaches the engine, so
  // the loop keeps playing its last good sound while the text is mid-edit
  if (audioEngine && (result.success || (!result.loop && !sequencer?.hasLoop))) {
    // InstanceStore.reset replaces the registry objects on each parse
    Object.assign(audioEngine.store, instanceStore);
    audioEngine.applySnapshot();
  }
  sequencer?.sync(result);

  if (rebuildUI) {
    updateFocusedPanel();
  }
  refreshController();
}

// Sync just the store and audio engine from text (no panel rebuild)
// Used for value changes so sliders keep focus while dragging
function syncStoreFromText() {
  if (!parser) return;
  const text = getDocumentText();
  autosaveDocument(text);
  applyParseResult(parser.parse(text), { rebuildUI: false });
  // Other controls follow (a CC knob, a variable shown in an expression);
  // the one being dragged is left to the hand on it
  if (uiGenerator) uiGenerator.refreshValues(document.activeElement);
}

// Full sync: store, audio engine, and instrument panel
function syncUIFromText() {
  if (!parser || !uiGenerator) return;
  const text = getDocumentText();
  autosaveDocument(text);
  applyParseResult(parser.parse(text), { rebuildUI: true });
}

// ============================================================================
// FOCUSED INSTRUMENT PANEL
// ============================================================================
// The panel shows controls for the component/trigger under the cursor,
// resolved through the parser's source map (no ad-hoc text re-parsing).

function focusedContextForLine(lineNumber) {
  const sourceMap = getSourceMap();
  if (!sourceMap) return null;

  let node = sourceMap.lineToNode(lineNumber);
  if (!node) return null;

  // In a score, the panel shows the selected track's instrument, even
  // when its definition is pages further down
  if ((node.kind === 'loop' || node.kind === 'song') && sequencer?.instrument) {
    return { type: 'trigger', triggerType: 'instrument', name: sequencer.instrument };
  }

  // Attribute/modulation lines focus their owning component/trigger
  if ((node.kind === 'attribute' || node.kind === 'modulation') && node.owner) {
    node = node.owner.kind === 'component'
      ? { kind: 'component', type: node.owner.type, name: node.owner.name }
      : { kind: 'trigger', type: node.owner.type, scopeKey: node.owner.scopeKey };
  }

  if (node.kind === 'component') {
    return { type: 'component', componentType: node.type, name: node.name };
  }

  if (node.kind === 'trigger') {
    const name = node.scopeKey === node.type
      ? ''
      : node.scopeKey.slice(node.type.length + 1);
    return { type: 'trigger', triggerType: node.type, name };
  }

  if (node.kind === 'variable') {
    // Group consecutive variable lines (blank lines break the group)
    const sourceMapLines = sourceMap.lines;
    const variableGroup = [];
    let start = lineNumber;
    while (sourceMapLines.get(start - 1)?.kind === 'variable') start--;
    for (let ln = start; sourceMapLines.get(ln)?.kind === 'variable'; ln++) {
      variableGroup.push(sourceMapLines.get(ln).name);
    }
    return { type: 'trigger', triggerType: 'variable', name: node.name, variableGroup };
  }

  return null;
}

let lastFocusKey = null;

// The study catalog marks a starting sound. Its global variables are the
// performance controls, so put those first when showing the whole panel.
const studyCatalog = PRESETS.some(p => p.initial);
const studyTitle = text => PRESETS.find(p => p.id && p.doc === text)?.name;

function updateFocusedPanel() {
  const container = document.getElementById('oscillators-container');
  if (!container || !uiGenerator) return;

  const line = editorView
    ? editorView.state.doc.lineAt(editorView.state.selection.main.head).number
    : 1;
  // A filter shows matching sections from the whole panel, not just the
  // section under the cursor
  const context = panelFilter?.active ? null : focusedContextForLine(line);

  uiGenerator.setUpdatingFromText(true);
  if (context) {
    uiGenerator.generateFocusedUI(container, context);
  } else {
    const kind = getSourceMap()?.lineToNode(line)?.kind;
    uiGenerator.generateUI(container, {
      showKeys: kind !== 'loop' && kind !== 'song',
      variablesFirst: studyCatalog,
    });
  }
  uiGenerator.setUpdatingFromText(false);
  if (panelFilter?.active) applyFilter(container, panelFilter.query);

  // Pulse the card when the cursor moves focus to a DIFFERENT module —
  // the visual thread between text and panel (CSS honors reduced-motion)
  const focusKey = context ? JSON.stringify([context.type, context.componentType || context.triggerType, context.name]) : null;
  if (focusKey && focusKey !== lastFocusKey && lastFocusKey !== null) {
    const card = container.querySelector('.module-card');
    if (card) {
      card.classList.add('focus-pulse');
      card.addEventListener('animationend', () => card.classList.remove('focus-pulse'), { once: true });
    }
  }
  lastFocusKey = focusKey;
}

// ============================================================================
// PANEL -> TEXT WRITE-BACK
// ============================================================================
// Bridge for the UI generator: a control change becomes a text edit at the
// line the source map points to. The transaction is annotated so the sync
// pipeline skips panel regeneration (the slider must not be rebuilt
// mid-drag).

// `history: false` keeps the edit out of undo (a MIDI knob sweep)
window.updateTextFromUIChange = function(componentOrTrigger, name, attribute, value, { history = true } = {}) {
  const sourceMap = getSourceMap();
  if (!editorView || !sourceMap) return false;

  const query = writeBackQuery(componentOrTrigger, name, attribute, Object.keys(TRIGGER_SCHEMAS));
  const line = writeBackLine(sourceMap.lines, query);
  const doc = editorView.state.doc;
  let change;
  if (line === null) {
    // Not written yet (a control showing an inherited value): the line is
    // added under its owner, so from now on it is set expressly
    if (value === null || value === undefined || value === '') return true;
    const at = insertionPoint(sourceMap.lines, query, (n) => (n >= 1 && n <= doc.lines ? doc.line(n).text : ''), doc.lines);
    if (!at || at.after > doc.lines) {
      console.warn('Could not locate line to update:', componentOrTrigger, name, attribute);
      return false;
    }
    const end = doc.line(at.after).to;
    change = { from: end, to: end, insert: `\n${at.indent}${attribute} ${formatWriteBackValue(value)}` };
  } else {
    if (line > doc.lines) return false;
    // Only the value changes: comments, indent, a variable's range and the
    // caret stay where they are (CodeMirror maps the selection through)
    const kind = componentOrTrigger === 'variable' ? 'variable' : 'attribute';
    change = writeBackChange(doc.line(line), kind, value, doc.length);
    if (!change) return false;
    if (editorView.state.sliceDoc(change.from, change.to) === change.insert) return true;
  }

  const annotations = [uiEditAnnotation.of(true)];
  if (!history) annotations.push(Transaction.addToHistory.of(false));
  editorView.dispatch({
    changes: change,
    annotations,
  });
  return true;
};

// ============================================================================
// NOTE INPUT (handle-based bookkeeping)
// ============================================================================
// Every input source (keyboard key, MIDI note) maps to ONE NoteHandle
// captured at note-on; note-off just releases the handle. Chord contents
// and modifier state are snapshotted by the engine at note-on, so editing
// the document while holding notes can't strand voices.

const noteHandles = new Map(); // 'kb-z' | 'midi-60' -> NoteHandle
const heldNotes = new Map();   // inputId -> { midiNote, velocity } (for re-voicing)

// Arpeggios, bass rhythms and release tails change the sounding notes
// between key events: the readout follows the engine until it falls silent
let noteDisplayLive = false;
setInterval(() => {
  const sounding = heldNotes.size > 0 || (audioEngine && audioEngine.voices.size > 0);
  if (sounding || noteDisplayLive) updateNoteDisplay();
  noteDisplayLive = !!sounding;
  updateTopbarMeta();
}, 120);

// Under the instrument's name: its tempo and how many voices sound now
let lastMeta = null;
function updateTopbarMeta() {
  const el = document.getElementById('topbar-meta');
  if (!el || !audioEngine) return;
  const voices = audioEngine.voices.size;
  const text = `${Math.round(tempoOf(instanceStore))} bpm · ${voices} ${voices === 1 ? 'voice' : 'voices'}`;
  if (text !== lastMeta) el.textContent = lastMeta = text;
}

// The keyboard plays the selected track's instrument. A re-voiced note
// keeps the instrument it started with, and isn't written into the score
function startNote(inputId, midiNote, { velocity = 127, keyScope = currentModifierScope(), revoice = false, instrument, chord = null } = {}) {
  if (!audioEngine) return;
  const chordScopes = [...activeModifierScopes];
  if (!revoice) {
    flushSync();
    instrument = sequencer?.instrument;
    stopNote(inputId);
    // Key mode's `snap on`: a note outside the key plays the nearest one in it
    if (!chord && instanceStore.getTriggerAttribute('master', 'snap') === 'on') {
      midiNote = snapToKey(midiNote, activeMusicalKey());
    }
  }
  // A chord change under a held note hands the old note to the new one:
  // shared tones and the bass keep sounding, an arpeggio keeps its place
  const from = revoice ? noteHandles.get(inputId) : null;
  heldNotes.set(inputId, { midiNote, velocity, instrument, chord });
  noteHandles.set(inputId, audioEngine.noteOn(midiNote, { velocity, keyScope, chordScopes, chord, instrument, from }));
  if (!revoice) sequencer?.record(midiNote, keyScope, chordScopes, { velocity, inputId, ownChord: chord });
  updateNoteDisplay();
}

function stopNote(inputId, tap) {
  if (heldNotes.has(inputId)) sequencer?.release(inputId);
  heldNotes.delete(inputId);
  const handle = noteHandles.get(inputId);
  if (handle) {
    if (tap) handle.off({ when: tapRelease(tap.readyAt, audioContext.currentTime, tap.locked) });
    else handle.off();
    noteHandles.delete(inputId);
    updateNoteDisplay();
  }
}

function stopAllNotes() {
  sustainedNotes.clear();
  sequencer?.stop();
  if (audioEngine) audioEngine.allOff();
  noteHandles.clear();
  heldNotes.clear();
  updateNoteDisplay();
}

// ============================================================================
// NOTE DISPLAY
// ============================================================================

// Root notes in teal, synthetic (chord) tones in muted gray. The readout
// is a live region: it is written only when what it says changes, or a
// screen reader would hear it on every tick of the refresh below
let lastNoteDisplay = null;

// "c major" for each chord the loop is sounding now
function sequencerChordLabels() {
  return (sequencer?.events ?? []).filter(e => e.chord)
    .map(e => e.pitch.replace(/-?\d+$/, '') + ' ' + e.chord);
}
// The lock screen's media control (src/ui/media-session.js)
let mediaSession = null;

function updateNoteDisplay() {
  const noteDisplayText = document.getElementById('note-display-text');
  if (!noteDisplayText || !audioEngine) return;
  const html = readoutHTML({
    voices: audioEngine.activeVoiceInfo(),
    labels: [...sequencerChordLabels(), ...audioEngine.heldChordLabels()],
    holding: noteHandles.size > 0,
    previous: lastNoteDisplay,
  });
  if (html === lastNoteDisplay) return;
  lastNoteDisplay = html;
  mediaSession?.update();
  // At rest the readout shows master's chord, if it names one, quietly
  noteDisplayText.innerHTML = html === '--' ? (masterChordHTML() || '<span class="note-idle">--</span>') : html;
  fitChord(noteDisplayText);
}

// The chord name never leaves its cell: at full size when it fits, smaller
// when it doesn't (two chords at once), and wrapped onto a second line
// once it would get too small to read across the room
function fitChord(container) {
  const chord = container.querySelector('.note-chord');
  if (!chord) return;
  chord.style.fontSize = '';
  chord.classList.remove('is-wrapped');
  const full = parseFloat(getComputedStyle(chord).fontSize) || 88;
  const floor = Math.min(full, 40);
  const size = fitChordSize(chord.scrollWidth, container.clientWidth, full, floor);
  if (size < full) chord.style.fontSize = `${size}px`;
  if (chord.scrollWidth > container.clientWidth) chord.classList.add('is-wrapped');
}
// A narrower window or a layout change: fit the chord again
window.addEventListener('resize', () => {
  const t = document.getElementById('note-display-text');
  if (t) fitChord(t);
});

function masterChordHTML() {
  const chord = instanceStore.getTriggerAttribute('master', 'chord');
  if (!chord || chord === 'none' || typeof chord !== 'string') return null;
  const register = String(instanceStore.getTriggerAttribute('master', 'register') || 'c4');
  return chordHTML(`${register.replace(/-?\d+$/, '')} ${chord}`, { idle: true });
}

// ============================================================================
// MIDI INPUT
// ============================================================================

// Everything a controller like the Arturia MiniLab sends:
//   keys       note on/off with velocity; aftertouch (channel or poly pressure)
//   pads       notes on channel 10, numbered from 1 (MiniLab: notes 36-51);
//              a `pad N` section makes a pad act like a held chord key
//   knobs      CC, routed by `cc <number>` sections to a variable
//   pitch      the bend strip or wheel, scaled by master `bend`
//   mod strip  CC 1, mappable like any knob with `cc 1`
//   pedal      CC 64 sustain holds released notes until it lifts


let sustainDown = false;
const sustainedNotes = new Set(); // inputIds released while the pedal is down

// CC mappings come from `cc <number>` triggers: the controller sweeps the
// mapped variable across its [min, max] range, writing back into the text
// like any panel edit
function handleMIDIControlChange(ccNumber, ccValue) {
  if (ccNumber === 64) {
    setSustain(ccValue >= 64);
  } else if (ccNumber === 120 || ccNumber === 123) {
    stopAllNotes();
    return;
  }

  const target = instanceStore.getTriggerAttribute(`cc_${ccNumber}`, 'controls');
  const varName = target && typeof target === 'object' ? target.value : target;
  if (!varName) return;

  const metadata = instanceStore.getVariableMetadata(varName);
  if (!metadata) return;

  // A variable with choices: the knob's travel is split between them
  if (metadata.choices?.length) {
    const n = metadata.choices.length;
    queueCCWrite(varName, metadata.choices[Math.min(n - 1, Math.floor((ccValue / 128) * n))]);
    return;
  }

  const min = metadata.min !== null && metadata.min !== undefined ? metadata.min : 0;
  const max = metadata.max !== null && metadata.max !== undefined ? metadata.max : 100;
  const range = max - min;
  let value = min + (ccValue / 127) * range;
  if (range <= 1) value = Math.round(value * 100) / 100;
  else if (range <= 20) value = Math.round(value * 10) / 10;
  else value = Math.round(value);

  queueCCWrite(varName, value);
}

// A knob sweep sends dozens of messages a second: write the latest value
// of each variable once per frame, and keep those writes out of undo
const pendingCCWrites = new Map(); // variable -> value
let ccFlushQueued = false;
function queueCCWrite(varName, value) {
  pendingCCWrites.set(varName, value);
  if (ccFlushQueued) return;
  ccFlushQueued = true;
  const flush = () => {
    ccFlushQueued = false;
    const writes = [...pendingCCWrites];
    pendingCCWrites.clear();
    for (const [name, v] of writes) {
      window.updateTextFromUIChange('variable', name, '', v, { history: false });
    }
  };
  if (document.hidden || typeof requestAnimationFrame !== 'function') setTimeout(flush, 16);
  else requestAnimationFrame(flush);
}

function setSustain(down) {
  if (down === sustainDown) return;
  sustainDown = down;
  if (!down) {
    for (const inputId of sustainedNotes) stopNote(inputId);
    sustainedNotes.clear();
  }
}

function midiNoteOff(inputId) {
  if (sustainDown && noteHandles.has(inputId)) sustainedNotes.add(inputId);
  else stopNote(inputId);
}

// A pad with a `pad N` section is a modifier (like a chord key); a pad
// without one just plays its note. Which note is which pad depends on the
// device (src/midi-pads.js): channel 10 notes 36-51, unless its drawing or
// pads learned for it say otherwise
function padNumber(channel, note, portName) {
  return padFor({
    controller: portName ? matchController(portName) : null,
    learned: portName ? learnedPads(portName) : [],
    channel: channel + 1,
    note,
  });
}
function padScope(pad) {
  if (!pad) return null;
  const scope = `pad_${pad}`;
  return instanceStore.components.triggers[scope] ? scope : null;
}

// A `key c1` section turns that MIDI key into a chord key
const MIDI_KEY_SCOPE = /^key_[a-g]#?-?\d$/;
function midiKeyScope(note) {
  const scope = `key_${midiName(note)}`;
  return instanceStore.components.triggers[scope] ? scope : null;
}

// Press or lift a modifier (a chord key, pad or button). Pressing a chord
// changes the chord of held notes; lifting leaves it: a chord, once it has
// sounded, lasts as long as its note
function holdModifier(scope, down) {
  if (down) {
    // A tap that cycles or sets a variable writes it into the text
    for (const { name, value } of instanceStore.tapWrites(scope)) writeVariable(name, value);
    activeModifierScopes.add(scope);
    if (isChordScope(scope)) revoiceHeldNotes();
  } else {
    activeModifierScopes.delete(scope);
  }
  // The variables it sets switch on (or back off) for what is sounding now
  instanceStore.setHeldScopes(activeModifierScopes);
  // A word (an arpeggio's direction) is put in when the text is read
  if (instanceStore.holdsWords(scope)) syncStoreFromText();
  else if (instanceStore.holdsSettings(scope)) audioEngine?.applySnapshot();
  // A section that changes key relabels the number keys while it's held
  if (instanceStore.getTriggerAttribute(scope, 'key')) markDefinedKeys();
}

// A variable's value, written on its own declaration line (a section's
// `variable x = ...` line under a pad is left alone)
function writeVariable(name, value) {
  const meta = instanceStore.getVariableMetadata(name);
  const doc = editorView?.state.doc;
  if (!meta || !doc || !meta.lineNumber || meta.lineNumber > doc.lines) {
    return window.updateTextFromUIChange('variable', name, '', value);
  }
  const change = writeBackChange(doc.line(meta.lineNumber), 'variable', value, doc.length);
  if (!change || editorView.state.sliceDoc(change.from, change.to) === change.insert) return false;
  editorView.dispatch({ changes: change, annotations: [uiEditAnnotation.of(true)] });
  return true;
}

function isChordScope(scope) {
  const chord = instanceStore.getTriggerAttribute(scope, 'chord');
  return !!((chord && chord !== 'none') || instanceStore.getTriggerAttribute(scope, 'mode'));
}

function handleMIDIMessage(message, portName = '') {
  // The controller drawing lights what moved; while it learns pads it keeps the note
  if (controllerMIDI(message.data, portName)) return;
  const [status, data1 = 0, data2 = 0] = message.data;
  const kind = status & 0xf0;
  const channel = status & 0x0f;
  const noteOn = kind === 0x90 && data2 > 0;
  const noteOff = kind === 0x80 || (kind === 0x90 && data2 === 0);

  if (noteOn || noteOff) {
    const pad = padNumber(channel, data1, portName);
    const scope = padScope(pad);
    if (scope) {
      holdModifier(scope, noteOn);
      showMIDIActivity(`pad ${pad}`);
      return;
    }
    // A MIDI key with a `key c1` section holds its chord instead of playing
    const midiKey = midiKeyScope(data1);
    if (midiKey) {
      holdModifier(midiKey, noteOn);
      showMIDIActivity(`key ${midiName(data1)}`);
      return;
    }
    const inputId = `midi-${channel}-${data1}`;
    if (noteOn && !audioAllowed()) {
      askForClick();
      return;
    }
    if (noteOn) {
      sustainedNotes.delete(inputId);
      startNote(inputId, data1, { velocity: data2 });
    } else {
      midiNoteOff(inputId);
    }
  } else if (kind === 0xb0) {
    // A button on a CC with a chord or mode is a chord key: 64 and up holds it
    const ccScope = `cc_${data1}`;
    if (isChordScope(ccScope) || instanceStore.hasTaps(ccScope)) {
      const down = data2 >= 64;
      if (down !== activeModifierScopes.has(ccScope)) holdModifier(ccScope, down);
    }
    handleMIDIControlChange(data1, data2);
    showMIDIActivity(`cc ${data1} · ${data2}`);
  } else if (kind === 0xd0 || kind === 0xa0) {
    // Aftertouch: channel pressure moves every note, poly pressure one key's
    // (`modulation pressure`)
    const poly = kind === 0xa0;
    const value = poly ? data2 : data1;
    if (audioEngine) audioEngine.setPressure(value / 127, poly ? data1 : null);
    showMIDIActivity(`pressure ${value}`);
  } else if (kind === 0xe0) {
    const raw = ((data2 << 7) | data1) - 8192;
    if (audioEngine) audioEngine.setBend(raw / (raw < 0 ? 8192 : 8191));
    showMIDIActivity(`bend ${raw > 0 ? '+' : ''}${raw}`);
  }
}

// Readout under the note display: the connected device, then the last
// control touched, so it's easy to see which `cc` number a knob sends
let midiDeviceLabel = '';
let midiActivity = '';
function renderMIDIStatus() {
  const el = document.getElementById('midi-status');
  if (!el) return;
  el.hidden = !midiDeviceLabel;
  // What just moved comes first: a narrow pane cuts the end, and the device name can go
  const text = midiActivity ? `${midiActivity} · ${midiDeviceLabel}` : midiDeviceLabel;
  if (el.textContent !== text) el.textContent = text;
}
function showMIDIActivity(text) {
  midiActivity = text;
  renderMIDIStatus();
}

// A controller unplugged mid-performance sends no note-offs: release every
// MIDI note, lift the pedal, let go of held pads and centre the bend
function releaseMIDIState() {
  sustainDown = false;
  sustainedNotes.clear();
  for (const inputId of [...noteHandles.keys()]) {
    if (inputId.startsWith('midi-')) stopNote(inputId);
  }
  for (const scope of [...activeModifierScopes]) {
    if (!scope.startsWith('key_') || MIDI_KEY_SCOPE.test(scope)) activeModifierScopes.delete(scope);
  }
  if (audioEngine) {
    audioEngine.setBend(0);
    audioEngine.setPressure(0);
  }
}

// Bind every input, and again whenever a device is plugged in or removed,
// or turned on or off. An input turned off is ignored, and still listed
function bindMIDIInputs(midiAccess) {
  const off = inputsOff();
  const names = [];
  for (const input of midiAccess.inputs.values()) {
    const on = !off.has(input.name);
    input.onmidimessage = on ? (message) => handleMIDIMessage(message, input.name) : null;
    if (input.state !== 'disconnected') names.push(input.name);
  }
  midiDeviceLabel = midiLabel(names, off);
  if (!names.length) midiActivity = '';
  renderMIDIStatus();
  controllerDevices(names, off);
}

function midiLabel(names, off) {
  const on = names.filter(n => !off.has(n));
  const offCount = names.length - on.length;
  if (!names.length) return '';
  if (!on.length) return `MIDI off (${offCount})`;
  return offCount ? `${on.join(', ')} (${offCount} off)` : on.join(', ');
}

// From the controller dialog: turn one input on or off
function setMIDIInputOn(name, on) {
  setInputOn(name, on);
  releaseMIDIState();
  if (midiAccess) bindMIDIInputs(midiAccess);
}

// MIDI asks the browser's permission only when someone chooses "Connect
// MIDI" in the palette. If it was granted on an earlier visit, it connects
// on its own, silently.
let midiAccess = null;

async function connectMIDI({ quiet = false } = {}) {
  if (!navigator.requestMIDIAccess) {
    if (!quiet) flashStatus('no MIDI in this browser (Chrome, Edge and Firefox have it)', 4000);
    return;
  }
  try {
    if (!midiAccess) {
      midiAccess = await navigator.requestMIDIAccess();
      midiAccess.onstatechange = (event) => {
        const port = event && event.port;
        if (port && port.type === 'input' && port.state === 'disconnected') releaseMIDIState();
        bindMIDIInputs(midiAccess);
      };
    }
    bindMIDIInputs(midiAccess);
    if (!quiet) flashStatus(midiDeviceLabel ? `MIDI: ${midiDeviceLabel}` : 'MIDI on, no device plugged in', 3500);
  } catch (err) {
    // Refused or unavailable MIDI is not a failure: the keyboard still plays
    if (!quiet) flashStatus('MIDI not allowed', 3500);
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'NotSupportedError')) return;
    console.error('MIDI access failed:', err);
  }
}

async function connectMIDIIfAllowed() {
  try {
    const status = await navigator.permissions?.query({ name: 'midi' });
    if (status?.state === 'granted') connectMIDI({ quiet: true });
  } catch (e) {
    // The browser can't say (or has no MIDI permission): wait to be asked
  }
}

// Notes from a controller before the page has had a click can't sound
// (the browser holds audio back until then). Rather than let them pile
// up and all play at once on the first click, drop them and say so.
let soundHintShown = false;
function audioAllowed() {
  return !audioContext || audioContext.state === 'running';
}
function askForClick() {
  audioContext?.resume?.().catch(() => {});
  flashStatus('click to turn sound on', 4000);
  if (soundHintShown) return;
  soundHintShown = true;
  const turnOn = () => {
    window.removeEventListener('pointerdown', turnOn, true);
    window.removeEventListener('keydown', turnOn, true);
    audioContext?.resume?.().then(() => flashStatus('sound on')).catch(() => {});
  };
  window.addEventListener('pointerdown', turnOn, true);
  window.addEventListener('keydown', turnOn, true);
}

// ============================================================================
// VIRTUAL KEYBOARD (computer keyboard as instrument)
// ============================================================================

const activeKeys = new Set();
const activeModifierScopes = new Set(); // 'key_f' | 'pad_3': held keys/pads with definitions act as modifiers

// On-screen keys with a key section are highlighted; chord keys show
// their chord under the key character
const CHORD_ABBR = {
  major: 'maj', minor: 'min', diminished: 'dim', augmented: 'aug',
  major7: 'maj7', minor7: 'm7', dominant7: '7', minor7b5: 'm7b5',
  diminished7: 'dim7', major6: '6', minor6: 'm6', major9: 'maj9', minor9: 'm9',
};

// On a phone the chord keys sit four across, as many rows as they need,
// above the sharps and the naturals (style.css reads these variables)
const NUMBER_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const CHORDS_ACROSS = 4;
function spreadChordKeys() {
  const layout = document.querySelector('#virtual-keyboard .keyboard-layout');
  const all = NUMBER_KEYS.map((k) => document.querySelector(`#virtual-keyboard .key-label[data-key="${k}"]`));
  const keys = all.filter((el) => el?.classList.contains('has-definition'));
  for (const el of all) { el?.style.removeProperty('--chord-col'); el?.style.removeProperty('--chord-row'); }
  const span = 80 / CHORDS_ACROSS;
  keys.forEach((el, i) => {
    const col = i % CHORDS_ACROSS;
    el.style.setProperty('--chord-col', `${col * span + 1} / ${(col + 1) * span + 1}`);
    el.style.setProperty('--chord-row', String(Math.floor(i / CHORDS_ACROSS) + 1));
  });
  const rows = Math.ceil(keys.length / CHORDS_ACROSS);
  layout?.style.setProperty('--sharp-row', String(rows + 1));
  layout?.style.setProperty('--white-row', String(rows + 2));
  layout?.style.setProperty('--key-rows', `${rows ? `repeat(${rows}, 52px) ` : ''}minmax(52px, 1fr) minmax(88px, 1.6fr)`);
}

function markDefinedKeys() {
  for (const el of document.querySelectorAll('.key-label[data-key]')) {
    const scope = `key_${el.dataset.key}`;
    const defined = !!instanceStore.components.triggers[scope];
    el.classList.toggle('has-definition', defined);
    const color = defined && currentSectionColors.get(`trigger:${scope}`);
    el.classList.toggle('has-section-color', !!color);
    if (color) el.style.setProperty('--sec', color.css);
    else el.style.removeProperty('--sec');
    const chord = instanceStore.getTriggerAttribute(scope, 'chord');
    const mode = instanceStore.getTriggerAttribute(scope, 'mode');
    // In a key, number keys 1-8 show their step (i, ii°, III...)
    const step = keyModeStep(el.dataset.key);
    el.classList.toggle('has-definition', defined || !!step);
    const tag = step ? step.numeral : chord ? (CHORD_ABBR[chord] || chord) : (mode || '');
    if (tag) el.dataset.chord = tag;
    else delete el.dataset.chord;
    const midi = step ? step.midi : noteForKey(el.dataset.key);
    if (midi !== undefined) el.dataset.note = midiName(midi);
    el.title = step ? step.label : chord ? `chord ${chord}` : (mode ? `mode ${mode}` : '');
  }
  spreadChordKeys();
}

function midiName(midi) {
  const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
  return `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

// The most recently pressed modifier wins (Set keeps insertion order)
function currentModifierScope() {
  if (activeModifierScopes.size === 0) return null;
  return [...activeModifierScopes].at(-1);
}

// Key mode (master `key d minor`): the key in force is the last held
// section that sets one (a key, pad or held note's section), else master's
function activeMusicalKey() {
  const held = [...activeModifierScopes];
  for (const { midiNote } of heldNotes.values()) {
    const name = midiName(midiNote);
    held.push(`note_${name.replace(/-?\d+$/, '')}`, `note_${name}`);
  }
  return currentKey((scope, attr) => instanceStore.getTriggerAttribute(scope, attr), held);
}

// In a key, number keys 1-8 play the key's chords (8 is V7), unless their
// own section sets a chord or a key; the section's other lines still apply
function keyModeStep(key) {
  const digit = Number(key);
  if (!/^[1-8]$/.test(key)) return null;
  const scope = `key_${key}`;
  const own = (attr) => instanceStore.getTriggerAttribute(scope, attr);
  if ((own('chord') && own('chord') !== 'none') || own('key')) return null;
  return keyModeNote(activeMusicalKey(), digit, octaveShift);
}

// A chord key (key scope with chord or play) changes what held notes sound:
// re-voice them so pressing it acts immediately, like a chord instrument
// where one hand picks the chord and the other the root. Lifting it
// changes nothing: the chord latches for the life of the note
function isChordKey(key) {
  return isChordScope(`key_${key}`);
}

function revoiceHeldNotes() {
  for (const [inputId, { midiNote, velocity, instrument, chord }] of [...heldNotes]) {
    startNote(inputId, midiNote, { velocity, instrument, chord, revoice: true });
  }
}

// Keyboard to MIDI note mapping - chromatic layout starting from C3
const keyToNote = {
  'z': 48,  'x': 49,  'c': 50,  'v': 51,  'b': 52,  'n': 53,  'm': 54,  ',': 55,  '.': 56,  '/': 57,
  'a': 58,  's': 59,  'd': 60,  'f': 61,  'g': 62,  'h': 63,  'j': 64,  'k': 65,  'l': 66,  ';': 67,
  'q': 68,  'w': 69,  'e': 70,  'r': 71,  't': 72,  'y': 73,  'u': 74,  'i': 75,  'o': 76,  'p': 77,
  '1': 78,  '2': 79,  '3': 80,  '4': 81,  '5': 82,  '6': 83,  '7': 84,  '8': 85,  '9': 86,  '0': 87
};

// Octave shift for the computer keyboard (and the phone's one octave):
// - and = (or the ‹ › on the strip) move every key by an octave. Notes
// already held keep their pitch; their key-up still releases them.
let octaveShift = 0;
function noteForKey(key) {
  return shiftedNote(keyToNote[key], octaveShift);
}
function shiftOctave(delta) {
  const next = stepOctave(octaveShift, delta);
  if (next === octaveShift) return false;
  octaveShift = next;
  showOctave();
  markDefinedKeys();
  return true;
}
function showOctave() {
  const value = document.getElementById('octave-value');
  if (value) value.textContent = octaveLabel(octaveShift);
  const down = document.getElementById('octave-down');
  const up = document.getElementById('octave-up');
  if (down) down.disabled = stepOctave(octaveShift, -1) === octaveShift;
  if (up) up.disabled = stepOctave(octaveShift, 1) === octaveShift;
}
document.addEventListener('click', (e) => {
  const button = e.target.closest?.('#octave-down, #octave-up');
  if (button) shiftOctave(button.id === 'octave-up' ? 1 : -1);
});
window.hotmixOctave = { shift: shiftOctave, get: () => octaveShift }; // e2e handle

document.addEventListener('click', (e) => {
  if (e.target.id === 'virtual-keyboard' || e.target.closest('#virtual-keyboard')) {
    const keyboard = document.getElementById('virtual-keyboard');
    if (keyboard) keyboard.focus();
  }
});

let nextVoiceInk = 0;

// Shared by physical keys and pointer taps on the on-screen keys
function pressKey(key) {
  if (!audioEngine || activeKeys.has(key)) return false;
  const midiNote = noteForKey(key);
  if (midiNote === undefined) return false;

  activeKeys.add(key);
  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) {
    // Each key pressed takes the next of the three inks (the ruled look
    // shows it as a bar under the key)
    keyElement.dataset.voice = String(nextVoiceInk++ % 3);
    keyElement.classList.add('active');
  }

  const keyScope = `key_${key}`;
  const step = keyModeStep(key);
  if (step) {
    const section = instanceStore.components.triggers[keyScope] ? keyScope : currentModifierScope();
    startNote(`kb-${key}`, step.midi, { velocity: 127, chord: step.chord, keyScope: section });
    return true;
  }

  // A key with trigger definitions is a modifier: it plays no note but
  // its actions apply to notes played while it is held, and the variables
  // it sets apply to everything sounding until it is let go
  const isModifier = instanceStore.collectActions(keyScope).length > 0 || isChordKey(key)
    || instanceStore.holdsSettings(keyScope) || !!instanceStore.getTriggerAttribute(keyScope, 'key')
    || instanceStore.hasTaps(keyScope);
  if (isModifier) {
    holdModifier(keyScope, true);
    return true;
  }

  startNote(`kb-${key}`, midiNote, { velocity: 127 });
  return true;
}

function releaseKey(key, tap) {
  if (!audioEngine || keyToNote[key] === undefined) return;
  activeKeys.delete(key);

  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) keyElement.classList.remove('active');

  if (activeModifierScopes.has(`key_${key}`)) {
    holdModifier(`key_${key}`, false);
    return;
  }

  stopNote(`kb-${key}`, tap);
}

// Keys are tracked by physical key (e.code): with Shift held, or Shift
// released before the letter, the key-up still matches its key-down
const CODE_KEYS = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Minus: '-', Equal: '=' };
function keyOfEvent(e) {
  const code = e.code || '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (CODE_KEYS[code]) return CODE_KEYS[code];
  return (e.key || '').toLowerCase();
}

// A fresh tab has nothing focused: a playing key there goes to the
// keyboard, so the first sound is one key press away
document.addEventListener('keydown', (e) => {
  if (e.target !== document.body || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (keyToNote[keyOfEvent(e)] === undefined) return;
  document.getElementById('virtual-keyboard')?.focus();
}, true);

document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'virtual-keyboard' && !(e.target === document.body && document.activeElement?.id === 'virtual-keyboard')) return;
  // Esc leaves the keyboard for the editor (blurring stops held notes)
  if (e.key === 'Escape' && !e.repeat) {
    e.preventDefault();
    e.stopPropagation();
    if (editorView) editorView.focus();
    else e.target.blur();
    return;
  }
  // Browser shortcuts (Cmd+R, Ctrl+S...) are not notes: a Mac sends no
  // key-up while Cmd is held, so the note would stick
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const octave = OCTAVE_KEYS[keyOfEvent(e)];
  if (octave) {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) shiftOctave(octave);
    return;
  }
  if (pressKey(keyOfEvent(e))) {
    e.preventDefault();
    e.stopPropagation();
  }
});

document.addEventListener('keyup', (e) => {
  const key = keyOfEvent(e);
  if (e.target.id !== 'virtual-keyboard' || keyToNote[key] === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  releaseKey(key);
});

// Click/touch playing: pointer down on a key plays it until release
const pointerKeys = new Map(); // pointerId -> { key, locked, readyAt }

// The first strike can spend longer than the minimum gate preparing a
// patch. Count from when the host can actually send the start command.
function pointerStrike(play) {
  const locked = audioContext && audioContext.state !== 'running';
  play();
  return { locked, readyAt: audioContext?.currentTime ?? 0 };
}

document.addEventListener('pointerdown', (e) => {
  const keyElement = e.target.closest('.key-label');
  if (!keyElement || !keyElement.dataset.key) return;
  e.preventDefault();
  const keyboard = document.getElementById('virtual-keyboard');
  if (keyboard) keyboard.focus();
  const key = keyElement.dataset.key;
  pointerKeys.set(e.pointerId, { key, ...pointerStrike(() => pressKey(key)) });
});

// The phone's hear strip (shape mode): hold for c4 on the instrument
{
  const strip = document.getElementById('hear-strip');
  const HEAR = 'hear-strip';
  let strike;
  strip?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { strip.setPointerCapture(e.pointerId); } catch { /* a pointer the page did not see start */ }
    strip.classList.add('active');
    if (audioContext && audioContext.state !== 'running') audioContext.resume().catch(() => {});
    strike = pointerStrike(() => startNote(HEAR, 60));
  });
  for (const type of ['pointerup', 'pointercancel']) {
    strip?.addEventListener(type, () => {
      strip.classList.remove('active');
      stopNote(HEAR, type === 'pointerup' ? strike : null);
      strike = null;
    });
  }
}

document.addEventListener('pointerup', (e) => {
  const strike = pointerKeys.get(e.pointerId);
  if (!strike) return;
  pointerKeys.delete(e.pointerId);
  if (strike.locked) audioContext.resume().catch(() => {});
  releaseKey(strike.key, strike);
});

// Any tap or click lets the audio start (a phone allows it on touch end)
for (const type of ['pointerup', 'touchend', 'keydown']) {
  document.addEventListener(type, () => {
    if (audioContext && audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  }, { capture: true, passive: true });
}

document.addEventListener('pointercancel', (e) => {
  const strike = pointerKeys.get(e.pointerId);
  if (!strike) return;
  pointerKeys.delete(e.pointerId);
  releaseKey(strike.key);
});

// Leaving the playing keyboard releases the computer-keyboard notes only:
// MIDI notes and pedal-held notes play on while you reach for a slider
document.addEventListener('blur', (e) => {
  if (e.target.id === 'virtual-keyboard' && audioEngine) {
    for (const inputId of [...noteHandles.keys()]) {
      if (inputId.startsWith('kb-')) stopNote(inputId);
    }
    activeKeys.forEach(key => {
      const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
      if (keyElement) keyElement.classList.remove('active');
    });
    activeKeys.clear();
    // (computer keys only: a MIDI key section, `key c1`, ends in a digit
    // and stays held, like the MIDI notes)
    for (const scope of [...activeModifierScopes]) {
      if (scope.startsWith('key_') && !MIDI_KEY_SCOPE.test(scope)) activeModifierScopes.delete(scope);
    }
  }
}, true);

// ============================================================================
// EDITOR INTEGRATION
// ============================================================================

let cursorSyncTimer = null;

function onDocChanged(update) {
  sequencer?.changed();
  scheduleStatus();
  const fromPanel = update.transactions.some(tr => tr.annotation(uiEditAnnotation));
  if (fromPanel) {
    // Value edit from a panel control: update store + audio immediately,
    // never rebuild the panel (the control being dragged must survive)
    syncStoreFromText();
  } else {
    scheduleSync();
  }
}

function onCursorLine(lineNumber, update) {
  palette?.refresh();
  const fromPanel = update.transactions.some(tr => tr.annotation(uiEditAnnotation));
  if (fromPanel) return;
  if (update.docChanged) return; // scheduleSync's full sync rebuilds the panel
  sequencer?.select(lineNumber);

  // Don't regenerate the panel out from under an active control
  const activeEl = document.activeElement;
  if (activeEl && (activeEl.type === 'range' || activeEl.tagName === 'INPUT')) return;

  if (cursorSyncTimer) clearTimeout(cursorSyncTimer);
  cursorSyncTimer = setTimeout(() => {
    cursorSyncTimer = null;
    updateFocusedPanel();
  }, 100);
}

function focusVirtualKeyboard() {
  const keyboard = document.getElementById('virtual-keyboard');
  if (keyboard) keyboard.focus();
  return true;
}

// ============================================================================
// RECORDING (master output -> compressed file or WAV, src/recording.js)
// ============================================================================

let recording = null; // { take, pcm, started, clock }

async function startRecording() {
  if (recording) {
    flashStatus('already recording');
    return;
  }
  if (!audioEngine?.recordDestination || typeof MediaRecorder !== 'function') {
    flashStatus('this browser can\'t record', 3500);
    return;
  }
  audioContext.resume?.().catch(() => {});
  const take = startTake(new MediaRecorder(audioEngine.recordDestination.stream));
  recording = { take, pcm: null, started: performance.now(), clock: null };
  const current = recording;
  startPcmCapture(audioContext, audioEngine.masterGain).then((pcm) => {
    if (recording === current) current.pcm = pcm;
    else return pcm?.stop({ discard: true }); // stopped before the capture was ready
  }).catch(() => {});
  const tick = () => holdStatus(`recording ${formatElapsed(performance.now() - current.started)}`, {
    label: 'stop', run: () => askRecordingFormat(),
  });
  tick();
  recording.clock = setInterval(tick, 500);
}

/** The stop button: compressed or WAV (Esc keeps recording) */
function askRecordingFormat() {
  if (!recording) return;
  const ext = recordingExtension(recording.take.mimeType);
  chooseInPalette('Stop recording and save as', [
    { name: `Compressed (.${ext})`, description: 'A small file, for listening and sending', run: () => stopRecording('compressed') },
    { name: 'WAV', description: 'Full quality, for editing in another app (a larger file)', run: () => stopRecording('wav') },
  ]);
}

async function stopRecording(format = 'compressed') {
  if (!recording) {
    flashStatus('not recording');
    return;
  }
  const { take, pcm, clock } = recording;
  recording = null;
  clearInterval(clock);
  clearHeldStatus();
  const stem = recordingStem();
  const file = await take.stop(format, pcm);
  if (!file) {
    flashStatus('no audio captured', 3500);
    return;
  }
  const ext = recordingExtension(file.type);
  downloadBlob(file, `${stem}.${ext}`);
  if (format === 'wav' && ext !== 'wav') flashStatus(`WAV unavailable · saved .${ext}`, 3500);
  else flashStatus('recording saved');
}

// ============================================================================
// INSTRUMENT LIBRARY (fast save and switch) + STARTERS
// ============================================================================
// "Save Instrument" (Mod-s) stores the document under a name; "Open
// Instrument: <name>" switches. Switching away saves the current named
// instrument first, so flipping between instruments never loses edits.

const library = createLibrary();
let paletteCommands = null; // the palette's live list; instrument entries are refreshed in place

// A file opened from disk shows its name until it is saved under one
let fileName = null;

function showInstrumentName() {
  const name = library.current() || fileName;
  document.title = name ? `${name} · HOT MIX` : 'HOT MIX';
  refreshStatus();
}

// Unsaved: a named instrument whose text differs from its saved copy, or
// unnamed work that isn't just the seed or a starter
function refreshStatus() {
  const name = library.current();
  const text = getDocumentText();
  const dirty = name && library.has(name)
    ? library.get(name) !== text
    : text.trim() !== '' && !replaceableTexts().includes(text);
  setInstrumentStatus(name || fileName || studyTitle(text), dirty);
}

let statusTimer = null;
function scheduleStatus() {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(refreshStatus, 200);
}

// Replacing the document starts a fresh undo history: the change isn't
// recorded, and CodeMirror drops history it can't map through a whole-
// document replacement. (Otherwise Cmd-Z after a switch brings back the
// last instrument's text under the new one's name.)
function replaceDocument(view, text) {
  stopAllNotes();
  sequencer?.reset();
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    annotations: Transaction.addToHistory.of(false),
  });
  selectStarter(text);
}

function saveInstrument(view, { askName = false } = {}) {
  const current = library.current();
  if (!askName && current) {
    storeInstrument(view, current);
    return true;
  }
  // Naming happens in the palette. A name that's already taken (by
  // another instrument) asks once more before it is replaced.
  let replacing = null;
  askInPalette({
    prompt: askName ? 'Save a copy as' : 'Save instrument as',
    value: current || fileName || '',
    placeholder: 'a name for this instrument',
    hint: 'Enter saves · Esc cancels',
    onSubmit: (text) => {
      const name = text.trim();
      if (!name) return 'Type a name first.';
      if (library.has(name) && name !== current && replacing !== name) {
        replacing = name;
        return `"${name}" is already saved. Enter again to replace it.`;
      }
      storeInstrument(view, name);
    },
  });
  return true;
}

function storeInstrument(view, name) {
  if (!library.save(name, view.state.doc.toString())) {
    showNotice(`Couldn't save "${name}": the browser's storage refused it.`);
    return;
  }
  library.setCurrent(name);
  fileName = null;
  showInstrumentName();
  refreshInstrumentCommands();
  flashStatus('saved');
}

// A featured starter can suggest the register of the on-screen keys.
// MIDI and the notes in the score keep their pitches. Revisit this only
// when opening a document, so editing a knob cannot reset the octave.
function selectStarter(text) {
  const index = PRESETS.findIndex(p => p.doc === text);
  const preset = PRESETS[index];
  if (Number.isInteger(preset?.keyboardOctave)) {
    shiftOctave(preset.keyboardOctave - octaveShift);
  }
  const row = document.getElementById('player-starters');
  if (!row) return;
  row.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const button = row.children[index];
  if (!button) return;
  button.setAttribute('aria-current', 'true');
  if (!row.hidden) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// Text that is never worth keeping: it can be opened again any time
const replaceableTexts = () => [SEED_DOCUMENT, ...PRESETS.map(p => p.doc)];

/**
 * Put another document in the editor without losing the one there: a
 * named instrument is saved first; unnamed work is kept in the library as
 * "untitled, <date>". Says so under the editor, with one click back.
 * `name` is the instrument being opened (null for a share link, starter or
 * the seed). `opened` describes it for the notice.
 */
function switchTo(view, name, text, { opened = null } = {}) {
  const prevName = library.current();
  const prevText = view.state.doc.toString();
  if (prevText === text && prevName === name) return true;

  let kept = null;
  if (prevName && library.has(prevName)) {
    library.save(prevName, prevText);
    kept = { name: prevName, named: true, created: false };
  } else {
    const result = library.keepUnnamed(prevText, { skip: replaceableTexts() });
    if (result?.failed) {
      showNotice('Your work couldn\'t be kept (the browser\'s storage is full), so it was not replaced. Save or copy it first.');
      return true;
    }
    if (result) kept = { ...result, named: false };
  }

  library.setCurrent(name);
  fileName = null;
  replaceDocument(view, text);
  sayMissingSamples(text);
  showInstrumentName();
  refreshInstrumentCommands();

  const parts = [];
  if (opened) parts.push(`Opened ${opened}.`);
  if (kept && !kept.named) parts.push(`Yours is kept as "${kept.name}".`);
  if (parts.length && kept) {
    showNotice(parts.join(' '), { actions: [{ label: 'go back', run: () => goBack(view, kept, text) }] });
  } else if (parts.length) {
    hideNotice();
    flashStatus(studyTitle(text) ?? `opened ${opened}`, 3000);
  } else {
    hideNotice();
  }
  return true;
}

// A document naming sounds this browser hasn't got (a shared link carries
// the text only): say so, and how to hear them
function sayMissingSamples(text) {
  if (!usesSamples(text)) return;
  restoreSamples().then(() => {
    const missing = missingSamples(text);
    if (!missing.length) return;
    const names = missing.map(m => `"${m.replace(/\s*#[0-9a-f]+$/i, '')}"`).join(', ');
    flashStatus(`the sound ${names} isn't included: drop the same file on the page to hear it`, 8000);
  });
}

// A sound file dropped on the page: kept in this browser and written into
// the document as a sample (or, if the document already names it, it can
// now be heard)
async function addSampleFile(file) {
  if (!editorView) return;
  const before = missingSamples(editorView.state.doc.toString()).length;
  let added;
  try {
    added = await importAudioFile(file);
  } catch (e) {
    console.warn('Sample unreadable:', e);
    flashStatus(`"${file.name}" couldn't be read as sound`, 4000);
    return;
  }
  const text = editorView.state.doc.toString();
  if (missingSamples(text).length < before) {
    flashStatus(`"${added.name}" is in this browser now`, 4000);
    return;
  }
  const taken = (n) => instanceStore.nameRegistry?.has?.(n) || new RegExp(`^\\S+[ \\t]+${n}[ \\t]*$`, 'm').test(text);
  const name = sampleNameFor(added.name, taken);
  const place = insertBlockAt(text, Infinity, sampleBlock(name, added.name, added.id));
  editorView.dispatch({ changes: { from: place.from, insert: place.insert }, selection: { anchor: place.caret }, scrollIntoView: true });
  flashStatus(`added "${added.name}" as sample ${name}: c4 plays it as recorded`, 5000);
}

// One click back to the work a switch replaced. The document it replaced
// is kept in turn only if it was changed since it was opened.
function goBack(view, kept, openedText) {
  const text = library.get(kept.name);
  if (text === null) return;
  const nowText = view.state.doc.toString();
  const nowName = library.current();
  if (nowName && library.has(nowName)) library.save(nowName, nowText);
  else if (nowText !== openedText) library.keepUnnamed(nowText, { skip: replaceableTexts() });

  if (kept.named) {
    library.setCurrent(kept.name);
  } else {
    library.setCurrent(null);
    if (kept.created) library.remove(kept.name); // back to exactly where it was
  }
  fileName = null;
  replaceDocument(view, text);
  showInstrumentName();
  refreshInstrumentCommands();
}

// A `#doc=` link: open it as its own unnamed instrument and take it out of
// the address bar, so a reload or a later save can't bring it back over
// the user's work
async function openShareLink(view, layout) {
  // Short links opt into the same keep-before-switch path as the starter menu.
  const preset = PRESETS.find(p => p.id && location.hash === '#play=' + p.id);
  if (preset) {
    if (document.documentElement.dataset.layout === 'player') layout.showMode('play');
    history.replaceState(null, '', location.pathname + location.search);
    switchTo(view, null, preset.doc, { opened: `the ${preset.name} starter` });
    return;
  }
  const payload = sharePayload(location.hash);
  if (payload === null) return;
  history.replaceState(null, '', location.pathname + location.search);
  let text = null;
  try {
    text = await decodeShare(payload);
  } catch (e) {
    console.warn('Share link unreadable:', e);
  }
  if (!text || !text.trim()) {
    showNotice('That share link couldn\'t be read (it may have been cut short). Your work is unchanged.');
    return;
  }
  switchTo(view, null, text, { opened: 'a shared instrument' });
}

function refreshInstrumentCommands() {
  if (!paletteCommands) return;
  for (let i = paletteCommands.length - 1; i >= 0; i--) {
    if (paletteCommands[i].instrument) paletteCommands.splice(i, 1);
  }
  for (const name of library.names()) {
    paletteCommands.push({
      instrument: true,
      name: `Open Instrument: ${name}`,
      description: 'Switch to this saved instrument (the current one is saved first)',
      run: (view) => switchTo(view, name, library.get(name) ?? ''),
    });
    paletteCommands.push({
      instrument: true,
      name: `Delete Instrument: ${name}`,
      description: 'Remove this instrument from the library (the open document stays)',
      run: () => chooseInPalette(`Delete "${name}"?`, [
        {
          name: `Delete "${name}"`,
          description: 'Remove it from your library (this can\'t be undone)',
          run: () => {
            library.remove(name);
            showInstrumentName();
            refreshInstrumentCommands();
            flashStatus('deleted');
          },
        },
        { name: 'Keep it', description: 'Leave the library as it is', run: () => {} },
      ]),
    });
  }
}

// ============================================================================
// FILES (save to and open from a .mix file; src/instrument-file.js)
// ============================================================================

function saveToFile(view) {
  const name = library.current() || fileName;
  const file = fileNameFor(name);
  downloadBlob(new Blob([view.state.doc.toString()], { type: 'text/plain' }), file);
  flashStatus(`downloaded ${file}`);
  return true;
}

async function openFile(file) {
  if (!editorView || !file) return;
  const result = await readInstrumentFile(file);
  if (result.error) {
    flashStatus(result.error, 4000);
    return;
  }
  switchTo(editorView, null, result.text, { opened: `"${file.name}"` });
  fileName = nameFromFileName(file.name);
  showInstrumentName();
}

function chooseFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `${MIX_FILE_EXTENSION},${OLD_FILE_EXTENSION},.txt,text/plain`;
  input.addEventListener('change', () => openFile(input.files?.[0]));
  input.click();
}

// Drop a file anywhere on the page to open it (capture: the editor would
// otherwise paste its text in at the drop point)
function wireFileDrop() {
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let depth = 0;
  const root = document.documentElement;
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth++;
    root.classList.add('file-over');
  }, true);
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) root.classList.remove('file-over');
  }, true);
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  }, true);
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    root.classList.remove('file-over');
    const file = e.dataTransfer.files?.[0];
    if (isAudioFile(file)) addSampleFile(file);
    else openFile(file);
  }, true);
}

function libraryCommands() {
  return [
    {
      name: 'Save Instrument',
      description: 'Save this document to your instrument library (Cmd/Ctrl-S)',
      run: (view) => saveInstrument(view),
    },
    {
      name: 'Save Instrument As…',
      description: 'Save a copy under a new name',
      run: (view) => saveInstrument(view, { askName: true }),
    },
    {
      name: 'Save to File',
      description: `Download this instrument as a ${MIX_FILE_EXTENSION} file (plain text)`,
      run: (view) => saveToFile(view),
    },
    {
      name: 'Open File…',
      description: `Open a ${MIX_FILE_EXTENSION} file (or drop one on the page; drop a sound file to add it as a sample)`,
      run: () => chooseFile(),
    },
    ...PRESETS.map(preset => ({
      name: `Open Starter: ${preset.name}`,
      description: preset.description,
      run: (view) => switchTo(view, null, preset.doc, { opened: `the ${preset.name} starter` }),
    })),
  ];
}

// ============================================================================
// LAYOUT PREFERENCES (top bar on/off, open sheet vs ruled panes)
// ============================================================================

const LAYOUT_KEY = 'hotmix.layout';
const layout = { topbar: true, sheet: 'open' };

function loadLayout() {
  try { Object.assign(layout, JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}')); } catch (e) { /* defaults */ }
  applyLayout();
}

function applyLayout() {
  const root = document.documentElement;
  root.dataset.topbar = layout.topbar ? 'on' : 'off';
  root.dataset.sheet = layout.sheet === 'ruled' ? 'ruled' : 'open';
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) { /* best-effort */ }
  // Canvas sizes follow their boxes
  window.dispatchEvent(new Event('resize'));
}

function layoutCommands() {
  return [
    {
      name: 'Toggle Top Bar',
      description: 'Show or hide the bar with the wordmark and links (the pane headers come back when it is hidden)',
      run: () => { layout.topbar = !layout.topbar; applyLayout(); },
    },
    {
      name: 'Toggle Ruled Panes',
      description: 'Switch between one open sheet and three panes divided by rules',
      run: () => { layout.sheet = layout.sheet === 'ruled' ? 'open' : 'ruled'; applyLayout(); },
    },
  ];
}

/** The new / classic engine switch beside "playing", for hearing the difference */
function wireEngineSwitch() {
  const button = document.getElementById('engine-switch');
  if (!button) return;
  const show = () => {
    const chosen = chosenEngine();
    button.textContent = `${chosen} engine`;
    button.setAttribute('aria-pressed', String(chosen !== 'classic'));
  };
  // Between the default (the synth) and classic; ?engine=new also goes to classic
  button.addEventListener('click', () => {
    chooseEngine(chosenEngine() === 'classic' ? DEFAULT_ENGINE : 'classic');
  });
  onEngineChange(show);
  show();
}

function wireTopBar() {
  const actions = {
    loop: () => sequencer.open(),
    share: () => copyShareLink(),
    starters: () => openPalette('Open Starter'),
    commands: () => openPalette(),
    themes: () => openPalette('Theme:'),
    help: () => toggleHelp(),
    claude: () => document.getElementById('claude-fab')?.click(),
    night: () => setNight(!nightOn()),
  };
  // The button names where it takes you: "night" by day, "day" by night
  const nightButton = document.querySelector('.topbar-links [data-action="night"]');
  const labelNight = () => { if (nightButton) nightButton.textContent = nightOn() ? 'day' : 'night'; };
  labelNight();
  onThemeApplied(labelNight);
  document.querySelector('.topbar-links')?.addEventListener('click', (e) => {
    const action = e.target.closest('button')?.dataset.action;
    if (actions[action]) actions[action]();
  });
  document.getElementById('wordmark')?.addEventListener('click', toggleHelp);
  document.getElementById('logo')?.addEventListener('click', toggleHelp);
}

function createAppEditor(initialDoc) {
  const host = document.getElementById('parameters');

  const appCommands = [
    {
      name: 'New Loop',
      description: 'Add a loop to this instrument or find its existing score',
      run: () => sequencer.open(),
    },
    {
      name: 'Play or Stop Loop',
      description: 'Space when the keyboard is focused',
      run: () => sequencer.toggle(),
    },
    {
      name: 'Night',
      description: 'Switch between day and night (light ink on dark paper)',
      run: () => setNight(!nightOn()),
    },
    {
      name: 'Help',
      description: 'Readme: what HOT MIX is, how it works, shortcuts',
      run: () => toggleHelp(),
    },
    {
      name: 'Reset to Seed Document',
      description: 'Discard the saved document and restore the built-in example',
      run: (view) => {
        try {
          localStorage.removeItem(DOC_STORAGE_KEY);
        } catch (e) {
          // Storage denied — still rebuild from seed
        }
        switchTo(view, null, SEED_DOCUMENT, { opened: 'the seed document' });
      },
    },
    {
      name: 'Format Document',
      description: 'Tidy indentation, spacing and blank lines (Shift + Alt + F)',
      run: (view) => formatDocumentCommand(view),
    },
    {
      name: 'Copy Share Link',
      description: 'Copy a URL that opens this exact instrument',
      run: () => copyShareLink(),
    },
    {
      name: 'Controller',
      description: 'Draw your MIDI controller; click a knob, pad or key to map it',
      run: () => toggleController(),
    },
    {
      name: 'Syntax Cheatsheet',
      description: 'Show the language reference (generated from the schemas)',
      run: () => toggleCheatsheet(),
    },
    {
      name: 'Start Recording',
      description: 'Record what you play (the top bar shows the time; stop to download)',
      run: () => startRecording(),
    },
    {
      name: 'Stop Recording & Download',
      description: 'Finish recording and download a compressed audio file',
      run: () => stopRecording('compressed'),
    },
    {
      name: 'Stop Recording & Download WAV',
      description: 'Finish recording and download full-quality WAV',
      run: () => stopRecording('wav'),
    },
    {
      name: 'Connect MIDI',
      description: 'Play from a MIDI keyboard or controller (the browser asks first)',
      run: () => connectMIDI(),
    },
    {
      name: 'Increase Text Size',
      description: 'Make the editor text larger',
      run: (view) => changeFontSize(view, 1),
    },
    {
      name: 'Decrease Text Size',
      description: 'Make the editor text smaller',
      run: (view) => changeFontSize(view, -1),
    },
    {
      name: 'Increase Line Spacing',
      description: 'Add vertical space between lines',
      run: (view) => changeLineHeight(view, 0.1),
    },
    {
      name: 'Decrease Line Spacing',
      description: 'Reduce vertical space between lines',
      run: (view) => changeLineHeight(view, -0.1),
    },
  ];

  setSectionColorSource(() => currentSectionColors);
  paletteCommands = buildCommands([...appCommands, ...libraryCommands(), ...themeCommands(), ...layoutCommands()]);
  refreshInstrumentCommands();
  showInstrumentName();
  const paletteKeymap = setupPalette(() => editorView, paletteCommands);

  editorView = createEditor({
    parent: host,
    doc: initialDoc,
    onDocChanged,
    onCursorLine,
    dark: themeIsDark(currentTheme()),
    extensions: [
      hotmixDiagnostics(() => lastParseResult),
      sectionColorHighlight(() => lastParseResult, () => currentSectionColors),
      variableLinks,
    ],
    extraKeymap: [
      ...paletteKeymap,
      ...makeIncrementKeymap(getSourceMap),
      { key: 'Mod-k', run: focusVirtualKeyboard },
      { key: 'Shift-Alt-f', run: formatDocumentCommand, preventDefault: true },
      { key: 'F12', run: goToDefinitionCommand },
      { key: 'Mod-s', run: (view) => saveInstrument(view), preventDefault: true },
      { key: 'Mod-=', run: (view) => { changeFontSize(view, 1); return true; } },
      { key: 'Mod--', run: (view) => { changeFontSize(view, -1); return true; } },
      { key: 'Mod-]', run: (view) => { changeLineHeight(view, 0.1); return true; } },
      { key: 'Mod-[', run: (view) => { changeLineHeight(view, -0.1); return true; } },
    ],
  });

  onThemeApplied((theme) => { if (editorView) setEditorDark(editorView, themeIsDark(theme)); });

  return editorView;
}

// ============================================================================
// STARTUP
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  try {
    // Saved theme (or ?theme=<id> for this visit); see src/ui/themes.js
    initTheme();
    mountWordmarks();
    loadLayout();

    audioContext = new (window.AudioContext || window.webkitAudioContext)();

    initializeNewArchitecture();
    // HOT MIX's own processing loads alongside; until it's in (or where the
    // browser can't run it) the classic engine plays
    loadNewEngine(audioContext, workletUrl);
    wireEngineSwitch();

    // Visualizer connects to the engine's persistent master gain
    visualizer = initializeVisualizer(audioEngine);

    // The saved document, else the seed. A share link then opens over it
    // as its own instrument, keeping the saved work in the library
    const saved = loadSavedDocument();
    createAppEditor(saved ?? PRESETS.find(p => p.initial)?.doc ?? SEED_DOCUMENT);
    // The sounds this browser keeps, decoded for sample components
    restoreSamples();
    sayMissingSamples(getDocumentText());
    sequencer = createSequencer({
      engine: audioEngine, view: editorView, flush: flushSync, updateDisplay: updateNoteDisplay,
    });
    window.hotmixEditor = editorView; // debug/e2e handle
    // e2e handle: feed MIDI bytes and devices as a controller would
    window.hotmixMIDI = { message: (data, port) => handleMIDIMessage({ data }, port), bind: bindMIDIInputs };
    setupController({
      getView: () => editorView,
      getStore: () => instanceStore,
      getSourceMap: () => lastParseResult?.sourceMap || null,
      getColors: () => currentSectionColors,
      setInputOn: setMIDIInputOn,
    });

    // First parse + panel + audio configuration
    syncUIFromText();
    refreshStatus();

    // Claude panel (dev server only — hides itself in production builds)
    document.getElementById('help-trigger')?.addEventListener('click', toggleHelp);
    wireTopBar();
    wireFileDrop();
    connectMIDIIfAllowed();
    mediaSession = setupMediaSession({
      getContext: () => audioContext,
      isSounding: () => (audioEngine?.activeVoiceInfo().length ?? 0) > 0 || !!sequencer?.running,
      getName: () => library.current() || fileName,
      stop: stopAllNotes,
    });
    const layout = initLayout({
      starters: PRESETS.map(preset => ({
        name: preset.name,
        description: preset.description,
        run: () => switchTo(editorView, null, preset.doc, { opened: `the ${preset.name} starter` }),
      })),
      onStop: stopAllNotes,
    });
    selectStarter(getDocumentText());
    showOctave();

    initClaudePanel({ getDoc: getDocumentText, setDoc: setDocumentText });

    // A link pasted into a tab that already has HOT MIX open
    openShareLink(editorView, layout);
    window.addEventListener('hashchange', () => openShareLink(editorView, layout));
  } catch (error) {
    console.error('Error during initialization:', error);
  }
});
