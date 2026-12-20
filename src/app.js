/**
 * Clarity — application shell.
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
import { loadNewEngine, chosenEngine, chooseEngine, onEngineChange } from './engine/dsp/next.js';
import workletUrl from './engine/dsp/worklet.js?worker&url';
import { PRESETS } from './presets.js';
import { initLayout } from './ui/layout.js';
import { stepOctave, shiftedNote, octaveLabel, OCTAVE_KEYS } from './ui/octave.js';
import { createLibrary } from './instruments.js';
import { encodeShare, decodeShare, sharePayload } from './share.js';
import { showNotice, hideNotice } from './ui/notice.js';
import { writeBackQuery, writeBackLine, writeBackChange, insertionPoint, formatWriteBackValue } from './ui/write-back.js';
import { createEditor, uiEditAnnotation, setEditorDark } from './editor/editor.js';
import { makeIncrementKeymap } from './editor/increment.js';
import { mergeUpdate } from './editor/doc-merge.js';
import { buildCommands, setupPalette, openPalette, setSectionColorSource } from './editor/palette.js';
import { formatDocumentCommand } from './editor/format.js';
import { clarityDiagnostics } from './editor/diagnostics.js';
import { changeFontSize, changeLineHeight } from './editor/appearance.js';
import { toggleCheatsheet } from './ui/cheatsheet.js';
import { toggleHelp } from './ui/help.js';
import { initClaudePanel } from './ui/claude-panel.js';
import { readoutHTML } from './ui/readout.js';
import { initTheme, themeCommands, themeIsDark, currentTheme, onThemeApplied } from './ui/themes.js';
import { mountWordmarks } from './ui/wordmark.js';
import { sectionColors } from './ui/section-colors.js';
import { sectionColorHighlight, refreshSectionColors } from './editor/section-colors.js';
import { initFilter, applyFilter } from './ui/filter.js';
import { variableLinks, goToVariable, goToDefinitionCommand } from './editor/variable-links.js';
import { createSequencer } from './ui/sequencer.js';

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

const DOC_STORAGE_KEY = 'clarity.doc';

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
    showNotice('Share link copied.', { timeout: 3000 });
  } catch (e) {
    // Clipboard denied — show the link so it can be copied manually
    window.prompt('Copy this share link:', url);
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
    uiGenerator.generateUI(container, { showKeys: kind !== 'loop' && kind !== 'song' });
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
}, 120);

// The keyboard plays the selected track's instrument. A re-voiced note
// keeps the instrument it started with, and isn't written into the score
function startNote(inputId, midiNote, { velocity = 127, keyScope = currentModifierScope(), revoice = false, instrument } = {}) {
  if (!audioEngine) return;
  if (!revoice) {
    flushSync();
    instrument = sequencer?.instrument;
  }
  stopNote(inputId);
  heldNotes.set(inputId, { midiNote, velocity, instrument });
  noteHandles.set(inputId, audioEngine.noteOn(midiNote, { velocity, keyScope, instrument }));
  if (!revoice) sequencer?.record(midiNote, keyScope);
  updateNoteDisplay();
}

function stopNote(inputId) {
  heldNotes.delete(inputId);
  const handle = noteHandles.get(inputId);
  if (handle) {
    handle.off();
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
  noteDisplayText.innerHTML = html;
}

// ============================================================================
// MIDI INPUT
// ============================================================================

// Everything a controller like the Arturia MiniLab sends:
//   keys       note on/off with velocity
//   pads       notes on channel 10, numbered from 1 (MiniLab: notes 36-51);
//              a `pad N` section makes a pad act like a held chord key
//   knobs      CC, routed by `cc <number>` sections to a variable
//   pitch      the bend strip or wheel, scaled by master `bend`
//   mod strip  CC 1, mappable like any knob with `cc 1`
//   pedal      CC 64 sustain holds released notes until it lifts

const PAD_CHANNEL = 9; // MIDI channel 10, zero-based
const PAD_BASE_NOTE = 36; // pad 1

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
// without one just plays its note
function padScope(channel, note) {
  if (channel !== PAD_CHANNEL) return null;
  const pad = note - PAD_BASE_NOTE + 1;
  if (pad < 1 || pad > 16) return null;
  const scope = `pad_${pad}`;
  return instanceStore.components.triggers[scope] ? scope : null;
}

function isChordScope(scope) {
  const chord = instanceStore.getTriggerAttribute(scope, 'chord');
  return !!((chord && chord !== 'none') || instanceStore.getTriggerAttribute(scope, 'mode'));
}

function handleMIDIMessage(message) {
  const [status, data1 = 0, data2 = 0] = message.data;
  const kind = status & 0xf0;
  const channel = status & 0x0f;
  const noteOn = kind === 0x90 && data2 > 0;
  const noteOff = kind === 0x80 || (kind === 0x90 && data2 === 0);

  if (noteOn || noteOff) {
    const scope = padScope(channel, data1);
    if (scope) {
      if (noteOn) activeModifierScopes.add(scope);
      else activeModifierScopes.delete(scope);
      if (isChordScope(scope)) revoiceHeldNotes();
      showMIDIActivity(`pad ${data1 - PAD_BASE_NOTE + 1}`);
      return;
    }
    const inputId = `midi-${channel}-${data1}`;
    if (noteOn) {
      sustainedNotes.delete(inputId);
      startNote(inputId, data1, { velocity: data2 });
    } else {
      midiNoteOff(inputId);
    }
  } else if (kind === 0xb0) {
    handleMIDIControlChange(data1, data2);
    showMIDIActivity(`cc ${data1} · ${data2}`);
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
  const text = midiActivity ? `${midiDeviceLabel} · ${midiActivity}` : midiDeviceLabel;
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
  let padsChanged = false;
  for (const scope of [...activeModifierScopes]) {
    if (scope.startsWith('pad_')) {
      activeModifierScopes.delete(scope);
      padsChanged = padsChanged || isChordScope(scope);
    }
  }
  if (padsChanged) revoiceHeldNotes();
  if (audioEngine) audioEngine.setBend(0);
}

// Bind every input, and again whenever a device is plugged in or removed
function bindMIDIInputs(midiAccess) {
  const names = [];
  for (const input of midiAccess.inputs.values()) {
    input.onmidimessage = handleMIDIMessage;
    if (input.state !== 'disconnected') names.push(input.name);
  }
  midiDeviceLabel = names.length ? names.join(', ') : '';
  if (!names.length) midiActivity = '';
  renderMIDIStatus();
}

if (navigator.requestMIDIAccess) {
  navigator.requestMIDIAccess()
    .then((midiAccess) => {
      bindMIDIInputs(midiAccess);
      midiAccess.onstatechange = (event) => {
        const port = event && event.port;
        if (port && port.type === 'input' && port.state === 'disconnected') releaseMIDIState();
        bindMIDIInputs(midiAccess);
      };
    })
    // Refused or unavailable MIDI (the usual case without a controller, or
    // with permission declined) is not a failure: the keyboard still plays
    .catch((err) => {
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'NotSupportedError')) return;
      console.error('MIDI access failed:', err);
    });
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
    const tag = chord ? (CHORD_ABBR[chord] || chord) : (mode || '');
    if (tag) el.dataset.chord = tag;
    else delete el.dataset.chord;
    const midi = noteForKey(el.dataset.key);
    if (midi !== undefined) el.dataset.note = midiName(midi);
    el.title = chord ? `chord ${chord}` : (mode ? `mode ${mode}` : '');
  }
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

// A chord key (key scope with chord or play) changes what held notes sound:
// re-voice them so pressing or releasing it acts immediately, like a chord
// instrument where one hand picks the chord and the other the root
function isChordKey(key) {
  return isChordScope(`key_${key}`);
}

function revoiceHeldNotes() {
  for (const [inputId, { midiNote, velocity, instrument }] of [...heldNotes]) {
    startNote(inputId, midiNote, { velocity, instrument, revoice: true });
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
window.clarityOctave = { shift: shiftOctave, get: () => octaveShift }; // e2e handle

document.addEventListener('click', (e) => {
  if (e.target.id === 'virtual-keyboard' || e.target.closest('#virtual-keyboard')) {
    const keyboard = document.getElementById('virtual-keyboard');
    if (keyboard) keyboard.focus();
  }
});

// Shared by physical keys and pointer taps on the on-screen keys
function pressKey(key) {
  if (!audioEngine || activeKeys.has(key)) return false;
  const midiNote = noteForKey(key);
  if (midiNote === undefined) return false;

  activeKeys.add(key);
  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) keyElement.classList.add('active');

  // A key with trigger definitions is a modifier: it plays no note but
  // its actions apply to notes played while it is held
  const keyScope = `key_${key}`;
  const isModifier = instanceStore.collectActions(keyScope).length > 0 || isChordKey(key);
  if (isModifier) {
    activeModifierScopes.add(keyScope);
    if (isChordKey(key)) revoiceHeldNotes();
    return true;
  }

  startNote(`kb-${key}`, midiNote, { velocity: 127 });
  return true;
}

function releaseKey(key) {
  if (!audioEngine || keyToNote[key] === undefined) return;
  activeKeys.delete(key);

  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) keyElement.classList.remove('active');

  if (activeModifierScopes.has(`key_${key}`)) {
    activeModifierScopes.delete(`key_${key}`);
    if (isChordKey(key)) revoiceHeldNotes();
    return;
  }

  stopNote(`kb-${key}`);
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

document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'virtual-keyboard') return;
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
const pointerKeys = new Map(); // pointerId -> key

document.addEventListener('pointerdown', (e) => {
  const keyElement = e.target.closest('.key-label');
  if (!keyElement || !keyElement.dataset.key) return;
  e.preventDefault();
  const keyboard = document.getElementById('virtual-keyboard');
  if (keyboard) keyboard.focus();
  const key = keyElement.dataset.key;
  pointerKeys.set(e.pointerId, key);
  // A phone's first touch: browsers let audio start only when the finger
  // lifts, so remember that this note began in silence
  if (audioContext && audioContext.state !== 'running') lockedPointers.add(e.pointerId);
  pressKey(key);
});

// Pointers whose key went down before audio was allowed to start
const lockedPointers = new Set();

document.addEventListener('pointerup', (e) => {
  const key = pointerKeys.get(e.pointerId);
  if (key !== undefined) {
    pointerKeys.delete(e.pointerId);
    if (lockedPointers.delete(e.pointerId)) {
      // The lift starts the audio: let the note sound before releasing
      // it, so one tap on a phone is heard
      audioContext.resume().catch(() => {});
      setTimeout(() => { if (!pointerKeys.has(e.pointerId)) releaseKey(key); }, 350);
      return;
    }
    releaseKey(key);
  }
});

// Any tap or click lets the audio start (a phone allows it on touch end)
for (const type of ['pointerup', 'touchend', 'keydown']) {
  document.addEventListener(type, () => {
    if (audioContext && audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  }, { capture: true, passive: true });
}

document.addEventListener('pointercancel', (e) => {
  const key = pointerKeys.get(e.pointerId);
  lockedPointers.delete(e.pointerId);
  if (key !== undefined) {
    pointerKeys.delete(e.pointerId);
    releaseKey(key);
  }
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
    let chordKeyLifted = false;
    for (const scope of [...activeModifierScopes]) {
      if (scope.startsWith('key_')) {
        activeModifierScopes.delete(scope);
        chordKeyLifted = chordKeyLifted || isChordScope(scope);
      }
    }
    if (chordKeyLifted) revoiceHeldNotes();
  }
}, true);

// ============================================================================
// EDITOR INTEGRATION
// ============================================================================

let cursorSyncTimer = null;

function onDocChanged(update) {
  sequencer?.changed();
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
// RECORDING (master output -> webm download)
// ============================================================================

let recorder = null;
let recordedChunks = [];

function startRecording() {
  if (recorder || !audioEngine || !audioEngine.recordDestination) return;
  recordedChunks = [];
  recorder = new MediaRecorder(audioEngine.recordDestination.stream);
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) recordedChunks.push(e.data);
  };
  recorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: recorder.mimeType || 'audio/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clarity-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
    a.click();
    URL.revokeObjectURL(url);
    recorder = null;
    recordedChunks = [];
    document.body.classList.remove('recording');
  };
  recorder.start();
  document.body.classList.add('recording');
}

function stopRecording() {
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
  }
}

// ============================================================================
// INSTRUMENT LIBRARY (fast save and switch) + STARTERS
// ============================================================================
// "Save Instrument" (Mod-s) stores the document under a name; "Open
// Instrument: <name>" switches. Switching away saves the current named
// instrument first, so flipping between instruments never loses edits.

const library = createLibrary();
let paletteCommands = null; // the palette's live list; instrument entries are refreshed in place

function showInstrumentName() {
  const name = library.current();
  document.title = name ? `${name} · Clarity` : 'Clarity';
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
}

function saveInstrument(view, { askName = false } = {}) {
  let name = library.current();
  if (askName || !name) {
    name = window.prompt('Save instrument as:', name || '');
    if (!name || !name.trim()) return true;
    name = name.trim();
  }
  if (!library.save(name, view.state.doc.toString())) {
    showNotice(`Couldn't save "${name}": the browser's storage refused it.`);
    return true;
  }
  library.setCurrent(name);
  showInstrumentName();
  refreshInstrumentCommands();
  return true;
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
  replaceDocument(view, text);
  showInstrumentName();
  refreshInstrumentCommands();

  const parts = [];
  if (opened) parts.push(`Opened ${opened}.`);
  if (kept && !kept.named) parts.push(`Yours is kept as "${kept.name}".`);
  if (parts.length && kept) {
    showNotice(parts.join(' '), { actions: [{ label: 'go back', run: () => goBack(view, kept, text) }] });
  } else if (parts.length) {
    showNotice(parts.join(' '), { timeout: 4000 });
  } else {
    hideNotice();
  }
  return true;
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
  replaceDocument(view, text);
  showInstrumentName();
  refreshInstrumentCommands();
}

// A `#doc=` link: open it as its own unnamed instrument and take it out of
// the address bar, so a reload or a later save can't bring it back over
// the user's work
async function openShareLink(view) {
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
      run: () => {
        if (window.confirm(`Delete the saved instrument "${name}"?`)) {
          library.remove(name);
          showInstrumentName();
          refreshInstrumentCommands();
        }
      },
    });
  }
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

const LAYOUT_KEY = 'clarity.layout';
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
    const isNew = chosenEngine() === 'new';
    button.textContent = isNew ? 'new engine' : 'classic engine';
    button.setAttribute('aria-pressed', String(isNew));
  };
  button.addEventListener('click', () => {
    chooseEngine(chosenEngine() === 'new' ? 'classic' : 'new');
  });
  onEngineChange(show);
  show();
}

function wireTopBar() {
  const actions = {
    loop: () => sequencer.open(),
    share: () => copyShareLink(),
    starters: () => openPalette('Open Starter'),
    themes: () => openPalette('Theme:'),
    help: () => toggleHelp(),
    claude: () => document.getElementById('claude-fab')?.click(),
  };
  document.querySelector('.topbar-links')?.addEventListener('click', (e) => {
    const action = e.target.closest('button')?.dataset.action;
    if (actions[action]) actions[action]();
  });
  document.getElementById('wordmark')?.addEventListener('click', toggleHelp);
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
      name: 'Help',
      description: 'Readme: what Clarity is, how it works, shortcuts',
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
      name: 'Syntax Cheatsheet',
      description: 'Show the language reference (generated from the schemas)',
      run: () => toggleCheatsheet(),
    },
    {
      name: 'Start Recording',
      description: 'Record the master output (stop to download a .webm)',
      run: () => startRecording(),
    },
    {
      name: 'Stop Recording & Download',
      description: 'Finish recording and download the audio file',
      run: () => stopRecording(),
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
      clarityDiagnostics(() => lastParseResult),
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
    // Clarity's own processing loads alongside; until it's in (or where the
    // browser can't run it) the classic engine plays
    loadNewEngine(audioContext, workletUrl);
    wireEngineSwitch();

    // Visualizer connects to the engine's persistent master gain
    visualizer = initializeVisualizer(audioEngine);

    // The saved document, else the seed. A share link then opens over it
    // as its own instrument, keeping the saved work in the library
    const saved = loadSavedDocument();
    createAppEditor(saved !== null ? saved : SEED_DOCUMENT);
    sequencer = createSequencer({
      engine: audioEngine, view: editorView, flush: flushSync, updateDisplay: updateNoteDisplay,
    });
    window.clarityEditor = editorView; // debug/e2e handle

    // First parse + panel + audio configuration
    syncUIFromText();

    // Claude panel (dev server only — hides itself in production builds)
    document.getElementById('help-trigger')?.addEventListener('click', toggleHelp);
    wireTopBar();
    initLayout({
      starters: PRESETS.map(preset => ({
        name: preset.name,
        description: preset.description,
        run: () => switchTo(editorView, null, preset.doc, { opened: `the ${preset.name} starter` }),
      })),
    });
    showOctave();

    initClaudePanel({ getDoc: getDocumentText, setDoc: setDocumentText });

    // A link pasted into a tab that already has Clarity open
    openShareLink(editorView);
    window.addEventListener('hashchange', () => openShareLink(editorView));
  } catch (error) {
    console.error('Error during initialization:', error);
  }
});
