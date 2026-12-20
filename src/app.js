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
import { isolateHistory, undo } from '@codemirror/commands';
import { SEED_DOCUMENT } from './seed-document.js';
import { TRIGGER_SCHEMAS, initializeChordValues } from './dsl/schemas.js';
import { InstanceStore, instanceStore } from './dsl/instance-store.js';
import { parser, initializeParser } from './dsl/parser.js';
import { uiGenerator, initializeUIGenerator } from './ui/panel.js';
import { initializeVisualizer } from './ui/visualizer.js';
import { audioEngine, initializeAudioEngine } from './engine/engine.js';
import { Transport } from './engine/transport.js';
import { supportsWorkletVoices } from './engine/worklet-family.js';
import { isWireReady, prepareWire } from './engine/wire/index.js';
import { isH1Ready, prepareH1 } from './engine/h1/index.js';
import { keyToNote } from './ui/key-layout.js';
import { loopSounds } from './editor/loop-edits.js';
import { lightNotes } from './ui/voice-panel.js';
import { loadNewEngine, usesNewEngine, chosenEngine, chooseEngine, onEngineChange } from './engine/dsp/next.js';
import workletUrl from './engine/dsp/worklet.js?worker&url';
import { PRESETS } from './presets.js';
import { initLayout, markStarter, showStarters } from './ui/layout.js';
import { stepOctave, shiftedNote, octaveLabel, OCTAVE_KEYS } from './ui/octave.js';
import { createLibrary } from './instruments.js';
import { encodeShare, decodeShare, sharePayload, starterName } from './share.js';
import { showNotice, hideNotice } from './ui/notice.js';
import { createHeldKeys, keyVelocity } from './ui/held-keys.js';
import { bindTakeRecorder } from './ui/take-recorder.js';
import { createPerformanceScreen } from './ui/performance-screen.js';
import { bindAudioControls } from './ui/audio-controls.js';
import { createMidiKeys } from './ui/midi-keys.js';
import { createControlLinks } from './ui/control-links.js';
import { createMidiControls } from './ui/midi-controls.js';
import { writeBackQuery, writeBackLine, writeBackChange, insertionPoint, formatWriteBackValue } from './ui/write-back.js';
import { createEditor, uiEditAnnotation, setEditorDark } from './editor/editor.js';
import { makeIncrementKeymap } from './editor/increment.js';
import { mergeUpdate } from './editor/doc-merge.js';
import { buildCommands, setupPalette, openPalette, askInPalette, chooseInPalette, setSectionColorSource } from './editor/palette.js';
import { setInstrumentStatus, flashStatus } from './ui/status.js';
import { downloadBlob } from './recording.js';
import { CLARITY_FILE_EXTENSION, fileNameFor, nameFromFileName, readInstrumentFile } from './instrument-file.js';
import { formatDocumentCommand } from './editor/format.js';
import { clarityDiagnostics } from './editor/diagnostics.js';
import { changeFontSize, changeLineHeight } from './editor/appearance.js';
import { toggleCheatsheet } from './ui/cheatsheet.js';
import { toggleHelp, openGuide, setGuideExampleHandler } from './ui/help.js';
import { initClaudePanel } from './ui/claude-panel.js';
import { readoutHTML } from './ui/readout.js';
import { initTheme, themeCommands, themeIsDark, currentTheme, onThemeApplied } from './ui/themes.js';
import { mountWordmarks } from './ui/wordmark.js';
import { sectionColors } from './ui/section-colors.js';
import { sectionColorHighlight, refreshSectionColors } from './editor/section-colors.js';
import { initFilter, applyFilter } from './ui/filter.js';
import { variableLinks, goToText, goToVariable, goToDefinitionCommand } from './editor/variable-links.js';
import { createPlaySurface } from './ui/play-surface.js';
import { initTray } from './ui/tray.js';
import { createSequencer } from './ui/sequencer.js';
import { setupController, toggleController, refreshController, controllerMIDI, controllerDevices } from './ui/controller-view.js';

// ============================================================================
// BOOTSTRAP
// ============================================================================

let audioContext;
let takes;
const performanceScreen = createPerformanceScreen(navigator.wakeLock, warning => {
  document.getElementById('screen-notice').hidden = !warning;
});
let editorView = null;
let panelFilter = null; // the top bar's panel filter (src/ui/filter.js)
let playSurface;
let sequencer = null;   // the loop sequencer under the panes (src/ui/sequencer.js)

function initializeNewArchitecture() {
  initializeChordValues();
  initializeParser();
  initializeUIGenerator();
  // Variable names in the panel link to their definitions in the editor
  uiGenerator.onStructureChange = updateFocusedPanel;
  uiGenerator.onVariableLink = (name) => editorView && goToVariable(editorView, name);
  uiGenerator.onControl = controlLinks.attach;
  uiGenerator.onLinkedSource = controlLinks.linkedSource;
  uiGenerator.onSettingLink = (type, name, attribute) => {
    flushSync();
    const source = getSourceMap();
    if (!editorView || !source) return;
    const query = writeBackQuery(type, name, attribute, Object.keys(TRIGGER_SCHEMAS));
    const line = writeBackLine(source.lines, query);
    if (line == null) return;
    const target = editorView.state.doc.line(line);
    const from = target.from + target.text.indexOf(attribute);
    goToText(editorView, { line, from, to: from + attribute.length });
  };
  const filterRoot = document.querySelector('.panel-filter');
  if (filterRoot) {
    panelFilter = initFilter({
      root: filterRoot,
      getContainer: () => document.getElementById('oscillators-container'),
      onChange: () => updateFocusedPanel(),
    });
  }
  const tray = document.getElementById('component-tray');
  if (tray) initTray(tray, () => editorView);
  // The parser resets its store on every keystroke. The engine keeps its
  // own, so a half-typed score can't change the patch a loop is playing
  const engine = initializeAudioEngine(audioContext, new InstanceStore());
  engine.onVoiceError = reportVoiceError;
  bindAudioControls(engine, silence);
  takes = bindTakeRecorder(engine, performanceScreen.recording);
  // Arpeggios and bass rhythms schedule through the lookahead transport
  const transport = new Transport(audioContext);
  engine.setTransport(transport);
  transport.start();
}

// ============================================================================
// DOCUMENT PERSISTENCE
// ============================================================================

const library = createLibrary();
let warnedAboutAutosave = false;

function autosaveDocument(text) {
  const saved = library.autosave(text);
  if (saved) warnedAboutAutosave = false;
  else if (!warnedAboutAutosave && text.trim() && !replaceableTexts().includes(text)) {
    flashStatus('autosave unavailable · use Save to File', 6000);
    warnedAboutAutosave = true;
  }
  return saved;
}

// Shared instruments travel in the URL fragment (#doc=..., src/share.js)
async function copyShareLink() {
  const url = `${location.origin}${location.pathname}#doc=${await encodeShare(getDocumentText())}`;
  try {
    await navigator.clipboard.writeText(url);
    flashStatus('link copied');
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

// Load the extra audio code only for scores that use it. Give the editor
// one actionable error, even if a loop is scheduling many notes.
const wireFamily = { label: 'Wire', prepare: prepareWire, ready: isWireReady };
const h1Family = { label: 'Kalimba and Aurora', prepare: prepareH1, ready: isH1Ready };
const familyFor = model => model === 'wire' ? wireFamily : h1Family;
const requested = new Set();
const failed = new Set();

function reportVoiceError(error, model) {
  const family = familyFor(model);
  if (failed.has(family)) return;
  failed.add(family);
  console.warn('Could not start ' + family.label, error);
  if (!window.isSecureContext) {
    showNotice('Use HTTPS or localhost to play ' + family.label + '.');
  } else if (!supportsWorkletVoices(audioContext)) {
    showNotice('This browser needs AudioWorklet and WebAssembly to play ' + family.label + '.');
  } else if (family.ready(audioContext)) {
    showNotice('The instrument processor stopped. Reload Clarity to restart it.');
  } else {
    showNotice('Couldn’t load ' + family.label + '.', {
      actions: [{ label: 'try again', run: () => loadVoice(model) }],
    });
  }
}

// A preview belongs to the picker or Tape. Let that UI report a failure
// only if its choice is still current. An abandoned download must never
// replace a document notice (especially Go Back or Undo) or consume the
// written score's first request for this model.
function preparePreviewVoice(model) {
  const family = familyFor(model);
  if (family.ready(audioContext)) return true;
  return family.prepare(audioContext).then(() => true, () => false);
}

function loadVoice(model) {
  const family = familyFor(model);
  if (family.ready(audioContext)) return true;
  requested.add(family);
  failed.delete(family);
  return family.prepare(audioContext).then(() => true, error => {
    reportVoiceError(error, model);
    return false;
  });
}

// Apply a parse result to the UI and audio engine
function applyParseResult(result, { rebuildUI = true } = {}) {
  lastParseResult = result;
  midiControls.reconcile(result.success ? instanceStore : null);

  // Errors show in the status strip; the panel and audio still update
  updateParseStatus(result);

  // Each section's colour, for the panel, the editor and the keyboard
  currentSectionColors = sectionColors(instanceStore, result.sourceMap, result.loop?.tracks ?? []);
  if (uiGenerator) uiGenerator.sectionColors = currentSectionColors;
  if (editorView) editorView.dispatch({ effects: refreshSectionColors.of(null) });

  markDefinedKeys();
  visualizer?.configure(instanceStore);

  // With a loop in the document, only a clean parse reaches the engine, so
  // the loop keeps playing its last good sound while the text is mid-edit
  if (audioEngine && (result.success || (!result.loop && !sequencer?.hasLoop))) {
    // InstanceStore.reset replaces the registry objects on each parse
    Object.assign(audioEngine.store, instanceStore);
    let voices = false, wire = false;
    for (const key of instanceStore.getTriggersByType('instrument')) {
      const voice = instanceStore.getInstrumentVoice(key);
      if (!voice) continue;
      voices = true;
      if (voice.model === 'wire') wire = true;
      if (!requested.has(familyFor(voice.model))) loadVoice(voice.model);
    }
    document.documentElement.toggleAttribute('data-voices', voices);
    document.documentElement.toggleAttribute('data-wire', wire);
    audioEngine.applySnapshot();
  }
  sequencer?.sync(result, currentSectionColors);
  syncKeyboardTarget();
  playSurface?.refresh();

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
  if (uiGenerator) uiGenerator.refreshValues(drag?.element);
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
    if (node.override && node.scopeKey?.startsWith('instrument_')) {
      return { type: 'trigger', triggerType: 'instrument', name: node.scopeKey.slice('instrument_'.length) };
    }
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
  controlLinks.refresh();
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
// A slider drag is one edit, even if the hand pauses long enough to
// exceed CodeMirror's usual typing delay. Two drags undo separately.
let drag = null;
document.addEventListener('pointerdown', event => {
  if (!event.target.closest(':is(#oscillators-container, #play-controls) input[type="range"]') ||
      event.target.closest('.control-sheet')) return;
  drag = { element: event.target, id: event.pointerId, time: Date.now(), changed: false };
}, true);
function finishDrag(event) {
  if (!drag || (event.pointerId != null && event.pointerId !== drag.id)) return;
  const { changed } = drag;
  drag = null;
  if (changed) editorView.dispatch({ annotations: isolateHistory.of('after') });
}
window.addEventListener('pointerup', finishDrag);
window.addEventListener('pointercancel', finishDrag);
window.addEventListener('blur', finishDrag);

// Bridge for the UI generator: a control change becomes a text edit at the
// line the source map points to. The transaction is annotated so the sync
// pipeline skips panel regeneration (the slider must not be rebuilt
// mid-drag).

window.updateTextFromUIChange = function(componentOrTrigger, name, attribute, value, { history = true } = {}) {
  flushSync();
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
  else if (drag) {
    if (!drag.changed) annotations.push(isolateHistory.of('before'));
    annotations.push(Transaction.time.of(drag.time));
    drag.changed = true;
  } else if (componentOrTrigger === 'voice') {
    annotations.push(isolateHistory.of('full'));
  }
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

const noteHandles = new Map(); // inputId -> NoteHandle
const heldNotes = new Map();   // key-down patch and velocity for revoicing

// Arpeggios, bass rhythms and release tails change the sounding notes
// between key events: the readout follows the engine until it falls silent
let noteDisplayLive = false;
setInterval(() => {
  const sounding = heldNotes.size > 0 || (audioEngine && audioEngine.voices.size > 0);
  if (sounding || noteDisplayLive) updateNoteDisplay();
  noteDisplayLive = !!sounding;
}, 120);

// Without a track the player chooses the keys' sound directly. Text
// selection is free to move while playing, even in another instrument.
const keySound = document.getElementById('key-sound');
function keyboardTarget() {
  return keySound.value || undefined;
}
function paintKeySound() {
  const ink = currentSectionColors.get('trigger:instrument_' + keySound.value)?.css;
  document.getElementById('virtual-keyboard').style.setProperty('--track-ink', ink || '');
}
keySound.addEventListener('change', paintKeySound);
function syncKeyboardTarget() {
  if (!audioEngine || sequencer?.hasLoop) {
    keySound.parentElement.hidden = true;
    return;
  }
  const { names, hasGlobal } = loopSounds(audioEngine.store);
  const choices = hasGlobal ? ['', ...names] : names;
  if (!names.length) {
    keySound.parentElement.hidden = true;
    keySound.replaceChildren();
    paintKeySound();
    return;
  }
  const previous = keySound.value;
  if (choices.length !== keySound.length || choices.some((s, i) => keySound[i].value !== s)) {
    keySound.replaceChildren(...choices.map(name => new Option(name || 'global patch', name)));
    if (choices.includes(previous)) keySound.value = previous;
  }
  keySound.disabled = choices.length === 1;
  paintKeySound();
  keySound.parentElement.hidden = false;
}

// The keyboard plays the selected track's instrument. A re-voiced note
// keeps the instrument it started with, and isn't written into the score
function startNote(inputId, midiNote, { velocity = 127, touch, keyScope = currentModifierScope(), revoice = false, instrument, source } = {}) {
  if (!audioEngine) return;
  const chordScopes = [...activeModifierScopes];
  if (!revoice) {
    flushSync();
    const target = sequencer?.hasLoop ? sequencer.keyInstrument : keyboardTarget();
    // A later pad can revoice this key even if its instrument was renamed.
    instrument = typeof target === 'string' ? audioEngine.instrumentFor(target) : target;
    if (Number.isFinite(touch) && instrument?.store.getInstrumentVoice(instrument.scopeKey)?.model === 'wire') {
      velocity = keyVelocity(touch);
    }
    stopNote(inputId);
  }
  // Keep the original instrument and source as chord keys change a held note.
  const from = revoice ? noteHandles.get(inputId) : null;
  heldNotes.set(inputId, { midiNote, velocity, instrument, source });
  noteHandles.set(inputId, audioEngine.noteOn(midiNote, {
    velocity, keyScope, chordScopes, instrument, source, from,
  }));
  if (!revoice && !playSurface?.active) sequencer?.record(midiNote, keyScope, chordScopes);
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

function silence() {
  audioEngine?.panic();
  stopAllNotes();
}

function stopAllNotes() {
  playSurface?.clear();
  controlLinks.reset();
  midiControls.reset();
  midiKeys.clear();
  audioEngine?.setPressure(0);
  activeModifierScopes.clear();
  lockedPointers.clear();
  heldKeys.clear();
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
  lightNotes(audioEngine);
  playSurface?.showNotes(heldNotes);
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
//   keys       note on/off with velocity; aftertouch (channel or poly pressure)
//   pads       notes on channel 10, numbered from 1 (MiniLab: notes 36-51);
//              a `pad N` section makes a pad act like a held chord key
//   knobs      CC, routed by `cc <number>` sections to a variable
//   pitch      the bend strip or wheel, scaled by master `bend`
//   mod strip  CC 1, mappable like any knob with `cc 1`
//   pedal      CC 64 sustain holds released notes until it lifts

const PAD_CHANNEL = 9; // MIDI channel 10, zero-based
const PAD_BASE_NOTE = 36; // pad 1

const midiKeys = createMidiKeys({
  start: startNote,
  stop: stopNote,
  padFor: (channel, pitch) => padScope(channel, pitch) || midiKeyScope(pitch),
  setBend: value => audioEngine?.setBend(value),
  cutSource: source => audioEngine?.cutSource(source),
  holdPad(scope) {
    holdModifier(scope, true);
    showMIDIActivity(scope.replace('_', ' '));
    return () => holdModifier(scope, false);
  },
});

// CC mappings come from `cc <number>` triggers: the controller sweeps the
// mapped variable across its [min, max] range, writing back into the text
// like any panel edit
function handleMIDIControlChange(port, channel, ccNumber, ccValue) {
  if (midiKeys.channelMode(port, channel, ccNumber)) {
    if (ccNumber === 121) audioEngine?.setPressure(0);
    midiControls.reset(port, channel);
    return;
  }
  if (ccNumber === 64) midiKeys.sustain(port, channel, ccValue >= 64);

  if (controlLinks.capture(ccNumber, ccValue, port, channel)) return;
  midiControls.move(ccNumber, ccValue, port, channel);
}

const midiControls = createMidiControls({
  onPickup: hint => controlLinks.showPickup(hint),
  snapshot() {
    if (!editorView || editorView.composing || document.hidden || drag) return;
    flushSync();
    if (!lastParseResult?.success) return;
    return { doc: editorView.state.doc, sourceMap: getSourceMap(), store: instanceStore };
  },
  apply(changes) {
    editorView.dispatch({
      changes,
      annotations: [uiEditAnnotation.of(true), Transaction.addToHistory.of(false)],
    });
  },
});

let dismissControlChange;
const controlLinks = createControlLinks({
  metadata: name => instanceStore.getVariableMetadata(name),
  midi: midiControls,
  connected: () => !!midiDeviceLabel,
  getDoc() {
    flushSync();
    return editorView.state.doc;
  },
  apply(changes, message, controlId) {
    // Stay on the same section if a new declaration lands at the caret.
    const edits = editorView.state.changes(changes);
    const { main, ranges } = editorView.state.selection;
    const selection = main.empty && ranges.length === 1 && changes.some(c => c.from === main.head && c.from === c.to)
      ? { anchor: edits.mapPos(main.head, 1) } : undefined;
    editorView.dispatch({ changes: edits, selection, annotations: isolateHistory.of('full') });
    flushSync();
    dismissControlChange = showNotice(message, {
      near: document.getElementById(controlId)?.closest('.slider-container, .voice-link'),
      timeout: 5000,
      actions: [{ label: 'undo', run: () => { undo(editorView); flushSync(); } }],
    });
  },
});

// A pad with a `pad N` section is a modifier (like a chord key); a pad
// without one just plays its note
function padScope(channel, note) {
  if (channel !== PAD_CHANNEL) return null;
  const pad = note - PAD_BASE_NOTE + 1;
  if (pad < 1 || pad > 16) return null;
  const scope = `pad_${pad}`;
  return instanceStore.components.triggers[scope] ? scope : null;
}

// A `key c1` section turns that MIDI key into a chord key
function midiKeyScope(note) {
  const scope = `key_${midiName(note)}`;
  return instanceStore.components.triggers[scope] ? scope : null;
}

// Press or lift a modifier (a chord key, pad or button). Pressing a chord
// changes the chord of held notes; lifting leaves it: a chord, once it has
// sounded, lasts as long as its note
function holdModifier(scope, down) {
  if (down) {
    activeModifierScopes.add(scope);
    if (isChordScope(scope)) revoiceHeldNotes();
  } else {
    activeModifierScopes.delete(scope);
  }
}

function isChordScope(scope) {
  const chord = instanceStore.getTriggerAttribute(scope, 'chord');
  return !!((chord && chord !== 'none') || instanceStore.getTriggerAttribute(scope, 'mode'));
}

function handleMIDIMessage(port, data) {
  // The page releases its gates on hide. Ignore further input until the
  // player returns, including CC writes to the background document.
  if (document.hidden) return;
  controllerMIDI(data);
  const [status, data1 = 0, data2 = 0] = data;
  const kind = status & 0xf0;
  const channel = status & 0x0f;

  if (kind === 0x90 || kind === 0x80) {
    const velocity = kind === 0x90 ? data2 : 0;
    if (velocity) {
      flushSync();
      if (!audioAllowed() && !padScope(channel, data1) && !midiKeyScope(data1)) {
        askForClick();
        return;
      }
    }
    midiKeys.note(port, channel, data1, velocity);
  } else if (kind === 0xb0) {
    const scope = `cc_${data1}`;
    midiKeys.button(port, channel, data1, isChordScope(scope) && data2 >= 64 ? scope : null);
    handleMIDIControlChange(port, channel, data1, data2);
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
    midiKeys.bend(port, channel, raw / (raw < 0 ? 8192 : 8191));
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

// Bind every input, and again whenever a device is plugged in or removed
function bindMIDIInputs(midiAccess) {
  const names = [];
  for (const input of midiAccess.inputs.values()) {
    if (input.state === 'disconnected') continue;
    input.onmidimessage = event => handleMIDIMessage(input.id, event.data);
    names.push(input.name || 'MIDI input');
  }
  midiDeviceLabel = names.length ? names.join(', ') : '';
  if (!names.length) midiActivity = '';
  renderMIDIStatus();
  controllerDevices(names);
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
        if (port?.type === 'input' && port.state === 'disconnected') {
          port.onmidimessage = null;
          midiKeys.disconnect(port.id);
          audioEngine?.setPressure(0);
          midiControls.reset(port.id);
        }
        bindMIDIInputs(midiAccess);
        controlLinks.inputsChanged(port?.state === 'disconnected' ? port.id : null);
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

const heldKeys = createHeldKeys(pressKey, releaseKey);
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
    if (chord) el.dataset.harmony = chord;
    else delete el.dataset.harmony;
    el.toggleAttribute('data-modifier', defined && (isChordScope(scope) || instanceStore.collectActions(scope).length > 0));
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
// re-voice them so pressing it acts immediately, like a chord instrument
// where one hand picks the chord and the other the root. Lifting it
// changes nothing: the chord latches for the life of the note
function isChordKey(key) {
  return isChordScope(`key_${key}`);
}

function revoiceHeldNotes() {
  for (const [inputId, { midiNote, ...options }] of [...heldNotes]) {
    startNote(inputId, midiNote, { ...options, revoice: true });
  }
}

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
function pressKey(key, touch) {
  if (!audioEngine) return false;
  const midiNote = noteForKey(key);
  if (midiNote === undefined) return false;

  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) keyElement.classList.add('active');

  // A key with trigger definitions is a modifier: it plays no note but
  // its actions apply to notes played while it is held
  const keyScope = `key_${key}`;
  const isModifier = instanceStore.collectActions(keyScope).length > 0 || isChordKey(key);
  if (isModifier) {
    holdModifier(keyScope, true);
    return true;
  }

  startNote(`kb-${key}`, midiNote, { touch });
  return true;
}

function releaseKey(key) {
  if (!audioEngine || keyToNote[key] === undefined) return;

  const keyElement = document.querySelector(`.key-label[data-key="${key}"]`);
  if (keyElement) keyElement.classList.remove('active');

  if (activeModifierScopes.has(`key_${key}`)) {
    holdModifier(`key_${key}`, false);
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

// A fresh tab has nothing focused: a playing key there goes to the
// keyboard, so the first sound is one key press away
document.addEventListener('keydown', (e) => {
  // macOS can swallow a held key's release during a Command shortcut.
  if (e.key === 'Meta') heldKeys.clearPhysical();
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
  const key = keyOfEvent(e);
  if (heldKeys.down(e.code || key, key)) {
    e.preventDefault();
    e.stopPropagation();
  }
});

document.addEventListener('keyup', (e) => {
  if (!heldKeys.up(e.code || keyOfEvent(e))) return;
  e.preventDefault();
  e.stopPropagation();
});

// Click/touch playing: pointer down on a key plays it until release
document.addEventListener('pointerdown', (e) => {
  const keyElement = e.target.closest('.key-label');
  if (!keyElement || !keyElement.dataset.key || e.button !== 0) return;
  e.preventDefault();
  const keyboard = document.getElementById('virtual-keyboard');
  if (keyboard) keyboard.focus();
  if (e.pointerType === 'mouse' && e.isTrusted) keyElement.setPointerCapture(e.pointerId);
  const rect = keyElement.getBoundingClientRect();
  const started = heldKeys.down(e.pointerId, keyElement.dataset.key, (e.clientY - rect.top) / rect.height);
  if (started && !audioAllowed()) lockedPointers.add(e.pointerId);
});

// Brush across the piano in Try to pick successive strings. Hit-test
// through pointer capture. A second finger on a rail never owns a key.
document.addEventListener('pointermove', e => {
  const from = heldKeys.keyOf(e.pointerId);
  if (!from || sequencer?.writing || !e.buttons) return;
  const patch = heldNotes.get('kb-' + from)?.instrument;
  if (patch?.store.getInstrumentVoice(patch.scopeKey)?.model !== 'wire') return;
  const prior = document.querySelector('.key-label[data-key="' + from + '"]');
  if (!prior?.dataset.piano) return; // an octave turn moved the original key
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.key-label[data-piano]');
  if (!el || el.dataset.key === from || el.classList.contains('has-definition')) return;
  const box = el.getBoundingClientRect();
  // Ignore the first two pixels to avoid retriggering on a key boundary.
  if (e.clientX < box.left + 2 || e.clientX > box.right - 2) return;
  heldKeys.up(e.pointerId);
  heldKeys.down(e.pointerId, el.dataset.key, (e.clientY - box.top) / box.height);
});

// A second finger can move a slider while a key is held. WebKit
// sometimes reports no relatedTarget on the blur during pointerdown.
let touchingSlider = false;
document.addEventListener('pointerdown', e => {
  touchingSlider = e.target.matches('input[type=range]');
}, true);

// A first tap may be released before WebKit permits playback. Move its
// ownership to a temporary key so a reused pointer ID cannot lose a note.
const lockedPointers = new Set();
function liftPointer(e) {
  touchingSlider = false;
  const key = heldKeys.keyOf(e.pointerId);
  if (lockedPointers.delete(e.pointerId) && key && e.type === 'pointerup') {
    audioEngine.recovery.retry();
    const delayed = Symbol('first tap');
    heldKeys.down(delayed, key);
    setTimeout(() => heldKeys.up(delayed), 350);
  }
  heldKeys.up(e.pointerId);
}
document.addEventListener('pointerup', liftPointer);
document.addEventListener('pointercancel', liftPointer);

function releasePlayingKeys() {
  touchingSlider = false;
  lockedPointers.clear();
  heldKeys.clear();
}
document.addEventListener('blur', e => {
  if (e.target.id !== 'virtual-keyboard' && !e.target.matches?.('input[type=range]')) return;
  if (touchingSlider || e.relatedTarget?.matches?.('#virtual-keyboard, input[type=range]')) return;
  releasePlayingKeys();
}, true);
window.addEventListener('blur', releasePlayingKeys);
window.addEventListener('pagehide', stopAllNotes);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopAllNotes(); });

// ============================================================================
// EDITOR INTEGRATION
// ============================================================================

let cursorSyncTimer = null;

function onDocChanged(update) {
  dismissControlChange?.();
  dismissControlChange = null;
  controlLinks.close();
  midiControls.clear();
  // Reload should restore the player's edited score, never the original preset.
  clearStarterLink();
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
// INSTRUMENT LIBRARY (fast save and switch) + STARTERS
// ============================================================================
// "Save Instrument" (Mod-s) stores the document under a name; "Open
// Instrument: <name>" switches. Switching away saves the current named
// instrument first, so flipping between instruments never loses edits.

let paletteCommands = null; // the palette's live list; instrument entries are refreshed in place

// A file opened from disk shows its name until it is saved under one
let fileName = null;

function showInstrumentName() {
  const name = library.current() || fileName;
  document.title = name ? `${name} · Clarity` : 'Clarity';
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
  setInstrumentStatus(name || fileName, dirty);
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
  markStarter(PRESETS.find(p => p.doc === text)?.name);
  stopAllNotes();
  sequencer?.reset();
  keySound.replaceChildren();
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    // A selection inside the old score can map to an inverted range
    // across a full replacement. Start at a valid caret in the new score.
    selection: { anchor: 0 },
    annotations: Transaction.addToHistory.of(false),
  });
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
  clearStarterLink();
  library.setCurrent(name);
  autosaveDocument(view.state.doc.toString());
  fileName = null;
  showInstrumentName();
  refreshInstrumentCommands();
  flashStatus('saved');
}

// Text that is never worth keeping: it can be opened again any time
const guideScores = new Set();
const replaceableTexts = () => [SEED_DOCUMENT, ...PRESETS.map(p => p.doc), ...guideScores];

/**
 * Put another document in the editor without losing the one there: a
 * named instrument is saved first; unnamed work is kept in the library as
 * "untitled, <date>". Says so under the editor, with one click back.
 * `name` is the instrument being opened (null for a share link, starter or
 * the seed). `opened` describes it for the notice.
 */
function switchTo(view, name, text, { opened = null, file = null } = {}) {
  if (text === null) {
    showNotice("That instrument isn't available. Your work is still here.");
    return false;
  }
  const prevName = library.current();
  const prevText = view.state.doc.toString();
  if (prevName === name && (name !== null || prevText === text)) {
    // A file may have the same contents as the editor under a new name.
    fileName = file;
    showInstrumentName();
    return true;
  }

  const kept = library.keepCurrent(prevText, replaceableTexts());
  if (kept?.failed) {
    showNotice("Couldn't keep your edits in the browser. Your work is still here. Use Save to File or copy the text.");
    return false;
  }

  playSurface?.close();
  clearStarterLink();
  const previousFile = fileName;
  library.setCurrent(name);
  fileName = file;
  replaceDocument(view, text);
  autosaveDocument(text);
  showInstrumentName();
  refreshInstrumentCommands();

  const parts = [];
  if (opened) parts.push(`Opened ${opened}.`);
  if (kept && !kept.named) parts.push(`Yours is kept as "${kept.name}".`);
  if (parts.length && kept) {
    const back = () => goBack(view, kept, text, previousFile);
    showNotice(parts.join(' '), { actions: [{ label: 'go back', run: back }] });
  } else if (parts.length) {
    hideNotice();
    flashStatus(`opened ${opened}`, 3000);
  } else {
    hideNotice();
  }
  return true;
}

// One click back to the work a switch replaced. Keep the current document
// in turn if it changed. Leave the original backup in place on failure.
function goBack(view, kept, openedText, previousFile) {
  const text = library.get(kept.name);
  if (text === null || library.current() === kept.name) return;
  const nowText = view.state.doc.toString();
  const needsSave = library.current() !== null || nowText !== openedText;
  if (needsSave && library.keepCurrent(nowText, replaceableTexts())?.failed) {
    showNotice("Couldn't keep your edits. Your work is still here. Use Save to File or try again.", {
      actions: [{ label: 'try again', run: () => goBack(view, kept, openedText, previousFile) }],
    });
    return;
  }

  library.setCurrent(kept.named ? kept.name : null);
  fileName = previousFile;
  replaceDocument(view, text);
  if (autosaveDocument(text) && kept.created) library.remove(kept.name);
  showInstrumentName();
  refreshInstrumentCommands();
}

function clearStarterLink() {
  if (location.hash.startsWith('#starter=')) {
    history.replaceState(history.state, '', location.pathname + location.search);
  }
}

// A starter is a public preset name, so keep its link copyable until
// the first edit. A private #doc payload is still removed immediately.
function openStarter(view, preset) {
  const opened = switchTo(view, null, preset.doc, { opened: `the ${preset.name} starter` });
  // A failed save may have kept the previous instrument open.
  if (!opened) {
    clearStarterLink();
  } else {
    markStarter(preset.name);
    const hash = new URLSearchParams({ starter: preset.name.toLowerCase() });
    history.replaceState(history.state, '', '#' + hash);
  }
  return opened;
}

async function openShareLink(view, initialDoc, preview) {
  const name = starterName(location.hash, initialDoc, preview);
  if (name) {
    const preset = PRESETS.find(p => p.name.toLowerCase() === name.toLowerCase());
    return preset ? openStarter(view, preset) : false;
  }
  const payload = sharePayload(location.hash);
  if (payload === null) return true;
  history.replaceState(null, '', location.pathname + location.search);
  let text = null;
  try {
    text = await decodeShare(payload);
  } catch (e) {
    console.warn('Share link unreadable:', e);
  }
  if (!text || !text.trim()) {
    showNotice('That share link couldn\'t be read (it may have been cut short). Your work is unchanged.');
    return false;
  }
  return switchTo(view, null, text, { opened: 'a shared instrument' });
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
      run: (view) => switchTo(view, name, library.get(name)),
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
            if (!library.remove(name)) {
              showNotice("Couldn't delete this instrument from the browser.");
              return;
            }
            autosaveDocument(getDocumentText());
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
// FILES (save to and open from a .clarity file; src/instrument-file.js)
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
  switchTo(editorView, null, result.text, { opened: `"${file.name}"`, file: nameFromFileName(file.name) });
}

function chooseFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `${CLARITY_FILE_EXTENSION},.txt,text/plain`;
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
    openFile(e.dataTransfer.files?.[0]);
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
      description: `Download this instrument as a ${CLARITY_FILE_EXTENSION} file (plain text)`,
      run: (view) => saveToFile(view),
    },
    {
      name: 'Open File…',
      description: `Open a ${CLARITY_FILE_EXTENSION} file (or drop one on the page)`,
      run: () => chooseFile(),
    },
    ...PRESETS.map(preset => ({
      name: preset.experimental ? `Experimental Starter: ${preset.name}` : `Open Starter: ${preset.name}`,
      description: preset.description,
      run: (view) => openStarter(view, preset),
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
  if (!layout.topbar) showStarters(false);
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
function wireEngineSwitch(loading) {
  const button = document.getElementById('engine-switch');
  if (!button) return;
  const show = () => {
    const isNew = usesNewEngine(audioContext);
    button.textContent = isNew ? 'new engine' : 'classic engine';
    button.setAttribute('aria-pressed', String(isNew));
  };
  // A pointer comparison must not blur the keyboard and release held notes.
  // Keep ordinary Tab focus and keyboard activation on the button.
  button.addEventListener('pointerdown', event => {
    if (event.button === 0 && document.activeElement?.matches('#virtual-keyboard, input[type=range]')) {
      event.preventDefault();
    }
  });
  button.addEventListener('click', () => {
    chooseEngine(chosenEngine() === 'new' ? 'classic' : 'new');
  });
  // A saved preference can outlive worklet support. Show what is playing
  // and keep the preference for the next visit if this load fails.
  button.disabled = true;
  onEngineChange(show);
  show();
  loading.then(available => {
    button.disabled = !available;
    if (!available) button.title = 'The new engine is unavailable on this page. Playing with the classic engine.';
    show();
  });
}

function wireTopBar() {
  const actions = {
    loop: () => sequencer.open(),
    share: () => copyShareLink(),
    starters: () => {
      if (document.documentElement.dataset.layout !== 'player') return openPalette('Open Starter');
      showStarters(document.getElementById('player-starters').hidden);
    },
    commands: () => openPalette(),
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
      name: 'Silence All Sound',
      description: 'Stop notes, loops and effects immediately (Esc twice)',
      run: silence,
    },
    {
      name: 'Play or Stop Loop',
      description: 'Space when the keyboard is focused',
      run: () => sequencer.toggle(),
    },
    {
      name: 'Browse Parts',
      description: 'Try another sound or pattern on this track, or save a part',
      run: () => {
        if (!sequencer.browseParts()) showNotice('Choose a track with notes or rests in an editable loop to browse Parts.');
      },
    },
    {
      name: 'Chat with Claude',
      description: 'Open the Claude panel for this instrument',
      run: () => document.getElementById('claude-fab')?.click(),
    },
    {
      name: 'Hear Selection',
      description: 'Select complete notes and rests in one track in stopped Try (Cmd/Ctrl+Shift+Enter)',
      run: () => {
        if (!sequencer.hearSelection()) showNotice('Stop playback, choose Try and select complete notes in one audible track without phrases. Rests are fine.');
      },
    },
    {
      name: 'Play in Fourths',
      description: 'Expand the keyboard with a grid of notes and play along in Try',
      run: () => playSurface.open({ mode: 'fourths' }),
    },
    {
      name: 'Music Guide',
      description: 'Write loops, songs and instruments with playable examples',
      run: () => openGuide(),
    },
    {
      name: 'Help',
      description: 'Readme: what Clarity is, how it works, shortcuts',
      run: () => toggleHelp(),
    },
    {
      name: 'Reset to Seed Document',
      description: 'Keep your work and restore the built-in example',
      run: (view) => switchTo(view, null, SEED_DOCUMENT, { opened: 'the seed document' }),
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
      description: 'Record what you play. Stop, then choose WAV or compressed audio.',
      run: () => takes.start(),
    },
    {
      name: 'Stop Recording & Download',
      description: 'Finish recording and download a compressed audio file',
      run: () => takes.stop(true),
    },
    {
      name: 'Stop Recording & Download WAV',
      description: 'Finish recording and download full-quality WAV',
      run: () => takes.stop(true, 'wav'),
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
    wireEngineSwitch(loadNewEngine(audioContext, workletUrl));

    // Visualizer connects to the engine's persistent master gain
    visualizer = initializeVisualizer(audioEngine);

    // The saved document, else the seed. A share link then opens over it
    // as its own instrument, keeping the saved work in the library
    const saved = library.loadDraft();
    createAppEditor(saved !== null ? saved : SEED_DOCUMENT);
    sequencer = createSequencer({
      engine: audioEngine, view: editorView, flush: flushSync, updateDisplay: updateNoteDisplay,
      getInstrument: keyboardTarget,
      onPlaying: performanceScreen.playing,
      prepareVoice: preparePreviewVoice,
    });
    playSurface = createPlaySurface({
      sequencer, flush: flushSync, store: audioEngine.store, valid: () => lastParseResult?.success,
      target: () => sequencer.hasLoop ? sequencer.instrument : keyboardTarget(),
      colors: () => currentSectionColors, write: window.updateTextFromUIChange,
      press: (id, pitch, velocity) => startNote(id, pitch, { velocity }),
      release: stopNote, releasePiano: releasePlayingKeys,
      updateDisplay: updateNoteDisplay,
    });
    window.clarityEditor = editorView; // debug/e2e handle
    // e2e handle: feed MIDI bytes and devices as a controller would
    window.clarityMIDI = { message: (data) => handleMIDIMessage('test', data), bind: bindMIDIInputs };
    setupController({
      getView: () => editorView,
      getStore: () => instanceStore,
      getSourceMap: () => lastParseResult?.sourceMap || null,
      getColors: () => currentSectionColors,
    });

    // First parse + panel + audio configuration. An unreadable draft
    // must not be overwritten with the seed just by opening the page.
    applyParseResult(parser.parse(getDocumentText()));
    refreshStatus();

    document.getElementById('help-trigger')?.addEventListener('click', toggleHelp);
    setGuideExampleHandler(text => {
      guideScores.add(text);
      switchTo(editorView, null, text, { opened: 'a guide example' });
      // Keep the notice and its way back in view on phones.
      document.querySelector('.container').scrollTop = 0;
    });
    wireTopBar();
    wireFileDrop();
    // A reload can beat the typing debounce.
    window.addEventListener('pagehide', () => {
      if (syncTimer !== null) autosaveDocument(getDocumentText());
    });
    connectMIDIIfAllowed();
    initLayout({
      starters: PRESETS.filter(preset => !preset.experimental).map(preset => ({
        name: preset.name,
        description: preset.description,
        run: () => openStarter(editorView, preset),
      })),
    });
    showOctave();

    initClaudePanel({ getDoc: getDocumentText, setDoc: setDocumentText });

    // A link pasted into a tab that already has Clarity open
    async function openLocation(initialDoc, starter) {
      const ok = await openShareLink(editorView, initialDoc, starter);
      if (ok && new URLSearchParams(location.search).get('view') === 'fourths') playSurface.open({ focus: false, mode: 'fourths' });
    }
    // Only a genuinely empty storage slot should trigger a suggested
    // starter. Opening one over an unreadable record would replace it.
    openLocation(saved, library.hasDraftRecord() ? undefined : import.meta.env.VITE_CLARITY_STARTER);
    window.addEventListener('hashchange', () => openShareLink(editorView));
  } catch (error) {
    console.error('Error during initialization:', error);
  }
});
