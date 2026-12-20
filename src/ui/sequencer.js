import { isolateHistory, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { markLoopLine } from '../editor/editor.js';
import { selectionLine } from '../editor/selection-audition.js';
import { createSelectionAudition } from './selection-audition.js';
import { addLoop, addPhrase, addSong, addTrack, appendSteps, extendStep, changeStep, changeTempo, changeTrackVolume, loopSounds } from '../editor/loop-edits.js';
import { MAX_LOOP_STEPS, MAX_LOOP_TRACKS } from '../dsl/loop.js';
import { TrackPlayer } from '../engine/track-player.js';
import { trackInk } from './section-colors.js';
import { loopFeedback } from './loop-feedback.js';
import { createTrackList } from './track-list.js';
import { createSongMap } from './song-map.js';
import { midiToNoteName } from '../engine/engine.js';
import { DUSK_PHRASE } from '../presets.js';
import { PARTS_ACTION } from '../editor/instrument-choice.js';
import { createInstrumentAudition } from './instrument-audition.js';
import { templatesForScore, WIRE_INSTRUMENTS } from '../track-instruments.js';
import './sequencer.css';

const el = id => document.getElementById('loop-' + id);
const section = document.getElementById('sequencer');
const keyboard = document.getElementById('virtual-keyboard');
const entry = document.querySelector('[data-action="loop"]');
const viewport = section.querySelector('.loop-viewport');
const track = section.querySelector('.loop-track');
const shortNames = {
  major: 'maj', minor: 'min', major7: 'maj7', minor7: 'm7', dominant7: '7',
  diminished: 'dim', diminished7: 'dim7', augmented: 'aug', major6: 'maj6',
  minor6: 'm6', minor7b5: 'm7♭5', major9: 'maj9', minor9: 'm9',
};

function make(tag, cls, label = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = label;
  return node;
}

// Quiet guide dots mark the roots in the selected phrase, in every
// octave. The moving underline still means "sounding now".
function markPhrase(loop) {
  const pitchClass = note => note?.replace(/-?\d+$/, '');
  const pitches = new Set(loop?.events.filter(e => e.midi != null).map(e => pitchClass(midiToNoteName(e.midi))));
  for (const key of keyboard.querySelectorAll('.key-label')) {
    const pitch = pitchClass(key.dataset.note);
    key.classList.toggle('phrase-key', !key.classList.contains('has-definition') && pitches.has(pitch));
  }
}

function drawTrack(loop) {
  markPhrase(loop);
  const notes = el('notes');
  const ruler = el('ruler');
  notes.replaceChildren();
  ruler.replaceChildren();
  const count = loop.length;
  section.style.setProperty('--steps', count);
  // Size the smallest subdivision for its label. Long phrases scroll
  // horizontally without distorting durations or breaking a held root.
  let minStep = 17, compact = 15;
  loop.events.forEach((event, index) => {
    const { pitch, chord, duration, start, groupLine } = event;
    const tied = groupLine != null && loop.events[index - 1]?.groupLine === groupLine;
    const continues = groupLine != null && loop.events[index + 1]?.groupLine === groupLine;
    const root = pitch || 'rest';
    const text = [root, chord].filter(Boolean).join(' ');
    const button = make('button', 'loop-event');
    button.style.gridColumn = (start + 1) + ' / span ' + duration;
    button.title = text + ' · step ' + (start + 1) + ' · ' + duration + (duration === 1 ? ' step' : ' steps');
    button.setAttribute('aria-label', button.title);
    button.classList.toggle('is-rest', !pitch);
    button.classList.toggle('continues', continues);
    button.classList.toggle('tied', tied);
    button.append(make('span', 'loop-pitch', tied ? '' : root));
    const short = shortNames[chord] ?? chord;
    if (chord) {
      const harmony = make('span', 'loop-chord');
      harmony.classList.toggle('long-chord', chord.length > 5);
      harmony.append(make('span', 'chord-name', chord), make('span', 'chord-short', short));
      button.append(harmony);
    }
    notes.append(button);
    // The rest is also shown by a dashed line. In a dense phrase, let
    // that line carry the meaning instead of expanding every single step.
    const width = pitch ? Math.max(root.length * 12 + 8, (short?.length || 0) * 9 + 12) : 0;
    minStep = Math.max(minStep, Math.ceil(width / duration));
    const labelWidth = pitch ? Math.max(root.length * 9 + 4, (short?.length || 0) * 6 + 4) : 0;
    compact = Math.max(compact, Math.ceil(labelWidth / duration));
  });
  section.style.setProperty('--step-width', minStep + 'px');
  section.style.setProperty('--compact-step', compact + 'px');
  const perBar = 1 / loop.step;
  for (let i = 0; i < count; i++) {
    const bar = i % perBar === 0;
    const beat = (i * 4) % perBar === 0;
    const label = bar && (perBar > 1 || i % 4 === 0) ? String(1 + i / perBar) : '';
    ruler.append(make('span', bar ? 'bar' : beat ? 'beat' : '', label));
  }
}

// All edits are ordinary document transactions. Playback owns its current
// score until the audio clock crosses a boundary. The cursor stays independent.
export function createSequencer({ engine, view, flush, updateDisplay, getInstrument, prepareVoice, onPlaying }) {
  const bpm = el('bpm');
  const beatMutes = el('beat-mutes');
  const queuedMutes = new Set();
  const player = new TrackPlayer(engine);
  const parts = createTrackList(el('parts'), player, selectTrack, toggleMute);
  const map = createSongMap(el('song'), line => {
    if (!valid || dirty || player.songPending) return;
    jump(line);
    view.focus();
  }, () => {
    player.toggleSectionHold();
    map.paint(player.songPosition(), motion.matches);
  });
  // A flat loop is its own selected track. Multi-track scores reuse the
  // same editor gestures and ruler for whichever part has focus.
  let score = null, loop = null, shown = null, sourceMap, tempo = 100, valid = false;
  let pending = false, wasRunning = false;
  const tracks = () => score?.tracks ?? (score ? [score] : []);
  // A selection for each track survives visits to other tracks and to its
  // instrument definition. The editor owns these choices, not the transport.
  const choices = new Map();
  const partFor = t => choices.get(t.name) ?? t;
  const partList = () => score.tracks?.map(partFor);
  const playbackScore = () => {
    if (score.song || !choices.size) return score;
    // In free play, audition the chosen phrase on each track together.
    return { ...score, tracks: partList().map(t => t.phrases ? { ...t, phrases: undefined } : t) };
  };
  function choose(t, name) {
    const p = t.phrases.find(item => item.name === name) ?? t.phrases[0];
    const prev = choices.get(t.name);
    if (prev?.events === p.events && prev.phrases === t.phrases) return;
    choices.set(t.name, { ...t, phraseName: p.name, events: p.events, length: p.length });
  }
  function atLine(line) {
    const row = score?.song?.sections.find(s => s.line === line);
    if (row?.phrases) {
      for (const t of score.tracks) if (Object.hasOwn(row.phrases, t.name)) choose(t, row.phrases[t.name]);
      const active = row.tracks.includes(loop?.name) ? loop.name : row.tracks[0];
      return partFor(score.tracks.find(t => t.name === active));
    }
    const t = score?.tracks?.find(t => t.line <= line && line <= t.endLine);
    if (!t) return;
    const name = sourceMap.lineToNode(line)?.phrase;
    if (name) choose(t, name);
    return partFor(t);
  }
  let performing = false;
  let writing = false, selected = null, frame = 0, highlighted = null;
  let undoSteps = 0, editing = false, dirty = false;
  const doc = () => view.state.doc;
  const cursor = () => selectionLine(view.state);
  const picked = () => selected == null ? null
    : loop?.events.find(e => e.line === selected || e.groupLine === selected);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const touch = matchMedia('(pointer: coarse)');
  const picker = el('instrument');
  const browse = new Option('parts…', PARTS_ACTION);
  const audition = createInstrumentAudition({
    engine, player, picker, keyboard, doc, tracks, edit, flush, prepareVoice,
    selection: () => view.state.selection.main,
    track: () => loop, tempo: () => tempo, arranged: () => !!score?.song,
    enterTry() { if (writing) mode(false); },
  });
  let listed, colors, hasGlobal = true;
  const hear = createSelectionAudition({
    engine, view, prepareVoice, flush, refresh, tempo: () => tempo,
    track: () => valid && !dirty && !writing && !performing && !player.running &&
      loop && !player.isMuted(loop.name) && (loop.instrument || hasGlobal) ? loop : null,
  });
  const phrase = el('phrase');

  // Reuse a definition by name, or copy a fresh, independent patch into
  // the score. A shared document never depends on a local sound library.
  function updateInstruments() {
    const sounds = loopSounds(engine.store);
    hasGlobal = sounds.hasGlobal;
    const defined = make('optgroup', '');
    defined.label = 'in this score';
    if (hasGlobal) defined.append(new Option('global patch', ''));
    else if (score.tracks.some(t => !t.instrument)) {
      const prompt = new Option('choose sound', '');
      prompt.disabled = true;
      defined.append(prompt);
    }
    for (const name of sounds.names) defined.append(new Option(name, name));
    const strings = make('optgroup', '');
    strings.label = 'Wire';
    const templates = make('optgroup', '');
    templates.label = 'new instrument';
    for (const name of templatesForScore(engine.store)) {
      const group = Object.hasOwn(WIRE_INSTRUMENTS, name) ? strings : templates;
      group.append(new Option('+ ' + name, 'new:' + name));
    }
    picker.replaceChildren(defined, browse, strings, templates);
  }

  function status() {
    const running = player.running;
    if (wasRunning !== running) onPlaying?.(running);
    wasRunning = running;
    pending = player.pending;
    const full = loop.length >= MAX_LOOP_STEPS;
    const inSong = t => !score.song || score.song.sections.some(s => s.tracks.includes(t.name)
      && (!t.phraseName || s.phrases?.[t.name] === t.phraseName));
    const sounds = t => t.events.some(e => e.midi != null);
    const hasNotes = tracks().some(t => !score.song ? sounds(partFor(t))
      : t.phrases ? t.phrases.some(p => sounds(p) && inSong({ name: t.name, phraseName: p.name }))
      : inSong(t) && sounds(t));
    const editable = valid && !player.songPending && !player.pendingFor(loop.name);
    const trackIndex = tracks().findIndex(t => t.name === loop.name);
    const ink = trackInk(loop, Math.max(0, trackIndex), colors);
    keyboard.style.setProperty('--track-ink', ink);
    section.style.setProperty('--track-ink', ink);
    map.sync(score, tempo, valid, player.songPending);
    const play = el('play');
    const action = running ? 'stop' : 'play';
    play.disabled = !running && (!valid || !hasNotes);
    play.setAttribute('aria-label', (running ? 'Stop ' : 'Play ') + (score.song ? 'song' : 'loop'));
    play.querySelector('span').textContent = action;
    play.querySelector('path').setAttribute('d', running ? 'M2 2H18V18H2Z' : 'M3 1L19 10 3 19Z');
    el('try').setAttribute('aria-pressed', !writing);
    el('write').setAttribute('aria-pressed', writing);
    parts.sync(partList(), loop.name, valid, hasGlobal, colors);
    el('write').disabled = !valid || performing;
    el('undo').hidden = !writing || !undoSteps;
    el('extend').hidden = el('rest').hidden = !writing;
    el('rest').disabled = full;
    el('extend').disabled = full || !picked()?.pitch;
    el('unit').disabled = bpm.disabled = el('volume').disabled = !valid;
    el('unit').value = '1/' + 1 / loop.step;
    el('level').hidden = el('mute-mode').hidden = !score.tracks;
    for (const name of queuedMutes) if (!player.mutePending(name)) queuedMutes.delete(name);
    el('sound').hidden = !score.tracks;
    picker.disabled = !editable;
    browse.disabled = !editable || !score.tracks || !loop.length || performing;
    audition.sync(browse.disabled);
    picker.value = audition.value ?? loop.instrument ?? '';
    el('edit').disabled = !valid;
    el('edit').hidden = !loop.instrument;
    el('add').hidden = !score.tracks && !loop.length;
    el('add').disabled = !valid || tracks().length >= MAX_LOOP_TRACKS;
    el('add-phrase').hidden = !score.tracks || !!loop.phrases;
    el('add-phrase').disabled = !valid;
    phrase.hidden = !loop.phrases;
    if (loop.phrases) {
      if (loop.phrases !== listed) {
        listed = loop.phrases;
        phrase.replaceChildren(...listed.map(p => new Option(p.name, p.name)), new Option('+ phrase', ''));
      }
      phrase.value = shown.phraseName ?? loop.phraseName;
      phrase.disabled = !valid || (running && !!score.song);
    }
    el('arrange').hidden = !score.tracks || !!score.song || !tracks().some(t => (t.phrases ?? [t]).some(sounds));
    el('arrange').disabled = !valid;
    if (document.activeElement !== el('volume')) el('volume').value = loop.volume ?? 100;
    if (document.activeElement !== bpm) bpm.value = tempo;
    const readOnly = !valid || dirty || !changeTempo(doc(), sourceMap, tempo);
    bpm.readOnly = readOnly;
    bpm.title = readOnly ? 'Change tempo in the editor' : 'Set tempo in the score';
    const bars = shown.length * shown.step;
    const n = shown.length;
    el('count').textContent = bars && Number.isInteger(bars)
      ? bars + (bars === 1 ? ' bar' : ' bars')
      : n + (n === 1 ? ' step' : ' steps');
    el('name').textContent = score.name;
    el('name').disabled = !valid;
    el('empty').hidden = n > 0 || !valid;
    el('example').disabled = !editable || (running && !!score.song);
    viewport.hidden = !n;
    el('status').textContent = !valid ? (running ? (score.song ? 'playing last valid song' : 'playing last valid loop') : 'check the score')
      : player.songPending ? 'song changes on next play'
      : player.tempoPending ? 'tempo next bar'
      : pending ? (score.tracks ? 'changes next repeat' : 'changes next loop')
      : queuedMutes.size ? 'mute changes next beat'
      : writing ? (full ? 'track full' : 'append to ' + loop.name)
      : !running && !inSong(loop) ? (loop.phraseName ? 'phrase missing from song' : 'track missing from song')
      : score.tracks && tracks().every(t => player.isMuted(t.name)) ? 'all tracks muted'
      : player.isMuted(loop.name) ? 'track muted'
      : running ? 'playing' : '';
    el('status').classList.toggle('is-playing', el('status').textContent === 'playing');
    el('status').classList.toggle('mute-queued', el('status').textContent === 'mute changes next beat');
    for (const button of el('notes').children) button.disabled = !editable;
    hear.sync();
  }

  function highlight(event) {
    if (highlighted === event) return;
    highlighted = event;
    for (const [i, button] of Array.from(el('notes').children).entries()) {
      button.classList.toggle('current', !!event && shown?.events[i] === event);
    }
    const note = event?.pitch ? midiToNoteName(event.midi) : null;
    if (event && !player.running && !hear.available) {
      const left = event.start / shown.length * track.clientWidth;
      const right = (event.start + event.duration) / shown.length * track.clientWidth;
      if (left < viewport.scrollLeft || right > viewport.scrollLeft + viewport.clientWidth) {
        viewport.scrollLeft = Math.max(0, Math.min(left, right - viewport.clientWidth + 10));
      }
    }
    for (const key of keyboard.querySelectorAll('.key-label')) {
      const root = note && key.dataset.note === note && !key.dataset.chord;
      const harmony = event?.chord && key.dataset.harmony === event.chord;
      key.classList.toggle('loop-key', !!(root || harmony));
    }
    updateDisplay();
  }

  function paint() {
    frame = 0;
    if (!loop) {
      markLoopLine(view, null);
      return;
    }
    const song = player.songPosition();
    const pos = player.position(loop.name);
    // A silent phrase has no clock position. Show its empty ruler while
    // it is selected by the song, even if the last edited phrase had notes.
    const name = song?.section.phrases?.[loop.name];
    let audible = pos?.loop ?? loop;
    if (!pos && name && loop.phrases && !player.songPending) {
      const p = loop.phrases.find(item => item.name === name);
      if (p && !p.length) audible = shown?.events === p.events ? shown
        : { ...loop, phraseName: p.name, events: p.events, length: 0 };
    }
    if (shown !== audible) {
      shown = audible;
      drawTrack(shown);
      status();
    } else if (pending !== player.pending || wasRunning !== player.running ||
      (queuedMutes.size && [...queuedMutes].some(name => !player.mutePending(name)))) status();
    map.paint(song, motion.matches);
    parts.paint(motion.matches, song?.section);
    const trial = audition.preview;
    audition.tick(trial ?? pos, motion.matches);
    const present = !song || song.section.tracks.includes(loop.name);
    const passage = hear.tick();
    const event = pos ? (present ? pos.event : null)
      : (!player.running && valid ? (hear.available ? passage : picked()) : null);
    const silent = player.isMuted(loop.name) || (trial?.loop ?? audible).volume === 0;
    const cue = loopFeedback(event, trial, silent || !present);
    highlight(cue.event);
    const mapped = valid && !dirty && !player.songPending;
    markLoopLine(view, mapped && !player.pendingFor(loop.name) ? cue.line : null,
      mapped ? song?.section.line : null);
    const head = el('head');
    head.hidden = !pos || !present;
    // Schedule from the state we just showed. If the clock crosses the
    // coda during this paint, one last frame still releases the screen.
    if (wasRunning || passage) frame = requestAnimationFrame(paint);
    if (!pos || !present) return;
    const fraction = (motion.matches ? event.start : pos.step) / shown.length;
    head.style.left = fraction * 100 + '%';
    const x = fraction * track.clientWidth;
    if (x < viewport.scrollLeft || x > viewport.scrollLeft + viewport.clientWidth) {
      viewport.scrollLeft = Math.max(0, x - 20);
    }
  }

  // Panel changes can run inside CodeMirror's update listener. Paint the
  // matching source decoration after that transaction has completed.
  function refresh() {
    if (loop) status();
    else if (wasRunning) {
      wasRunning = false;
      onPlaying?.(false);
    }
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function sync(result, sectionColors) {
    audition.cancel();
    dirty = false;
    valid = result.success;
    sourceMap = result.sourceMap;
    if (valid) {
      colors = sectionColors;
      score = result.loop;
      if (score?.tracks) updateInstruments();
      else if (score) hasGlobal = loopSounds(engine.store).hasGlobal;
      for (const name of choices.keys()) {
        if (!score?.tracks?.some(t => t.name === name && t.phrases)) choices.delete(name);
      }
      for (const t of score?.tracks ?? []) if (t.phrases) choose(t, choices.get(t.name)?.phraseName);
      const fallback = tracks().find(t => t.name === loop?.name) ?? tracks()[0];
      loop = (performing ? null : atLine(cursor())) ?? (fallback ? partFor(fallback) : null);
      tempo = result.loopTempo;
      if (!tracks().some(t => (t.phrases ?? [t]).some(p => p.length))) player.stop();
      else if (player.running) player.queue(playbackScore(), tempo);
      if (!score?.tracks) player.clearMutes();
    } else {
      player.queue(null);
      writing = false;
    }
    if (!loop) {
      player.stop();
      writing = false;
      selected = null;
      highlight(null);
      hear.sync();
    }
    section.hidden = !loop;
    if (!loop) el('more').setAttribute('aria-expanded', 'false');
    entry.textContent = loop ? 'loop' : '+ loop';
    entry.title = loop ? 'Go to the loop in the editor' : 'Add a loop to this instrument';
    selected = valid && loop ? (performing ? loop.line : cursor()) : null;
    const current = (loop && player.position(loop.name)?.loop) ?? loop;
    if (shown !== current) {
      shown = current;
      if (shown) drawTrack(shown);
      else markPhrase(null);
    }
    refresh();
  }

  function stop() {
    hear.cancel();
    audition.cancel();
    player.stop();
    writing = false;
    selected = null;
    if (shown !== loop && loop) {
      shown = loop;
      drawTrack(loop);
    }
    refresh();
  }

  function toggle() {
    flush();
    if (player.running) {
      if (!audition.tapeOpen) return stop();
      player.stop();
      refresh();
      return;
    }
    if (!loop || !valid || el('play').disabled) return;
    writing = false;
    player.start(playbackScore(), tempo);
    audition.play();
    refresh();
  }

  function mode(write) {
    if (performing) return;
    flush();
    if (!valid || !loop) return;
    if (write) {
      // Write into the phrase visible on the ruler when playback stops.
      if (player.running && shown.phraseName && loop.phrases && !player.songPending) {
        choose(loop, shown.phraseName);
        loop = partFor(loop);
      }
      stop();
      selected = loop.events.find(e => e.line === cursor())?.line ?? loop.events.at(-1)?.line;
    }
    writing = write;
    highlighted = null;
    refresh();
    keyboard.focus({ preventScroll: true });
  }

  function jump(line, alignTop = false) {
    const anchor = doc().line(line).to;
    view.dispatch({
      selection: { anchor }, scrollIntoView: !alignTop,
      effects: alignTop ? EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 20 }) : [],
    });
    selected = line;
    refresh();
  }

  function select(line) {
    if (!performing && !view.state.selection.main.empty) line = cursor();
    if (!loop) return;
    if (selected === line) {
      // A range can become complete or collapse without changing lines.
      hear.sync();
      if (!frame) frame = requestAnimationFrame(paint);
      return;
    }
    const next = valid && !dirty && atLine(line);
    if (next && next !== loop) {
      const browsing = audition.tapeOpen;
      audition.cancel();
      loop = next;
      if (browsing) requestAnimationFrame(audition.openTape);
      if (player.running && !score.song && loop.phrases) player.queue(playbackScore(), tempo);
      shown = player.position(loop.name)?.loop ?? loop;
      drawTrack(shown);
      viewport.scrollLeft = 0;
    }
    selected = line;
    refresh();
  }

  // Performance follows the chosen track without moving the editor caret,
  // changing its history, or interrupting an already running song.
  function setPerforming(enabled) {
    performing = enabled;
    if (enabled) {
      writing = false;
      audition.cancel();
    } else select(cursor());
    refresh();
  }

  function selectTrack(name) {
    flush();
    const part = tracks().find(t => t.name === name);
    if (!valid || !part) return;
    const current = player.position(name)?.loop ?? partFor(part);
    const target = part.phrases?.find(p => p.name === current.phraseName);
    if (performing) return select(target?.line ?? part.line);
    jump(target?.line ?? part.line, true);
    if (writing || touch.matches || document.activeElement === keyboard) keyboard.focus({ preventScroll: true });
    else view.focus();
  }

  function toggleMute(name) {
    if (beatMutes.checked && player.running) {
      player.toggleMuteOnBeat(name);
      if (player.mutePending(name)) queuedMutes.add(name);
    } else player.setMuted(name, !player.isMuted(name));
    refresh();
    updateDisplay();
  }

  beatMutes.onchange = () => {
    if (!beatMutes.checked) {
      for (const name of queuedMutes) player.setMuted(name, player.isMuted(name));
      refresh();
    }
  };

  function newTrack() {
    flush();
    if (!valid || !score) return;
    const changes = addTrack(doc(), score, { store: engine.store, instrument: loop.instrument });
    if (!changes) return;
    stop();
    edit(changes);
    mode(true);
  }

  function edit(changes) {
    if (!changes) return;
    const first = Array.isArray(changes) ? changes[0] : changes;
    editing = true;
    try {
      view.dispatch({
        changes, userEvent: 'input.loop', annotations: isolateHistory.of('full'),
        // A tempo edit from the playing surface should map the current
        // selection through the edit without jumping to the master.
        selection: performing ? undefined : { anchor: first.from + first.insert.length },
        scrollIntoView: !performing,
      });
      undoSteps++;
      flush();
    } finally {
      editing = false;
    }
  }

  function undoStep() {
    if (!undoSteps) return;
    editing = true;
    try {
      if (undo(view)) undoSteps--;
      flush();
    } finally {
      editing = false;
    }
  }

  function open() {
    flush();
    if (!valid) return view.focus();
    if (loop) {
      jump(score.line);
      view.focus();
    } else {
      edit(addLoop(doc(), { store: engine.store, instrument: getInstrument?.() }));
      mode(true);
    }
  }

  function append(lines) {
    if (!valid || !loop || loop.length >= MAX_LOOP_STEPS) return;
    edit(appendSteps(doc(), loop, lines, loop.phraseName));
  }

  function record(midi, keyScope, chordScopes = null) {
    if (!writing) return;
    flush();
    if (!writing || !valid) return;
    const pitch = midiToNoteName(midi);
    const chord = engine._chordSpec(pitch, keyScope, chordScopes);
    const intervals = Object.hasOwn(engine.chordTable, chord) && engine.chordTable[chord];
    if (intervals && intervals.some(n => midi + n > 127)) {
      el('status').textContent = 'choose a lower root';
      return;
    }
    append(['note ' + pitch + (intervals ? ' chord ' + chord : '')]);
  }

  const more = el('more');
  more.onclick = () => {
    more.setAttribute('aria-expanded', more.getAttribute('aria-expanded') !== 'true');
    if (loop && !player.running) {
      highlighted = null;
      refresh();
    }
  };
  el('play').onclick = toggle;
  el('name').onclick = open;
  el('add').onclick = newTrack;
  function newPhrase() {
    flush();
    if (!valid || !score?.tracks) return;
    stop();
    edit(addPhrase(doc(), loop, score.song));
    mode(true);
  }
  el('add-phrase').onclick = newPhrase;
  phrase.onchange = () => {
    const name = phrase.value;
    if (!name) return newPhrase();
    flush();
    const next = loop?.phrases?.find(p => p.name === name);
    if (!valid || !next) return;
    jump(next.line, true);
    if (writing) keyboard.focus({ preventScroll: true });
    else view.focus();
  };
  el('arrange').onclick = () => {
    flush();
    if (!valid || !score?.tracks || score.song) return;
    stop();
    edit(addSong(doc(), score));
    view.focus();
  };
  el('try').onclick = () => mode(false);
  el('write').onclick = () => mode(true);
  el('undo').onclick = () => { undoStep(); keyboard.focus(); };
  el('rest').onclick = () => { append(['rest']); keyboard.focus(); };
  el('extend').onclick = () => {
    if (picked()?.pitch) edit(extendStep(doc(), picked()));
    keyboard.focus();
  };
  el('example').onclick = () => { append(DUSK_PHRASE); mode(false); };
  el('unit').onchange = () => edit(changeStep(doc(), loop, el('unit').value));
  bpm.onfocus = bpm.onclick = () => {
    if (!bpm.readOnly) bpm.select();
  };
  // Keep WebKit's tap-generated mouseup from collapsing the selection.
  bpm.onmouseup = e => {
    if (!bpm.readOnly && e.button === 0) e.preventDefault();
  };
  bpm.onchange = () => {
    if (bpm.value && bpm.validity.valid) edit(changeTempo(doc(), sourceMap, bpm.value));
    bpm.value = tempo;
  };
  bpm.onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  el('volume').onchange = () => {
    const volume = el('volume');
    if (volume.value && volume.validity.valid) edit(changeTrackVolume(doc(), loop, String(volume.valueAsNumber)));
    volume.value = loop.volume ?? 100;
  };
  el('volume').onkeydown = bpm.onkeydown;
  el('edit').onclick = () => {
    flush();
    if (!valid || !loop?.instrument) return;
    const line = sourceMap.nodeToLine({ kind: 'trigger', scopeKey: 'instrument_' + loop.instrument });
    if (line) {
      jump(line, true);
      view.focus();
    }
  };
  el('notes').onclick = e => {
    const button = e.target.closest('button');
    if (!button || button.disabled || dirty || player.songPending) return;
    const event = shown.events[Array.from(el('notes').children).indexOf(button)];
    jump(event.line);
    player.audition(loop, event, tempo, audition.patch);
    if (writing) keyboard.focus();
    else if (!player.running) view.focus();
  };
  // Clicking Stop while holding a computer key must not blur the keyboard.
  section.addEventListener('mousedown', e => {
    if (e.target.closest('button') && document.activeElement === keyboard) e.preventDefault();
  });
  keyboard.addEventListener('keydown', e => {
    if (!loop || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === ' ' || (writing && e.key === 'Backspace')) {
      e.preventDefault();
      if (!e.repeat) e.key === ' ' ? toggle() : undoStep();
    }
  });
  return {
    sync, stop, record, open, toggle, select, setPerforming, hearSelection: hear.toggle,
    browseParts() {
      flush();
      if (performing || !valid || !score?.tracks || !loop?.length || browse.disabled) return false;
      return audition.browseParts();
    },
    get currentTrack() { return shown ?? loop; },
    get trackIndex() { return tracks().findIndex(t => t.name === loop?.name); },
    reset() {
      audition.cancel();
      player.clearMutes();
      choices.clear();
      // The outgoing ruler still owns its highlights until sync draws
      // the replacement or clears it for a score without a loop.
      score = loop = null;
      hear.sync();
    },
    changed() {
      audition.cancel();
      dirty = true;
      hear.sync();
      if (!editing) undoSteps = 0;
    },
    get events() {
      if (hear.event) return [hear.event];
      const song = player.songPosition();
      return tracks().filter(t => !player.isMuted(t.name) && (!song || song.section.tracks.includes(t.name)))
        .map(t => (t.name === loop?.name && audition.preview) || player.position(t.name))
        .filter(pos => pos && pos.loop.volume !== 0)
        .map(pos => pos.event);
    },
    get hasLoop() { return !!loop; },
    get instrument() { return loop?.instrument; },
    get writing() { return writing; },
    get keyInstrument() {
      const patch = audition.patch;
      return patch === undefined ? loop?.instrument : patch;
    },
    get running() { return player.running; },
  };
}
