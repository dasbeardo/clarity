/**
 * Clarity — application shell.
 *
 * Wires the CodeMirror editor (src/editor/), the DSL pipeline (src/dsl/),
 * the audio engine (src/engine/), and the generated instrument panel
 * (src/ui/) together. The document text is the single source of truth:
 * edits parse into the instance store, which drives both the panel and
 * the audio engine; panel edits write back into the text.
 */
import { SEED_DOCUMENT } from './seed-document.js';
import { TRIGGER_SCHEMAS, initializeChordValues } from './dsl/schemas.js';
import { InstanceStore, instanceStore } from './dsl/instance-store.js';
import { parser, initializeParser } from './dsl/parser.js';
import { uiGenerator, initializeUIGenerator } from './ui/panel.js';
import { initializeVisualizer } from './ui/visualizer.js';
import { audioEngine, initializeAudioEngine } from './engine/engine.js';
import { Transport } from './engine/transport.js';
import { PRESETS } from './presets.js';
import { createLibrary, LIBRARY_KEY } from './instruments.js';
import { createEditor, uiEditAnnotation } from './editor/editor.js';
import { makeIncrementKeymap } from './editor/increment.js';
import { buildCommands, setupPalette, openPalette } from './editor/palette.js';
import { formatDocumentCommand } from './editor/format.js';
import { clarityDiagnostics } from './editor/diagnostics.js';
import { changeFontSize, changeLineHeight } from './editor/appearance.js';
import { toggleCheatsheet } from './ui/cheatsheet.js';
import { toggleHelp } from './ui/help.js';
import { initClaudePanel } from './ui/claude-panel.js';
import { initTheme, themeCommands } from './ui/themes.js';
import wordmark from './ui/wordmark.svg?raw';
import { sectionColors } from './ui/section-colors.js';
import { sectionColorHighlight, setSectionColors } from './editor/section-colors.js';
import { createSequencer } from './ui/sequencer.js';

// ============================================================================
// BOOTSTRAP
// ============================================================================

let audioContext;
let editorView = null;
let sequencer = null;

function initializeNewArchitecture() {
  initializeChordValues();
  initializeParser();
  initializeUIGenerator();
  // The parser resets its store on every keystroke. Keep a stable store
  // for audio so an incomplete score cannot change the running patch.
  const engine = initializeAudioEngine(audioContext, new InstanceStore());
  const transport = new Transport(audioContext);
  engine.setTransport(transport);
  transport.start();
  console.log('New architecture initialized');
}

// ============================================================================
// DOCUMENT PERSISTENCE
// ============================================================================

// Shared instruments travel in the URL fragment (#doc=base64) — no backend
function encodeDocForShare(text) {
  return btoa(unescape(encodeURIComponent(text)));
}

function decodeSharedDocument() {
  const match = location.hash.match(/^#doc=(.+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(escape(atob(match[1])));
  } catch (e) {
    console.warn('Share link unreadable:', e);
    return null;
  }
}

const shared = decodeSharedDocument();
const isSharedTab = shared !== null || history.state?.clarityTabDraft === true;
const library = createLibrary(localStorage, isSharedTab ? sessionStorage : localStorage);

// Keep the original link copyable until an edit, save or switch. After
// that, reload should restore this tab's latest draft instead of the link.
function detachShareLink() {
  if (!isSharedTab || !location.hash.startsWith('#doc=')) return;
  history.replaceState({ ...history.state, clarityTabDraft: true }, '', location.pathname + location.search);
}

function returnToDraft() {
  const name = library.current();
  const original = name ? library.get(name) : shared;
  if (getDocumentText() !== original &&
      !window.confirm('Return to your draft and discard unsaved changes in this tab?')) return;
  const state = { ...history.state };
  delete state.clarityTabDraft;
  history.replaceState(state, '', location.pathname + location.search);
  location.reload();
}

async function copyShareLink() {
  const url = `${location.origin}${location.pathname}#doc=${encodeDocForShare(getDocumentText())}`;
  try {
    await navigator.clipboard.writeText(url);
    console.log('Share link copied');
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

function getDocumentText() {
  return editorView ? editorView.state.doc.toString() : '';
}

// Full-document replacement from outside the editor (Claude panel edits).
// Unannotated, so it flows through the normal debounced parse -> audio ->
// panel pipeline like any user edit; CodeMirror maps the cursor through.
function setDocumentText(text) {
  if (!editorView) return;
  const current = editorView.state.doc.toString();
  if (current === text) return;
  editorView.dispatch({
    changes: { from: 0, to: current.length, insert: text },
  });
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

// A key press or transport action may arrive before the typing debounce.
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

  if (!result.success) {
    console.error('Parse errors:', result.errors);
    // Still continue to show UI even with errors
  }
  if (result.warnings.length > 0) {
    console.warn('Parse warnings:', result.warnings);
  }

  updateParseStatus(result);
  if (rebuildUI) {
    const { cards, headings } = sectionColors(result);
    uiGenerator.sectionColors = cards;
    editorView.dispatch({ effects: setSectionColors.of(headings) });
  }
  markDefinedKeys();

  if (audioEngine && (result.success || (!result.loop && !sequencer?.hasLoop))) {
    // InstanceStore.reset replaces the registry objects on each parse.
    Object.assign(audioEngine.store, instanceStore);
    audioEngine.applySnapshot();
  }
  sequencer?.sync(result);
  if (rebuildUI) updateFocusedPanel();
}

// Sync just the store and audio engine from text (no panel rebuild)
// Used for value changes so sliders keep focus while dragging
function syncStoreFromText() {
  if (!parser) return;
  const text = getDocumentText();
  library.autosave(text);
  applyParseResult(parser.parse(text), { rebuildUI: false });
}

// Full sync: store, audio engine, and instrument panel
function syncUIFromText() {
  if (!parser || !uiGenerator) return;
  const text = getDocumentText();
  library.autosave(text);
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

  // Keep the track's controls beside its notes, even when the sound
  // definition is several pages further down the score.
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
  const context = focusedContextForLine(line);

  uiGenerator.setUpdatingFromText(true);
  if (context) {
    uiGenerator.generateFocusedUI(container, context);
  } else {
    // Keep the instrument in reach while editing the score. The key
    // definitions are already printed on the keyboard just below it.
    const kind = getSourceMap()?.lineToNode(line)?.kind;
    uiGenerator.generateUI(container, { showKeys: kind !== 'loop' && kind !== 'song' });
  }
  uiGenerator.setUpdatingFromText(false);

  // Pulse the card when the cursor moves focus to a DIFFERENT module —
  // the visual thread between text and panel (CSS honors reduced-motion)
  const focusKey = context ? JSON.stringify([context.type, context.componentType || context.triggerType, context.name]) : null;
  if (focusKey !== lastFocusKey && context?.triggerType === 'instrument') {
    container.scrollTop = container.scrollLeft = 0;
    container.parentElement.scrollTop = 0;
  }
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

window.updateTextFromUIChange = function(componentOrTrigger, name, attribute, value) {
  const sourceMap = getSourceMap();
  if (!editorView || !sourceMap) return false;

  let line = null;
  if (componentOrTrigger === 'variable') {
    line = sourceMap.nodeToLine({ kind: 'variable', name });
  } else {
    const isTrigger = componentOrTrigger in TRIGGER_SCHEMAS;
    const owner = isTrigger
      ? { kind: 'trigger', scopeKey: name ? `${componentOrTrigger}_${name}` : componentOrTrigger }
      : { kind: 'component', name };
    line = sourceMap.nodeToLine({ kind: 'attribute', attribute, owner });
  }

  if (line === null) {
    console.warn('Could not locate line to update:', componentOrTrigger, name, attribute);
    return false;
  }

  const docLine = editorView.state.doc.line(line);
  let newText;
  if (componentOrTrigger === 'variable') {
    const metadata = instanceStore.getVariableMetadata(name);
    newText = `variable ${name} = ${value}`;
    if (metadata && metadata.min !== null && metadata.max !== null) {
      newText += ` [${metadata.min}, ${metadata.max}]`;
    }
  } else {
    const indent = /^\s*/.exec(docLine.text)[0];
    newText = `${indent}${attribute} ${value}`;
  }

  editorView.dispatch({
    changes: { from: docLine.from, to: docLine.to, insert: newText },
    annotations: uiEditAnnotation.of(true),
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

// A scheduled bass or arp note can still be sounding at key-up. Keep
// refreshing until the last note disappears, even after all keys are up.
let showingNotes = false;
setInterval(() => {
  // Another part can begin after a rest while the selected track stays silent.
  if (heldNotes.size || showingNotes || sequencer?.running) updateNoteDisplay();
}, 120);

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

// Convert frequency to note name for display (e.g., 440Hz -> A4)
function frequencyToNoteName(frequency) {
  const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midiNote = Math.round(12 * Math.log2(frequency / 440) + 69);
  const octave = Math.floor(midiNote / 12) - 1;
  return `${noteNames[midiNote % 12]}${octave}`;
}

// Root notes in teal, synthetic (chord) tones in muted gray
function updateNoteDisplay() {
  const noteDisplayText = document.getElementById('note-display-text');
  if (!noteDisplayText || !audioEngine) return;

  const voices = audioEngine.activeVoiceInfo();
  showingNotes = voices.length > 0;
  if (!showingNotes) {
    noteDisplayText.textContent = '--';
    return;
  }

  const names = audioEngine.heldChordLabels();
  for (const event of sequencer?.events ?? []) {
    if (event.chord) names.unshift(event.pitch.replace(/-?\d+$/, '') + ' ' + event.chord);
  }
  const labels = [...new Set(names)].filter(l => /\s/.test(l));
  const esc = (t) => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const notes = voices.map(v => {
    const noteName = frequencyToNoteName(v.frequency).toLowerCase();
    return v.isSynthetic
      ? `<span class="note-synthetic">${noteName}</span>`
      : `<span class="note-played">${noteName}</span>`;
  }).join('<span class="note-sep"> · </span>');
  const chord = labels.length
    ? `<span class="note-chord overprint" data-t="${esc(labels.join(', '))}">${esc(labels.join(', '))}</span>`
    : '';
  noteDisplayText.innerHTML = `${chord}<span class="note-list">${notes}</span>`;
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

  window.updateTextFromUIChange('variable', varName, '', value);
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
  el.textContent = midiActivity ? `${midiDeviceLabel} · ${midiActivity}` : midiDeviceLabel;
}
function showMIDIActivity(text) {
  midiActivity = text;
  renderMIDIStatus();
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
      midiAccess.onstatechange = () => bindMIDIInputs(midiAccess);
    })
    .catch((err) => console.error('Failed to get MIDI access:', err));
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
    const ink = uiGenerator.sectionColors.get('trigger:' + scope);
    if (ink) el.style.setProperty('--sec', ink);
    else el.style.removeProperty('--sec');
    const chord = instanceStore.getTriggerAttribute(scope, 'chord');
    const mode = instanceStore.getTriggerAttribute(scope, 'mode');
    const tag = chord ? (CHORD_ABBR[chord] || chord) : (mode || '');
    if (chord) el.dataset.harmony = chord;
    else delete el.dataset.harmony;
    if (tag) el.dataset.chord = tag;
    else delete el.dataset.chord;
    const midi = keyToNote[el.dataset.key];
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

document.addEventListener('click', (e) => {
  if (e.target.id === 'virtual-keyboard' || e.target.closest('#virtual-keyboard')) {
    const keyboard = document.getElementById('virtual-keyboard');
    if (keyboard) keyboard.focus();
  }
});

// Shared by physical keys and pointer taps on the on-screen keys
function pressKey(key) {
  if (!audioEngine || activeKeys.has(key)) return false;
  const midiNote = keyToNote[key];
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

document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'virtual-keyboard') return;
  if (pressKey(e.key.toLowerCase())) {
    e.preventDefault();
    e.stopPropagation();
  }
});

document.addEventListener('keyup', (e) => {
  const key = e.key.toLowerCase();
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
  pressKey(key);
});

document.addEventListener('pointerup', (e) => {
  const key = pointerKeys.get(e.pointerId);
  if (key !== undefined) {
    pointerKeys.delete(e.pointerId);
    releaseKey(key);
  }
});

document.addEventListener('pointercancel', (e) => {
  const key = pointerKeys.get(e.pointerId);
  if (key !== undefined) {
    pointerKeys.delete(e.pointerId);
    releaseKey(key);
  }
});

document.addEventListener('blur', (e) => {
  if (e.target.id === 'virtual-keyboard' && audioEngine) {
    // Only the virtual keyboard loses its key-up events on blur. Keep
    // other input sources, including pedal-held MIDI notes, sounding.
    for (const key of activeKeys) {
      stopNote(`kb-${key}`);
      const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
      if (keyElement) keyElement.classList.remove('active');
    }
    activeKeys.clear();
    pointerKeys.clear();
    let revoice = false;
    for (const scope of activeModifierScopes) {
      if (!scope.startsWith('key_')) continue;
      if (isChordScope(scope)) revoice = true;
      activeModifierScopes.delete(scope);
    }
    if (revoice) revoiceHeldNotes();
  }
}, true);

// ============================================================================
// EDITOR INTEGRATION
// ============================================================================

let cursorSyncTimer = null;

function onDocChanged(update) {
  detachShareLink();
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

let paletteCommands = null; // the palette's live list; instrument entries are refreshed in place

function showInstrumentName() {
  const name = library.current();
  const label = name || (isSharedTab ? 'Shared instrument' : '');
  document.title = label ? `${label} · Clarity` : 'Clarity';
  if (isSharedTab) {
    document.getElementById('shared-name').textContent = name || 'shared instrument';
    document.getElementById('shared-save').textContent = name ? 'save changes' : 'save a copy';
  }
}

function replaceDocument(view, text) {
  stopAllNotes();
  sequencer?.reset();
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
}

function saveInstrument(view, { askName = false } = {}) {
  let name = library.current();
  const asCopy = isSharedTab && (askName || !name);
  if (askName || !name) {
    name = window.prompt(asCopy ? 'Save a copy as:' : 'Save instrument as:', name || '');
    if (!name || !name.trim()) return true;
    name = name.trim();
  }
  const text = view.state.doc.toString();
  if (!library.save(name, text, { asCopy })) {
    window.alert(asCopy && library.get(name) !== null
      ? 'An instrument with that name already exists. Choose a different name for your copy.'
      : 'Could not save the instrument. Check browser storage and try again.');
    return true;
  }
  detachShareLink();
  library.setCurrent(name);
  library.autosave(text);
  showInstrumentName();
  refreshInstrumentCommands();
  return true;
}

function switchTo(view, name, text) {
  if (!library.switchTo(name, text, view.state.doc.toString())) {
    window.alert('Could not save the current instrument. Check browser storage and try again.');
    return;
  }
  detachShareLink();
  replaceDocument(view, text);
  showInstrumentName();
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
      run: (view) => switchTo(view, null, preset.doc),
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
      run: (view) => switchTo(view, null, SEED_DOCUMENT),
    },
    {
      name: 'Format Document',
      description: 'Tidy indentation, spacing and blank lines (⇧⌥F)',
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

  paletteCommands = buildCommands([...appCommands, ...libraryCommands(), ...themeCommands(), ...layoutCommands()]);
  refreshInstrumentCommands();
  showInstrumentName();
  const paletteKeymap = setupPalette(() => editorView, paletteCommands);

  editorView = createEditor({
    parent: host,
    doc: initialDoc,
    onDocChanged,
    onCursorLine,
    extensions: [clarityDiagnostics(() => lastParseResult), sectionColorHighlight],
    extraKeymap: [
      ...paletteKeymap,
      ...makeIncrementKeymap(getSourceMap),
      { key: 'Mod-k', run: focusVirtualKeyboard },
      { key: 'Shift-Alt-f', run: formatDocumentCommand, preventDefault: true },
      { key: 'Mod-s', run: (view) => saveInstrument(view), preventDefault: true },
      { key: 'Mod-=', run: (view) => { changeFontSize(view, 1); return true; } },
      { key: 'Mod--', run: (view) => { changeFontSize(view, -1); return true; } },
      { key: 'Mod-]', run: (view) => { changeLineHeight(view, 0.1); return true; } },
      { key: 'Mod-[', run: (view) => { changeLineHeight(view, -0.1); return true; } },
    ],
  });

  return editorView;
}

// ============================================================================
// STARTUP
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  try {
    console.log('DOM loaded, initializing...');

    // Saved theme (or ?theme=<id> for this visit); see src/ui/themes.js
    initTheme();
    for (const mark of document.querySelectorAll('[data-wordmark]')) mark.innerHTML = wordmark;
    loadLayout();

    audioContext = new (window.AudioContext || window.webkitAudioContext)();

    initializeNewArchitecture();

    // Visualizer connects to the engine's persistent master gain
    initializeVisualizer(audioEngine);

    if (shared !== null) library.openShared(shared);
    if (isSharedTab) {
      document.getElementById('shared-draft').hidden = false;
      document.getElementById('shared-save').addEventListener('click', () => saveInstrument(editorView));
      document.getElementById('shared-return').addEventListener('click', returnToDraft);
    }
    // A hosted demo can choose a starter without replacing a visitor's work.
    const starter = PRESETS.find(preset => preset.name === import.meta.env.VITE_STARTER);
    createAppEditor(shared ?? library.loadDraft() ?? starter?.doc ?? SEED_DOCUMENT);
    sequencer = createSequencer({
      engine: audioEngine, view: editorView, flush: flushSync, updateDisplay: updateNoteDisplay,
    });
    window.clarityEditor = editorView; // debug/e2e handle
    // A copy saved from a shared link should appear in the original tab.
    window.addEventListener('storage', (event) => {
      if (event.key === LIBRARY_KEY) refreshInstrumentCommands();
    });
    window.addEventListener('pagehide', () => {
      if (syncTimer) library.autosave(getDocumentText());
    });
    // Pasting a second share link into the address bar may change only
    // the fragment. Start with the same isolated state as a new visit.
    window.addEventListener('hashchange', () => {
      if (decodeSharedDocument() !== null) location.reload();
    });

    // First parse + panel + audio configuration
    syncUIFromText();

    // Claude panel (dev server only — hides itself in production builds)
    document.getElementById('help-trigger')?.addEventListener('click', toggleHelp);
    wireTopBar();

    initClaudePanel({ getDoc: getDocumentText, setDoc: setDocumentText });

    console.log('Initialization complete!');
  } catch (error) {
    console.error('Error during initialization:', error);
    console.error('Stack trace:', error.stack);
  }
});
