import { isolateHistory, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { markLoopLine } from '../editor/editor.js';
import { addLoop, addPhrase, addSong, addTake, addTrack, appendSteps, changeQuantize, changeTempo, changeTrackInstrument, changeTrackVolume, noteToRest, refineGrid, resizeNote, restToNote, setLength, snapNotes } from '../editor/loop-edits.js';
import { timing } from '../engine/loop-player.js';
import { createTake } from './loop-recorder.js';
import { MAX_LOOP_STEPS, MAX_LOOP_TRACKS } from '../dsl/loop.js';
import { TrackPlayer } from '../engine/track-player.js';
import { createTrackList } from './track-list.js';
import { createSongMap } from './song-map.js';
import { midiToNoteName } from '../engine/engine.js';
import { DUSK_PHRASE } from '../presets.js';
import { newInstrument, TRACK_INSTRUMENTS } from '../track-instruments.js';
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

// Notes are drawn where they sound: off-grid timing shows as a note set a
// little before or after its step, fractional lengths as part of a step,
// and overlapping notes on lanes below. A heavier bar is a harder note.
function layout(loop) {
  const placed = loop.events.map(e => ({ event: e, ...timing(e, loop.quantize, loop.length) }));
  const loose = placed.some(p => !Number.isInteger(p.start) || !Number.isInteger(p.duration));
  const fine = loose ? Math.max(1, Math.min(8, Math.floor(4096 / Math.max(1, loop.length)))) : 1;
  const ends = [];
  const order = [...placed].sort((a, b) => a.start - b.start);
  for (const p of order) {
    let lane = ends.findIndex(end => end <= p.start + 1e-9);
    if (lane < 0) lane = ends.length;
    ends[lane] = p.start + p.duration;
    p.lane = lane;
  }
  return { placed, fine };
}

function drawTrack(loop) {
  const notes = el('notes');
  const ruler = el('ruler');
  notes.replaceChildren();
  ruler.replaceChildren();
  const count = loop.length;
  const { placed, fine } = layout(loop);
  section.style.setProperty('--steps', count);
  section.style.setProperty('--cols', Math.max(1, Math.round(count * fine)));
  // Size the smallest subdivision for its label. Long phrases scroll
  // horizontally without distorting durations or breaking a held root.
  let minStep = 17, compact = 15;
  loop.events.forEach((event, index) => {
    const { pitch, chord, groupLine } = event;
    const { start, duration, lane } = placed[index];
    const tied = groupLine != null && loop.events[index - 1]?.groupLine === groupLine;
    const continues = groupLine != null && loop.events[index + 1]?.groupLine === groupLine;
    const root = pitch || 'rest';
    const text = [root, chord].filter(Boolean).join(' ');
    const button = make('button', 'loop-event');
    const from = Math.min(Math.round(start * fine), Math.round(count * fine) - 1);
    const span = Math.max(1, Math.min(Math.round(duration * fine), Math.round(count * fine) - from));
    button.style.gridColumn = (from + 1) + ' / span ' + span;
    button.style.gridRow = String(lane + 1);
    if (event.velocity != null) button.style.setProperty('--weight', (2 + Math.round(8 * event.velocity / 127)) + 'px');
    const steps = Math.round(event.duration * 100) / 100;
    const detail = [
      'step ' + (event.start + 1) + (event.late ? (event.late > 0 ? ' + ' : ' − ') + Math.abs(event.late) : ''),
      steps + (steps === 1 ? ' step' : ' steps'),
      event.velocity != null ? 'velocity ' + event.velocity : '',
    ].filter(Boolean).join(' · ');
    button.title = text + ' · ' + detail;
    button.setAttribute('aria-label', button.title);
    button.classList.toggle('is-rest', !pitch);
    button.classList.toggle('continues', continues);
    button.classList.toggle('tied', tied);
    button.classList.toggle('off-grid', !!event.late && loop.quantize !== 100);
    button.append(make('span', 'loop-pitch', tied ? '' : root));
    const short = shortNames[chord] ?? chord;
    if (chord) {
      const harmony = make('span', 'loop-chord');
      harmony.classList.toggle('long-chord', chord.length > 5);
      harmony.append(make('span', 'chord-name', chord), make('span', 'chord-short', short));
      button.append(harmony);
    }
    // Drag the right edge to change the note's length.
    button.append(make('span', 'loop-grip'));
    notes.append(button);
    // The rest is also shown by a dashed line. In a dense phrase, let
    // that line carry the meaning instead of expanding every single step.
    const width = pitch ? Math.max(root.length * 12 + 8, (short?.length || 0) * 9 + 12) : 0;
    const room = Math.max(1, duration);
    minStep = Math.max(minStep, Math.min(60, Math.ceil(width / room)));
    const labelWidth = pitch ? Math.max(root.length * 9 + 4, (short?.length || 0) * 6 + 4) : 0;
    compact = Math.max(compact, Math.min(40, Math.ceil(labelWidth / room)));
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

// A short tick on the audio clock: higher on the bar.
function click(context, when, accent) {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.value = accent ? 1760 : 1320;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.2, when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
  osc.connect(gain).connect(context.destination);
  osc.start(when);
  osc.stop(when + 0.05);
}

// All edits are ordinary document transactions. Playback owns its current
// score until the audio clock crosses a boundary. The cursor stays independent.
export function createSequencer({ engine, view, flush, updateDisplay }) {
  const bpm = el('bpm');
  const player = new TrackPlayer(engine);
  const parts = createTrackList(el('parts'), player, selectTrack, toggleMute);
  const map = createSongMap(el('song'), line => {
    if (!valid || dirty || player.songPending) return;
    jump(line);
    view.focus();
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
    // While recording, the chosen phrases loop freely, even with a song.
    if (take) return { ...score, song: null, tracks: partList()?.map(t => t.phrases ? { ...t, phrases: undefined } : t) };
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
  let writing = false, selected = null, frame = 0, highlighted = null;
  // Recording: the take being played, the metronome, and a rest that the
  // next written note replaces (picked by clicking it in the strip).
  let take = null, metronome = null, clickOn = true, takes = false, armedRest = null, noteLength = null;
  let undoSteps = 0, editing = false, dirty = false;
  const doc = () => view.state.doc;
  const cursor = () => doc().lineAt(view.state.selection.main.head).number;
  const picked = () => selected == null ? null
    : loop?.events.find(e => e.line === selected || e.groupLine === selected);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const picker = el('instrument');
  const phrase = el('phrase');
  let listed;

  // Reuse a definition by name, or copy a fresh, independent patch into
  // the score. A shared document never depends on a local sound library.
  function updateInstruments() {
    const defined = make('optgroup', '');
    defined.label = 'in this score';
    defined.append(new Option('global patch', ''));
    for (const key of engine.store.getTriggersByType('instrument')) {
      const name = key.slice('instrument_'.length);
      defined.append(new Option(name, name));
    }
    const templates = make('optgroup', '');
    templates.label = 'new instrument';
    for (const name of Object.keys(TRACK_INSTRUMENTS)) {
      templates.append(new Option('+ ' + name, 'new:' + name));
    }
    picker.replaceChildren(defined, templates);
  }

  function status() {
    const running = player.running;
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
    parts.sync(partList(), loop.name, valid);
    map.sync(score, tempo, valid, player.songPending);
    const play = el('play');
    const action = running ? 'stop' : 'play';
    play.disabled = !running && (!valid || !hasNotes);
    play.setAttribute('aria-label', (running ? 'Stop ' : 'Play ') + (score.song ? 'song' : 'loop'));
    play.querySelector('span').textContent = action;
    play.querySelector('path').setAttribute('d', running ? 'M2 2H18V18H2Z' : 'M3 1L19 10 3 19Z');
    el('try').setAttribute('aria-pressed', !writing);
    el('write').setAttribute('aria-pressed', writing);
    el('write').disabled = !valid;
    el('undo').hidden = !writing || !undoSteps;
    el('extend').hidden = el('rest').hidden = el('shorter').hidden = el('clear').hidden = !writing;
    el('rest').disabled = full;
    const note = picked();
    el('extend').disabled = full || !note;
    el('shorter').disabled = !note || note.duration <= 1;
    el('clear').disabled = !note?.pitch || note.groupLine != null;
    el('unit').disabled = bpm.disabled = el('volume').disabled = el('quantize').disabled = !valid;
    el('unit').value = '1/' + Math.round(1 / (noteLength ?? loop.step));
    if (document.activeElement !== el('quantize')) el('quantize').value = loop.quantize ?? 0;
    el('snap').hidden = !shown.events.some(e => e.late || !Number.isInteger(e.duration));
    el('snap').disabled = !valid;
    el('record').setAttribute('aria-pressed', !!take);
    el('record').disabled = !valid && !take;
    el('click').setAttribute('aria-pressed', clickOn);
    el('takes').hidden = !loop.phrases && !score.tracks;
    el('takes').setAttribute('aria-pressed', takes);
    el('level').hidden = !score.tracks;
    el('sound').hidden = !score.tracks;
    picker.disabled = el('edit').disabled = !valid;
    picker.value = loop.instrument ?? '';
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
    const counting = take && engine.audioContext.currentTime < take.origin;
    el('status').textContent = take ? (counting ? 'count-in' : 'recording')
      : !valid ? (running ? (score.song ? 'playing last valid song' : 'playing last valid loop') : 'check the score')
      : player.songPending ? 'song changes on next play'
      : player.tempoPending ? 'tempo next bar'
      : pending ? (score.tracks ? 'changes next repeat' : 'changes next loop')
      : writing ? (full ? 'track full' : armedRest ? 'next note fills the rest' : 'next step ' + (loop.length + 1))
      : !running && !inSong(loop) ? (loop.phraseName ? 'phrase missing from song' : 'track missing from song')
      : score.tracks && tracks().every(t => player.isMuted(t.name)) ? 'all tracks muted'
      : player.isMuted(loop.name) ? 'track muted'
      : running ? 'playing' : '';
    el('status').classList.toggle('is-playing', ['playing', 'recording'].includes(el('status').textContent));
    for (const button of el('notes').children) button.disabled = !editable;
  }

  function highlight(event) {
    if (highlighted === event) return;
    highlighted = event;
    for (const [i, button] of Array.from(el('notes').children).entries()) {
      button.classList.toggle('current', shown.events[i] === event);
    }
    const note = event?.pitch ? midiToNoteName(event.midi) : null;
    if (event && !player.running) {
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
    if (take) passes();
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
    } else if (pending !== player.pending || wasRunning !== player.running) status();
    map.paint(song, motion.matches);
    parts.paint(motion.matches, song?.section);
    const present = !song || song.section.tracks.includes(loop.name);
    const event = pos ? (present ? pos.event : null) : (!player.running && valid ? picked() : null);
    highlight(player.isMuted(loop.name) || audible.volume === 0 ? null : event);
    const mapped = valid && !dirty && !player.songPending;
    markLoopLine(view, mapped && !player.pendingFor(loop.name) ? event?.line : null,
      mapped ? song?.section.line : null);
    const head = el('head');
    head.hidden = !pos || !present;
    if (player.running) frame = requestAnimationFrame(paint);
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
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function sync(result) {
    dirty = false;
    valid = result.success;
    sourceMap = result.sourceMap;
    if (valid) {
      score = result.loop;
      if (score?.tracks) updateInstruments();
      for (const name of choices.keys()) {
        if (!score?.tracks?.some(t => t.name === name && t.phrases)) choices.delete(name);
      }
      for (const t of score?.tracks ?? []) if (t.phrases) choose(t, choices.get(t.name)?.phraseName);
      const fallback = tracks().find(t => t.name === loop?.name) ?? tracks()[0];
      loop = atLine(cursor()) ?? (fallback ? partFor(fallback) : null);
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
    }
    section.hidden = !loop;
    entry.textContent = loop ? 'loop' : '+ loop';
    entry.title = loop ? 'Go to the loop in the editor' : 'Add a loop to this instrument';
    selected = valid && loop ? cursor() : null;
    const current = (loop && player.position(loop.name)?.loop) ?? loop;
    if (shown !== current) {
      shown = current;
      if (shown) drawTrack(shown);
    }
    refresh();
  }

  // Write each pass just before the loop comes round, so the edit joins at
  // the wrap and the next pass already plays it (overdub). Notes played in
  // that last moment, or still held, go with the next pass.
  function passes() {
    const now = engine.audioContext.currentTime;
    const counting = now < take.origin;
    if (counting !== take.counting) {
      take.counting = counting;
      status();
    }
    if (counting) return;
    const wrap = take.origin + (Math.floor((now - take.origin) / take.period) + 1) * take.period;
    if (wrap - now < engine.transport.lookahead + 0.05 && take.written !== wrap) {
      take.written = wrap;
      writePass(now);
    }
  }

  function recordedPart() {
    const t = tracks().find(t => t.name === take.track);
    return t && partFor(t);
  }

  function writePass(now, all = false) {
    const lines = take.take(now, all);
    const part = recordedPart();
    if (!lines.length || !valid || !part) return;
    edit(appendSteps(doc(), part, lines, part.phraseName));
  }

  const lead = number => doc().line(number).text.match(/^[ \t]*/)[0];

  function startRecording() {
    flush();
    if (take) return stop();
    if (!valid || !loop) return;
    stop();
    writing = false;
    armedRest = null;
    const bar = Math.round(1 / loop.step);
    const span = loop.length || 2 * bar;
    const t = tracks().find(t => t.name === loop.name);
    if (takes && score.tracks && t) {
      if (!t.phrases) edit(addPhrase(doc(), t, score.song));
      const track = tracks().find(item => item.name === t.name);
      if (!valid || !track?.phrases) return;
      const added = addTake(doc(), track, span);
      edit(added.change);
      const fresh = tracks().find(item => item.name === t.name);
      if (!valid || !fresh) return;
      choose(fresh, added.name);
      loop = partFor(fresh);
    } else if (!loop.length) {
      const phrase = loop.phrases?.find(p => p.name === loop.phraseName);
      edit(phrase ? setLength(doc(), phrase, 2 * bar, lead(phrase.line) + lead(loop.line))
        : setLength(doc(), loop, 2 * bar));
      if (!valid || !loop?.length) return;
    }
    const context = engine.audioContext;
    const beat = 60 / tempo;
    const begin = context.currentTime + 0.1;
    take = createTake({ origin: begin + 4 * beat, seconds: 240 / tempo * loop.step, length: loop.length });
    take.track = loop.name;
    take.counting = true;
    player.start(playbackScore(), tempo, take.origin);
    // The click always counts in; after that it follows the click button.
    let n = 0, next = begin;
    const origin = take.origin;
    metronome = setInterval(() => {
      while (next < context.currentTime + 0.12) {
        if (clickOn || next < origin - 1e-6) click(context, next, n % 4 === 0);
        next = begin + ++n * beat;
      }
    }, 25);
    refresh();
    keyboard.focus({ preventScroll: true });
  }

  function stopRecording() {
    clearInterval(metronome);
    metronome = null;
    if (!take) return;
    const now = engine.audioContext.currentTime;
    if (now >= take.origin) writePass(now, true);
    take = null;
  }

  function stop() {
    stopRecording();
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
    if (player.running) return stop();
    if (!loop || !valid || el('play').disabled) return;
    writing = false;
    player.start(playbackScore(), tempo);
    refresh();
  }

  function mode(write) {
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

  function selectTrack(name) {
    flush();
    const part = tracks().find(t => t.name === name);
    if (!valid || !part) return;
    const current = player.position(name)?.loop ?? partFor(part);
    const target = part.phrases?.find(p => p.name === current.phraseName);
    jump(target?.line ?? part.line, true);
    if (writing || document.activeElement === keyboard) keyboard.focus({ preventScroll: true });
    else view.focus();
  }

  function toggleMute(name) {
    player.setMuted(name, !player.isMuted(name));
    refresh();
    updateDisplay();
  }

  function newTrack() {
    flush();
    if (!valid || !score) return;
    const changes = addTrack(doc(), score);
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
        selection: { anchor: first.from + first.insert.length },
        scrollIntoView: true,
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
      edit(addLoop(doc()));
      mode(true);
    }
  }

  function append(lines) {
    if (!valid || !loop || loop.length >= MAX_LOOP_STEPS) return;
    edit(appendSteps(doc(), loop, lines, loop.phraseName));
  }

  function record(midi, keyScope, chordScopes = null, { velocity = 127, inputId = null, ownChord = null } = {}) {
    if (!writing && !take) return;
    const pitch = midiToNoteName(midi);
    // A number key in key mode brings its step's chord
    const chord = ownChord || engine._chordSpec(pitch, keyScope, chordScopes);
    const intervals = Object.hasOwn(engine.chordTable, chord) && engine.chordTable[chord];
    if (take) {
      const now = engine.audioContext.currentTime;
      if (!take.accepts(now) || inputId == null) return;
      // A computer key has no touch; only a real keyboard writes velocity.
      const touch = inputId.startsWith('kb-') ? null : Math.max(1, Math.min(127, Math.round(velocity)));
      take.press(inputId, { midi, pitch, chord: intervals ? chord : null, on: now, velocity: touch });
      return;
    }
    flush();
    if (!writing || !valid) return;
    if (intervals && intervals.some(n => midi + n > 127)) {
      el('status').textContent = 'choose a lower root';
      return;
    }
    const text = 'note ' + pitch + (intervals ? ' chord ' + chord : '');
    if (armedRest) {
      const rest = loop.events.find(e => e.line === armedRest && e.midi == null);
      armedRest = null;
      if (rest) return edit(restToNote(doc(), rest, text));
    }
    const steps = Math.round((noteLength ?? loop.step) / loop.step * 100) / 100;
    append([text + (steps === 1 ? '' : ' for ' + steps)]);
  }

  function release(inputId) {
    if (take) take.release(inputId, engine.audioContext.currentTime);
  }

  function resize(by) {
    const note = picked();
    if (!note || !valid) return;
    const length = by > 0 ? note.duration + by : note.duration - 1;
    if (length >= 1 || (by < 0 && note.duration > 1)) edit(resizeNote(doc(), note, Math.max(1, length)));
  }

  function toRest() {
    const note = picked();
    if (note?.pitch && valid) edit(noteToRest(doc(), note));
  }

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
  el('rest').onclick = () => {
    const steps = Math.round((noteLength ?? loop.step) / loop.step * 100) / 100;
    append([steps === 1 ? 'rest' : 'rest for ' + steps]);
    keyboard.focus();
  };
  el('extend').onclick = () => { resize(1); keyboard.focus(); };
  el('shorter').onclick = () => { resize(-1); keyboard.focus(); };
  el('clear').onclick = () => { toRest(); keyboard.focus(); };
  el('record').onclick = startRecording;
  el('click').onclick = () => { clickOn = !clickOn; refresh(); };
  el('takes').onclick = () => { takes = !takes; refresh(); };
  el('snap').onclick = () => {
    flush();
    if (valid && shown) edit(snapNotes(doc(), shown));
  };
  el('quantize').onchange = () => {
    const q = el('quantize');
    if (q.value && q.validity.valid && valid) edit(changeQuantize(doc(), score.tracks ? loop : score, String(q.valueAsNumber)));
    q.value = loop.quantize ?? 0;
  };
  el('example').onclick = () => { append(DUSK_PHRASE); mode(false); };
  // The length of the next note written. Finer than the grid makes the grid
  // finer first, so every note already there keeps its sound.
  el('unit').onchange = () => {
    flush();
    const length = 1 / Number(el('unit').value.split('/')[1]);
    noteLength = length;
    if (valid && length < loop.step - 1e-9) {
      const target = score.tracks ? tracks().find(t => t.name === loop.name) : score;
      edit(refineGrid(doc(), target, length));
    }
    refresh();
    if (writing) keyboard.focus({ preventScroll: true });
  };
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
  picker.onchange = () => {
    const value = picker.value;
    flush();
    if (!valid || !score?.tracks) return;
    const { name, definition } = value.startsWith('new:')
      ? newInstrument(value.slice(4), engine.store) : { name: value };
    edit(changeTrackInstrument(doc(), loop, name, definition));
    if (!player.running && valid && !player.isMuted(loop.name)) {
      const first = loop.events.find(e => e.pitch);
      player.audition(loop, first ?? { midi: 60, duration: 1 }, tempo);
    }
    if (writing) keyboard.focus({ preventScroll: true });
  };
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
    if (e.target.closest('.loop-grip')) return;
    armedRest = writing && event.midi == null ? event.line : null;
    jump(event.line);
    player.audition(loop, event, tempo);
    if (writing) keyboard.focus();
    else if (!player.running) view.focus();
  };
  // Clicking Stop while holding a computer key must not blur the keyboard.
  section.addEventListener('mousedown', e => {
    if (e.target.closest('button') && document.activeElement === keyboard) e.preventDefault();
  });
  // Drag a note's right edge to change its length, a step at a time.
  el('notes').addEventListener('pointerdown', e => {
    const grip = e.target.closest('.loop-grip');
    const button = grip?.closest('button');
    if (!grip || button.disabled || dirty || player.running) return;
    const event = shown.events[Array.from(el('notes').children).indexOf(button)];
    if (!event) return;
    e.preventDefault();
    const x = e.clientX, width = track.clientWidth / shown.length;
    const length = ev => Math.max(1, Math.round(event.duration + (ev.clientX - x) / width));
    grip.setPointerCapture(e.pointerId);
    const move = ev => button.style.setProperty('--drag', (length(ev) - event.duration) * width + 'px');
    const up = ev => {
      grip.removeEventListener('pointermove', move);
      button.style.removeProperty('--drag');
      if (length(ev) !== event.duration) {
        selected = event.line;
        edit(resizeNote(doc(), event, length(ev)));
      }
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
  });
  keyboard.addEventListener('keydown', e => {
    if (!loop || e.altKey || e.ctrlKey || e.metaKey) return;
    if (writing && ['[', ']', 'Delete'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'Delete') toRest();
      else resize(e.key === ']' ? 1 : -1);
      return;
    }
    if (e.key === ' ' || (writing && e.key === 'Backspace')) {
      e.preventDefault();
      if (!e.repeat) e.key === ' ' ? toggle() : undoStep();
    }
  });
  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  return {
    sync, stop, record, release, open, toggle,
    reset() { player.clearMutes(); choices.clear(); score = loop = null; },
    changed() {
      dirty = true;
      if (!editing) undoSteps = 0;
    },
    select(line) {
      if (!loop || selected === line) return;
      const next = valid && !dirty && atLine(line);
      if (next && next !== loop) {
        loop = next;
        if (player.running && !score.song && loop.phrases) player.queue(playbackScore(), tempo);
        shown = player.position(loop.name)?.loop ?? loop;
        drawTrack(shown);
        viewport.scrollLeft = 0;
      }
      selected = line;
      refresh();
    },
    get events() {
      const song = player.songPosition();
      return tracks().filter(t => !player.isMuted(t.name) && (!song || song.section.tracks.includes(t.name)))
        .map(t => player.position(t.name)).filter(pos => pos && pos.loop.volume !== 0)
        .map(pos => pos.event);
    },
    get hasLoop() { return !!loop; },
    get instrument() { return loop?.instrument; },
    get running() { return player.running; },
  };
}
