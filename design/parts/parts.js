import { mountWordmarks } from '../../src/ui/wordmark.js';
import { RISO_THEMES } from '../../src/ui/themes.js';
import { encodeShare } from '../../src/share.js';
import {
  initial,
  initialChoices,
  candidates,
  fromTrack,
  key,
  names,
  label,
  modes,
  sourceOf,
  goodChoice,
  validPair,
  lift,
  identical,
  material,
  beats,
  asLink,
  fromLink,
  scoreFor,
  parse,
  fromPart,
} from './score.js';
import { Player } from './player.js';
import { mountDesk, shortcuts } from './desk.js';
import { roll, tuner, ink } from './draw.js';

const $ = (query) => document.querySelector(query);
const all = (query) => [...document.querySelectorAll(query)];
const root = document.documentElement;
const player = new Player();
const designs = ['tape', 'margin', 'dial'];
const tips = {
  tape: 'Hold to try a part. Release to hear the original again. A quick tap leaves the swap playing.',
  margin: 'Pick up a line and tap its destination, or drag it across. Keep writes the change in one step.',
  dial: 'Turn the dial to try parts while the music plays. Hold the original to compare.',
};
const storage = 'clarity.parts.study.v1';
const restore = () => {
  try {
    return JSON.parse(localStorage.getItem(storage)) || {};
  } catch {
    return {};
  }
};
function remember() {
  try {
    localStorage.setItem(storage, JSON.stringify({ pair, saved, theme, history }));
    return true;
  } catch {
    return false;
  }
}
const cached = restore();
const params = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const shared = fromLink(hash.get('pair'));
const draft = validPair(cached.pair) ? cached.pair : initialChoices();
let pair = shared || draft;
let saved = Array.isArray(cached.saved)
  ? cached.saved.filter((e) => goodChoice(e) && modes.includes(e.mode)).slice(0, 36)
  : [];
let history = Array.isArray(cached.history) ? cached.history.filter(validPair).slice(-30) : [];
if (shared && asLink(shared) !== asLink(draft)) history.push(draft);
let theme = Number.isInteger(cached.theme) && cached.theme >= 0 ? cached.theme % 4 : 0;
let design = designs.includes(params.get('view')) ? params.get('view') : 'tape';
let mode = 'sound',
  target = 0,
  source = fromTrack(0);
let trial = null,
  hear = false,
  solo = false,
  busy = false,
  touch = null;
let barLength = 8;
let message = '',
  paintFrame = 0,
  palette,
  lastBeat,
  editing = false;
const panel = $('#panel');
const pressed = (el, on) => el.setAttribute('aria-pressed', String(on));
const from = $('#from');
const focus = () => pair[target];
const result = () => (trial && hear ? trial : focus());
const heard = () => pair.map((t, i) => (i === target ? result() : t));
const request = () => ({ pair, target, trial, hear, source: solo ? source : null });
const pending = () => lift(focus(), source, mode);
const isPlaying = () => player.playing || busy;
const currentScore = () => scoreFor(heard());
const dialIndex = () => (mode === 'notes' ? source.notes : source.sound);
const noteLabel = (i) => (i === 2 ? 'lead' : candidates[i].name);
const editor = location.pathname.startsWith('/design/parts') ? '/' : '../';
$('header a').href = editor;
const partMode = hash.get('scope');
const incoming = fromPart(hash.get('part'));
if (incoming && modes.includes(partMode)) {
  source = incoming;
  mode = partMode;
  trial = pending();
  hear = !identical(trial, focus());
  message = 'Shared part · press play to listen.';
}
if (shared)
  message =
    asLink(shared) === asLink(draft)
      ? 'Shared score · matches your copy.'
      : 'Shared score · undo returns to your last copy.';
if (incoming || shared) window.history.replaceState(null, '', location.pathname + location.search);

const desk = mountDesk({
  choose: (i) => pick(fromTrack(i), true),
  select: selectTrack,
  replaceSound: (i) => {
    source = fromTrack(i);
    mode = 'sound';
    trial = { ...result(), sound: i };
    editing = false;
    hear = true;
    message = '';
    if (identical(trial, focus())) cancel();
    listen();
  },
  setLevel,
  edit: async () => {
    const text = currentScore();
    stop();
    paint();
    const doc = await encodeShare(text);
    if (currentScore() === text) location.assign(editor + '#doc=' + doc);
  },
  refresh: paint,
});
mountWordmarks();
function setInk() {
  const t = [
    RISO_THEMES[0],
    RISO_THEMES[1],
    RISO_THEMES[3],
    { paper: '#202123', ink: '#f4efe4', spot: '#ffaf39' },
  ][theme];
  const dark = theme === 3;
  const custom = theme === 1 || theme === 2;
  const tokens = {
    paper: t.paper,
    ink: t.ink,
    a: custom ? t.spot : '#f6b12b',
    b: custom ? t.ink : '#399bdb',
    accent: custom ? t.spot : '#fa8429',
    hair: dark ? '#656563' : '#aaa8a1',
    sub: dark ? '#c9c7bf' : '#5a5955',
  };
  for (const [k, v] of Object.entries(tokens)) root.style.setProperty('--' + k, v);
  $('meta[name=theme-color]').content = t.paper;
  palette = ink();
}
function draw() {
  if (design === 'margin') return;
  const pos = player.playing ? player.beats : null;
  const first = material(source, 0);
  if (design === 'tape') roll($('#src-roll'), first, palette.a, palette, solo ? pos : null);
  else tuner($('#tuner'), dialIndex(), palette, mode, mode === 'notes' ? focus().notes : focus().sound);
  const dest = material(result(), target);
  roll(
    $('#dst-roll'),
    dest,
    hear ? palette.a : palette.b,
    palette,
    solo ? null : pos,
    hear && trial?.notes !== focus().notes ? material(focus(), target) : null,
  );
}
function clock() {
  const pos = Math.floor(player.beats);
  if (pos !== lastBeat) {
    lastBeat = pos;
    // These loops are 4, 8 or 16 bars, so the longest is the common cycle.
    barLength = Math.max(...(solo ? [source] : heard()).map((c) => beats(candidates[c.notes]) / 4));
    const num = (n) => String(n).padStart(2, '0');
    $('#counter').textContent = num(1 + (Math.floor(pos / 4) % barLength)) + ' / ' + num(barLength);
  }
  desk.clock(player.playing ? player.beats : null, barLength, candidates[result().notes], solo);
  draw();
  paintFrame = player.playing ? requestAnimationFrame(clock) : 0;
}
function lineSample(i) {
  const track = candidates[i];
  const e = track.events[0];
  const start = e.midi == null ? '<b>rest</b>' : '<b>note</b> ' + e.pitch;
  return `<b>step</b> 1/${Math.round(1 / track.step)}<span>${start}${e.chord ? ' chord ' + e.chord : ''}${e.duration > 1 ? ' for ' + e.duration : ''}</span>`;
}
// Keep controls mounted when only the transport or trial changes. Rebuilding
// them mid-gesture drops keyboard focus and can break touch capture.
let linesFor = null;
function sourceLines() {
  const song = candidates[source.notes];
  if (linesFor !== source) {
    linesFor = source;
    $('#lift-lines').innerHTML =
      `<button data-piece="both"><b>track</b> ${song.name}<small>both</small></button>
    <button data-piece="sound"><b>instrument</b> ${names[source.sound]}<small>sound</small></button>
    <button data-piece="notes">${lineSample(source.notes)}<small>notes</small></button>`;
  }
  for (const el of all('[data-piece]')) pressed(el, mode === el.dataset.piece);
}
function explain() {
  if (message) return message;
  if (busy) return 'Preparing the instruments…';
  if (solo) return 'Solo · tap Daybreak to hear both tracks.';
  if (trial) {
    if (editing) return 'Level · keep to write this change.';
    if (!hear) return 'Your score · tap to try the change again.';
    if (trial.sound !== focus().sound && focus().sound >= 4 && trial.sound < 4)
      return (
        'Trying ' +
        names[trial.sound] +
        (pair[1 - target].sound >= 4
          ? ' · dawn stays with ' + names[pair[1 - target].sound] + '.'
          : ' · neither voice uses dawn.')
      );
    return 'Trying ' + mode + ' · the score is unchanged.';
  }
  if (design === 'margin') return 'Drag a line to the track, or tap both in turn.';
  if (design === 'dial') return 'Slide across the dial to try another part.';
  if (identical(pending(), focus())) return 'Already in the score. Choose another source.';
  return $('#sheet').clientWidth
    ? 'Click to try. Hold for a quick listen.'
    : 'Tap to try. Hold for a quick listen.';
}
function paint() {
  const original = focus(),
    live = result(),
    next = trial || pending();
  root.dataset.design = design;
  for (const el of all('button[data-design]')) pressed(el, el.dataset.design === design);
  for (const el of all('[data-mode]')) pressed(el, el.dataset.mode === mode);
  desk.paint({ take: heard(), pair, target, source, mode, palette, solo });
  $('#origin').textContent =
    'from ' +
    (source.sound === source.notes ? sourceOf(candidates[source.notes]) : 'saved') +
    ' / ' +
    candidates[source.notes].name;
  $('#which').textContent = names[source.sound];
  from.value = String(dialIndex());
  $('#target').value = String(target);
  $('#target-label').textContent = initial[target].name;
  $('#dial').value = dialIndex();
  $('#dial').setAttribute('aria-valuetext', mode === 'notes' ? noteLabel(source.notes) : names[source.sound]);
  const auditioning = trial && hear && !solo;
  $('#state').textContent = busy ? 'loading' : solo ? 'solo' : auditioning ? 'trial' : 'score';
  $('#state').classList.toggle('hot', Boolean(auditioning));
  $('#level-row label').textContent = auditioning ? 'trial level' : 'level';
  $('#saved span').textContent = saved.length;
  const exists = saved.some((c) => identical(c, source) && c.mode === mode);
  $('#pin').textContent = exists ? 'in parts' : 'save to parts';
  $('#level').value = live.level;
  $('#level').style.setProperty('--value', live.level + '%');
  $('output').textContent = live.level + '%';
  const changed = live.sound !== original.sound;
  $('#before').innerHTML = changed
    ? `<del>${names[original.sound]}</del> <ins>${names[live.sound]}</ins>`
    : names[live.sound];
  if (design === 'margin') {
    if (!touch) sourceLines();
    $('#drop-lines button').innerHTML =
      `<b>track</b> ${initial[target].name}<small>${trial ? 'compare' : 'try here'}</small>
      <span><b>instrument</b> ${changed ? '<ins>' + names[live.sound] + '</ins>' : names[live.sound]}</span>
      <span>${lineSample(live.notes)}</span>`;
  }
  pressed($('#solo'), solo);
  pressed($('#play'), isPlaying());
  $('#play span').textContent = busy ? 'wait' : player.playing ? 'stop' : 'play';
  $('#solo').textContent = solo ? 'daybreak' : 'solo';
  $('#tempo').textContent = (solo ? player.tempo : 92) + ' bpm';
  $('#undo').disabled = !history.length || !!trial;
  $('#keep').disabled = !auditioning || identical(trial, original);
  $('#cancel').hidden = !trial;
  $('#try').textContent =
    trial && hear
      ? 'back to score'
      : 'try ' + (editing ? 'level' : mode === 'sound' ? names[source.sound] : mode);
  $('#try').disabled = identical(original, next) && !trial;
  pressed($('#try'), Boolean(trial && hear));
  $('#status').textContent = explain();
  lastBeat = undefined;
  player.update(request());
  if (!paintFrame) clock();
}
function stop() {
  player.stop();
  busy = false;
  solo = false;
  lastBeat = undefined;
  cancelAnimationFrame(paintFrame);
  paintFrame = 0;
}
async function start(listenSolo = false) {
  stop();
  solo = listenSolo;
  player.tempo = solo && source.notes < 4 ? 100 : 92;
  busy = true;
  paint();
  try {
    if (!(await player.start(request))) return;
  } catch (err) {
    console.error(err);
    message = 'Audio unavailable. Check your connection and tap play again.';
    stop();
  }
  busy = false;
  paint();
}
function listen() {
  if (!isPlaying() || solo) start();
  else paint();
}
function cancel() {
  trial = null;
  hear = editing = false;
  message = '';
}
function audition(on = true) {
  message = '';
  if (!trial) trial = pending();
  if (identical(trial, focus())) {
    cancel();
    message = 'Already on this track. Pick a different part.';
  } else hear = on;
  listen();
}
function pick(c, tryNow = false) {
  const wasSolo = solo;
  cancel();
  source = c;
  if (tryNow) audition();
  else if (wasSolo) start(true);
  else paint();
}
function selectMode(m) {
  const comparing = trial && hear && !solo;
  cancel();
  mode = m;
  if (design === 'dial' || comparing) audition();
  else paint();
}
function commit(next) {
  parse(scoreFor(next));
  history.push(pair);
  history = history.slice(-30);
  pair = next;
  cancel();
  message = remember()
    ? 'Kept in Daybreak · undo to go back.'
    : 'Kept for this visit. Storage is unavailable.';
  paint();
}
function changeDesign(name) {
  design = name;
  message = '';
  const url = new URL(location.href);
  url.searchParams.set('view', design);
  window.history.replaceState(null, '', url);
  paint();
}

for (const el of all('button[data-design]')) el.onclick = () => changeDesign(el.dataset.design);
for (const el of all('button[data-mode]')) el.onclick = () => selectMode(el.dataset.mode);
for (const [i, t] of candidates.entries())
  from.add(new Option(names[i] + ' · ' + t.name + ' / ' + sourceOf(t), String(i)));
from.onchange = () => pick(fromTrack(Number(from.value)), design === 'dial' || !!trial);
function selectTrack(i) {
  if (i === target) return;
  const trying = trial && hear && !editing && !solo;
  target = i;
  cancel();
  if (trying && !identical(pending(), focus())) {
    trial = pending();
    hear = true;
  }
  paint();
}
$('#target').onchange = (e) => selectTrack(Number(e.target.value));
$('#level').oninput = (e) => setLevel(Number(e.target.value));
function setLevel(level) {
  if (solo) stop();
  editing = true;
  message = '';
  trial = { ...result(), level };
  hear = true;
  if (identical(trial, focus())) cancel();
  paint();
}
$('#play').onclick = () => {
  message = '';
  if (isPlaying()) {
    stop();
    paint();
  } else start();
};
$('#solo').onclick = () => {
  message = '';
  if (solo) start();
  else start(true);
};
$('#cancel').onclick = () => {
  cancel();
  paint();
};
$('#keep').onclick = () => {
  if (trial && hear && !solo) commit(pair.map((t, i) => (target === i ? trial : t)));
};
$('#undo').onclick = () => {
  if (!history.length) return;
  cancel();
  pair = history.pop();
  remember();
  message = 'Undone · back to ' + names[focus().sound] + '.';
  paint();
};

// A tap latches. A longer press is a spring key. A different pointer lifting,
// a cancelled touch, or an interrupted page must not reverse the audition.
let press = null;
function snapshot() {
  return { trial, hear, editing, source, mode, target, message };
}
function restoreTrial(saved) {
  ({ trial, hear, editing, source, mode, target, message } = saved);
}
function beginPress(id, index) {
  if (press || touch) return;
  if (index === undefined && tryKey.disabled) return;
  press = { id, when: performance.now(), previous: snapshot() };
  if (index === undefined) audition(!hear);
  else pick(fromTrack(index), true);
}
function finishPress(id, interrupted = false) {
  if (!press || press.id !== id) return;
  const p = press;
  press = null;
  if (interrupted || performance.now() - p.when > 320) restoreTrial(p.previous);
  paint();
}
function abortGesture() {
  if (press) {
    restoreTrial(press.previous);
    press = null;
  }
  if (touch) {
    restoreTrial(touch.previous);
    touch = null;
  }
  clearDrop();
}
function abortAndRefresh() {
  if (press || touch) {
    abortGesture();
    paint();
  }
}

const tryKey = $('#try');
tryKey.onpointerdown = (e) => {
  if (press || e.button !== 0) return;
  e.preventDefault();
  tryKey.setPointerCapture(e.pointerId);
  beginPress(e.pointerId);
};
function releaseTry(e) {
  finishPress(e.pointerId, e.type !== 'pointerup');
}
tryKey.onpointerup = tryKey.onpointercancel = tryKey.onlostpointercapture = releaseTry;
tryKey.onclick = (e) => {
  if (e.detail === 0) audition(!hear);
};
tryKey.oncontextmenu = (e) => e.preventDefault();
$('#drop-lines').onclick = () => audition(!hear);
// A drop is valid on a visible track or on the receiving pattern. A tap
// on a Margin line selects its scope, then a second tap tries it in place.
const lines = $('#lift-lines');
function clearDrop() {
  document.querySelector('[data-over]')?.removeAttribute('data-over');
  $('#transfer').setAttribute('hidden', '');
}
function destinationAt(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  return el?.closest('[data-track],#lower,#destination,#paper');
}
function takePart(e) {
  const button = e.target.closest('[data-piece],[data-source]');
  if (!button || press || touch || e.button !== 0 || !e.isPrimary) return;
  const piece = button.dataset.piece;
  touch = { id: e.pointerId, button, piece, previous: snapshot(), x: e.clientX, y: e.clientY };
  button.setPointerCapture(e.pointerId);
  if (piece) {
    for (const b of all('[data-piece]')) pressed(b, b === button);
  }
}
function movePart(e) {
  if (touch?.id !== e.pointerId) return;
  if (!touch.drag && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < 7) return;
  touch.drag = true;
  clearDrop();
  destinationAt(e)?.setAttribute('data-over', '');
  const path = $('#transfer');
  path.removeAttribute('hidden');
  const { x, y } = touch;
  const bend = (x + e.clientX) / 2;
  path
    .querySelector('path')
    .setAttribute('d', `M${x} ${y} C${bend} ${y}, ${bend} ${e.clientY}, ${e.clientX} ${e.clientY}`);
  path.querySelector('circle').setAttribute('cx', e.clientX);
  path.querySelector('circle').setAttribute('cy', e.clientY);
}
function leavePart(e) {
  if (touch?.id !== e.pointerId) return;
  const { button, piece, drag } = touch;
  const destination = destinationAt(e);
  touch = null;
  clearDrop();
  if (e.type !== 'pointerup' || (drag && !destination)) {
    paint();
    return;
  }
  if (destination?.dataset.track) target = Number(destination.dataset.track);
  if (piece) {
    if (!destination) {
      selectMode(piece);
      return;
    }
    cancel();
    mode = piece;
    audition();
  } else pick(fromTrack(Number(button.dataset.source)), true);
}
for (const el of [lines, $('#library')]) {
  el.onpointerdown = takePart;
  el.onpointermove = movePart;
  el.onpointerup = el.onpointercancel = el.onlostpointercapture = leavePart;
}
lines.onclick = (e) => {
  const piece = e.target.closest('button')?.dataset.piece;
  if (e.detail === 0 && piece) selectMode(piece);
};

const dial = $('#dial');
function turn(e) {
  const r = dial.getBoundingClientRect();
  const theta = Math.atan2(
    (e.clientX - r.left - r.width / 2) / (r.width / 2 - 30),
    (r.bottom - 12 - e.clientY) / (r.height - 29),
  );
  const i = Math.min(5, Math.max(0, Math.round(5 * (0.5 + theta / (Math.PI * 0.875)))));
  if (dialIndex() !== i || !trial) pick(fromTrack(i), true);
}
dial.onpointerdown = (e) => {
  if (!e.isPrimary) return;
  e.preventDefault();
  dial.setPointerCapture(e.pointerId);
  turn(e);
};
dial.onpointermove = (e) => {
  if (dial.hasPointerCapture(e.pointerId)) turn(e);
};
dial.oninput = () => pick(fromTrack(Number(dial.value)), true);

// Swipes supplement the visible selectors. Let the browser own vertical
// panning, including a gesture that starts over either paper roll.
for (const roll of [$('#src-roll'), $('#dst-roll')]) {
  let swipe;
  roll.onpointerdown = (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary || touch || press) return;
    swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
    roll.setPointerCapture(e.pointerId);
  };
  roll.onpointercancel = roll.onlostpointercapture = () => {
    swipe = null;
  };
  roll.onpointerup = (e) => {
    if (swipe?.id !== e.pointerId) return;
    const dx = swipe.x - e.clientX,
      dy = swipe.y - e.clientY;
    swipe = null;
    if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (roll.id === 'dst-roll') selectTrack(1 - target);
    else
      pick(
        fromTrack((dialIndex() + Math.sign(dx) + candidates.length) % candidates.length),
        !!trial && hear && !solo,
      );
  };
}
function show(title) {
  $('#title').textContent = title;
  $('#content').replaceChildren();
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
}
function node(tag, text, parent = $('#content')) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
function action(text, callback, small = '', parent) {
  const b = node('button', text, parent);
  b.onclick = callback;
  if (small) node('small', small, b);
  return b;
}
function save(c, m) {
  const item = { sound: c.sound, notes: c.notes, level: c.level, mode: m };
  saved = [item, ...saved.filter((other) => !identical(other, item) || m !== other.mode)].slice(0, 36);
  message = remember() ? 'Saved on this device · ' + titleOf(item) + '.' : 'Saved for this visit only.';
  panel.close();
  paint();
}
function titleOf(item) {
  return item.mode === 'sound'
    ? names[item.sound]
    : item.mode === 'notes'
      ? noteLabel(item.notes) + ' notes'
      : label(item);
}
function library() {
  show('saved parts');
  node(
    'p',
    saved.length
      ? 'Choose a part to try it on Daybreak’s ' + initial[target].name + ' track.'
      : 'Save a sound, some notes, or both. They’ll stay in this browser.',
  );
  for (const item of saved) {
    const row = node('div', '');
    row.className = 'item';
    action(
      titleOf(item),
      () => {
        panel.close();
        mode = item.mode;
        pick(item, true);
      },
      item.mode,
      row,
    );
    action(
      'remove',
      () => {
        saved = saved.filter((c) => c !== item);
        remember();
        library();
        paint();
      },
      '',
      row,
    ).className = 'remove';
  }
  action('save ' + names[source.sound] + ' / ' + mode, () => save(source, mode), 'source');
  action('save ' + initial[target].name + ' with notes', () => save(result(), 'both'), 'daybreak');
}
$('#saved').onclick = library;
$('#pin').onclick = () =>
  saved.some((c) => identical(c, source) && c.mode === mode) ? library() : save(source, mode);
$('#close').onclick = () => panel.close();
panel.onclick = (e) => {
  const r = panel.getBoundingClientRect();
  if (
    e.target === panel &&
    (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
  )
    panel.close();
};
async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'copied';
  } catch {
    const field = node('textarea', text);
    field.readOnly = true;
    field.select();
  }
}
function linkFor(fields) {
  const url = new URL(location.href);
  url.hash = new URLSearchParams(fields);
  return url.href;
}
function send(text, url) {
  if (navigator.share)
    navigator.share({ title: 'Clarity · ' + text, url }).catch((e) => {
      if (e.name !== 'AbortError') node('textarea', url).select();
    });
  else node('textarea', url).select();
}
function sharing() {
  show('share');
  node('p', 'Links open an independent copy. Your saved parts stay on this device.');
  const item = { ...source, mode };
  const links = [
    [titleOf(item), linkFor({ part: key(source), scope: mode }), 'source / ' + mode],
    [trial && hear ? 'Daybreak preview' : 'Daybreak', linkFor({ pair: asLink(heard()) }), 'both tracks'],
  ];
  for (const [text, url, caption] of links) {
    action('copy ' + text + ' link', (e) => copy(url, e.currentTarget), caption);
    if (navigator.share) action('share ' + text, () => send(text, url), 'send');
  }
  action('view the score', scoreView, 'open in Clarity');
}
$('#share').onclick = sharing;
async function scoreView() {
  const text = currentScore();
  show('daybreak');
  node(
    'p',
    trial && hear
      ? 'Preview only. Keep writes this version to the study.'
      : 'This is the score you hear when you play Daybreak.',
  );
  const a = node('a', 'edit in Clarity');
  node('small', 'open a copy', a);
  a.onclick = () => {
    stop();
    paint();
  };
  action('copy text', (e) => copy(text, e.currentTarget));
  node('pre', text);
  a.href = editor + '#doc=' + (await encodeShare(text));
}
$('#score').onclick = scoreView;
$('#help').onclick = () => {
  show('how to play');
  if ($('#sheet').clientWidth) {
    node(
      'p',
      '1–6 tries a source. Tap a key to stay with it or hold to listen briefly. A and B choose the target track. C compares, K keeps and Z undoes. Space plays or stops. Escape stops the music.',
    );
    node(
      'p',
      'Choose an instrument or type a volume on the left to try an edit. Open the full score in Clarity to write notes. You can also drag a part onto either track.',
    );
  }
  node(
    'p',
    'Start with Tines from First Light. Tap play to hear Daybreak, then try Tines on the melody. The notes, tempo and room stay put.',
  );
  if (!$('#sheet').clientWidth)
    node(
      'p',
      'In Tape, swipe the upper roll to browse parts and the lower roll to switch tracks. Tap either name to choose directly.',
    );
  for (const [d, text] of Object.entries(tips)) {
    action(
      d,
      () => {
        panel.close();
        changeDesign(d);
      },
      'try this view',
    );
    node('p', text);
  }
  node(
    'p',
    'Tap the sound or track name to change it. Solo plays the source by itself. Sound brings the instrument, notes brings its rhythm and pitches, both takes the pair.',
  );
  node(
    'p',
    'Keep writes your change in this study. Undo restores the previous copy. Save to parts stores the source in this browser. Use saved to collect a track from Daybreak too.',
  );
  node(
    'p',
    'Daybreak is an original Clarity starter. Kalimba and Aurora use Jake Handy’s h1 code for the M-VAVE FM-1. First Light uses Clarity’s own oscillators.',
  );
  const a = node('a', 'h1 · Jake Handy');
  a.href = 'https://jakehandy.com/h1';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  node('p', 'Clarity by Nick Pyati. Parts study by Corey Bricker.');
};
$('#reset').onclick = () => {
  stop();
  cancel();
  target = 0;
  source = fromTrack(0);
  mode = 'sound';
  if (asLink(pair) !== asLink(initialChoices())) commit(initialChoices());
  message = 'Original Daybreak · saved parts are still here.';
  paint();
};
$('#theme').onclick = () => {
  theme = (theme + 1) % 4;
  setInk();
  remember();
  paint();
};
function silence() {
  abortGesture();
  stop();
  paint();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) silence();
});
window.addEventListener('pagehide', silence);
shortcuts({
  begin: beginPress,
  finish: finishPress,
  abort: abortAndRefresh,
  select: (i) => {
    if (!press && !touch) selectTrack(i);
  },
  play: () => {
    abortGesture();
    $('#play').click();
  },
  keep: () => {
    if (!press && !touch) $('#keep').click();
  },
  undo: () => {
    if (!press && !touch) $('#undo').click();
  },
  silence,
});
new ResizeObserver(draw).observe($('#instrument'));
setInk();
paint();
document.fonts.ready.then(draw);
