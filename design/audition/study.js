import logo from '../../src/ui/wordmark.svg?raw';
import { horizonPrint } from '../../src/ui/voice-panel.js';
import { trackContour } from '../../src/ui/track-list.js';
import { Session, names } from './session.js';
import { Player } from './player.js';

const $ = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));
const session = new Session();
const player = new Player(fail);
const colours = ['var(--tines)', 'var(--air)'];
const hints = [
  'Press play. Choose a sound for the selected track. Hold the original to compare.',
  'Choose a sound with the arrows. Play the keys, then tap “in loop” to hear it on the track.',
  'Press play. Hold a sound to hear it on the track. Release to return. Keep saves the last one.',
];
const notes = ['c4','c♯4','d4','d♯4','e4','f4','f♯4','g4','g♯4','a4','a♯4','b4','c5'];
const codes = ['KeyA','KeyW','KeyS','KeyE','KeyD','KeyF','KeyT','KeyG','KeyY','KeyH','KeyU','KeyJ','KeyK'];

$('#brand').innerHTML = logo;
$('#sky').innerHTML = horizonPrint(24/51,
  { mallet:49, ripple:25, linger:57, sink:7 }, { glow:49, halo:37, drift:30, surge:43 });
$('#tracks').innerHTML = player.tracks.map((track, i) => {
  const path = trackContour(track);
  return `<button style="--part:${colours[i]}"><i></i><span><b>${track.name}</b><small></small></span>
    <span class="graph"><svg aria-hidden="true" viewBox="0 0 ${track.length} 32" preserveAspectRatio="none">
      <path d="${path.bars}" stroke="var(--hair)" />
      <path d="${path.notes}" stroke="var(--part)" stroke-width="5" />
      <path d="${path.attacks}" stroke="var(--paper)" stroke-width="1.5" />
    </svg><span class="cursor"></span></span></button>`;
}).join('');
$('.choices').innerHTML = names.map(name => `<button>${name}</button>`).join('');
let white = 0;
$('#keys').innerHTML = notes.map(note => {
  const black = note.includes('♯');
  const style = black ? `class="black" style="left:${white * 12.5}%"` : '';
  if (!black) white++;
  return `<button ${style} aria-label="Play ${note}">${note}</button>`;
}).join('');

const tabs = all('nav button');
const tracks = all('#tracks button');
const options = all('.choices button');
const keys = all('#keys button');
const cursors = all('.cursor');
const tines = all('.tine');
const pressed = (el, bool) => el.setAttribute('aria-pressed', String(bool));
let frame = 0;
let busy = false;
let token = 0;
let contact = null;

function paint() {
  const pos = player.position;
  const bar = Math.floor(pos * 8) + 1;
  $('#bar').textContent = String(bar).padStart(2, '0') + ' / 08';
  for (const cursor of cursors) {
    cursor.hidden = !player.running;
    cursor.style.left = pos * 100 + '%';
  }
  const playing = player.running ? player.roots() : [null, null];
  const pitch = playing[0] == null ? -1 : playing[0] % 12;
  tines.forEach(t => t.classList.toggle('on', Number(t.dataset.pitch) === pitch));
  $('.ridge').classList.toggle('on', playing[1] != null);
  const root = playing[session.focus];
  keys.forEach((k, i) => k.classList.toggle('on', root != null && root % 12 === i));
  if (player.running) frame = requestAnimationFrame(paint);
}

function render() {
  const { mode, focus, original, proposed, heard, comparing, tracks: score } = session;
  const hold = mode === 2;
  player.update(session);
  document.body.style.setProperty('--part', colours[focus]);
  tabs.forEach((btn,i) => pressed(btn, mode === i));
  $('#hint').textContent = hints[mode];
  pressed($('#play'), player.running);
  $('#play span').textContent = busy ? 'wait' : player.running ? 'stop' : 'play';
  tracks.forEach((btn,i) => {
    const name = session.parts[i];
    btn.querySelector('small').textContent = name;
    pressed(btn, focus === i);
    btn.classList.toggle('trial', name !== score[i].instrument);
  });
  $('.choices').hidden = mode === 1;
  $('.choices').classList.toggle('hold', hold);
  $('.choices').classList.toggle('contact', comparing);
  $('.wheel').hidden = mode !== 1;
  $('.wheel strong').textContent = session.keys;
  pressed($('#withLoop'), session.inLoop);
  options.forEach((btn,i) => {
    btn.classList.toggle('current', names[i] === original);
    pressed(btn, names[i] === session.keys);
  });
  $('#cancel').hidden = $('#keep').hidden = !proposed;
  $('#undo').hidden = !!proposed || !session.history.length;
  $('#compare').hidden = !proposed || mode !== 0;
  $('#compare').textContent = 'hold ' + original;
  pressed($('#compare'), comparing);
  const target = score[focus].name;
  $('#consequence').textContent = proposed ? target + ' · ' + original + ' → ' + proposed : '';
  $('.plan').classList.toggle('pending', !!proposed);
  const summary = !proposed ? 'keys · ' + original :
    hold && !comparing ? 'last · ' + proposed :
    mode === 1 ? 'loop · ' + heard :
    comparing && !hold ? 'original' : 'keys · ' + proposed;
  $('#summary').textContent = summary;
  $('#keep').setAttribute('aria-label', `Keep ${session.keys} on ${target}`);
  $('#written').innerHTML = `<b>track</b> ${target}<span><b>instrument</b> ${original}</span>`;
  const exists = session.text.split('\n').includes('instrument ' + proposed);
  const change = exists ? `Keep assigns the existing ${proposed} instrument to ${target}.`
    : `Keep adds an editable ${proposed} instrument and assigns it to ${target}.`;
  $('#effect').textContent = proposed ? change + ' The original stays in the score.'
    : session.history.length ? 'Saved in this study. View score to take a copy.' : 'Only Keep changes the score. Try either track.';
  cancelAnimationFrame(frame);
  paint();
}

function fail(error) {
  stop();
  $('#error').textContent = window.isSecureContext
    ? 'Audio couldn’t start. Press play to try again.'
    : 'Open this study on localhost or HTTPS with Web Audio enabled.';
  console.error(error);
}

function stop() {
  ++token;
  busy = false;
  player.stop();
  releaseAll();
  render();
}

$('#play').onclick = async () => {
  if (player.running || busy) return stop();
  clearTimeout(sampleTimer);
  player.up('sample');
  const id = ++token;
  busy = true;
  $('#error').textContent = '';
  render();
  try {
    await player.startAudio();
    if (id !== token) return;
    player.start(session);
    busy = false;
    render();
  } catch (error) { fail(error); }
};

function select(mode, focus) {
  releaseAll();
  if (focus !== session.focus && session.proposed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    tracks[session.focus].querySelector('small').animate(
      [{ backgroundColor: colours[session.focus] }, { backgroundColor: 'transparent' }], 600);
  }
  session.select(mode, focus);
  render();
}
tabs.forEach((btn, i) => btn.onclick = () => select(i, session.focus));
tracks.forEach((btn, i) => btn.onclick = () => select(session.mode, i));
$('#cancel').onclick = () => select(session.mode, session.focus);
$('#undo').onclick = () => { releaseAll(); session.undo(); render(); };
$('#keep').onclick = () => { endContact(); session.keep(); render(); };
$('#withLoop').onclick = () => { session.inLoop = !session.inLoop; render(); };

let sampleTimer;
function playNote(id, pitch, name) {
  try {
    player.startAudio().catch(fail);
    player.down(id, pitch, name);
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

function sample(held, name = session.keys) {
  clearTimeout(sampleTimer);
  if (!playNote('sample', session.focus ? 50 : 74, name)) return;
  if (!held) sampleTimer = setTimeout(() => player.up('sample'), 525);
}

function choose(name, held = false) {
  session.try(name);
  session.comparing = held;
  render();
  if (!player.running || (session.mode === 1 && !session.inLoop)) sample(held);
}
function step(direction) {
  const next = (names.indexOf(session.keys) + direction + names.length) % names.length;
  choose(names[next]);
}
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);

function endContact(id = contact) {
  if (contact === null || id !== contact) return;
  contact = null;
  clearTimeout(sampleTimer);
  player.up('sample');
  session.comparing = false;
  render();
}

// Capture on a stable control so lifting outside it always restores the part.
function momentary(btn, enabled, begin, end) {
  btn.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !enabled()) return;
    e.preventDefault();
    btn.setPointerCapture(e.pointerId);
    begin(e.pointerId);
  });
  for (const event of ['pointerup','pointercancel','lostpointercapture']) {
    btn.addEventListener(event, e => end(e.pointerId));
  }
  btn.addEventListener('contextmenu', e => e.preventDefault());
  const keyId = Symbol('button');
  const valid = e => e.code === 'Space' || e.code === 'Enter';
  btn.addEventListener('keydown', e => {
    if (!enabled() || !valid(e)) return;
    e.preventDefault();
    if (!e.repeat) begin(keyId);
  });
  btn.addEventListener('keyup', e => { if (valid(e)) end(keyId); });
  btn.addEventListener('blur', () => end(keyId));
}

options.forEach((btn, i) => {
  btn.onclick = e => {
    if (contact !== null) return;
    if (session.mode !== 2) choose(names[i]);
    else if (e.detail === 0) { choose(names[i], true); setTimeout(() => {
      if (contact === null) { session.comparing = false; player.up('sample'); render(); }
    }, 750); }
  };
  momentary(btn, () => session.mode === 2 && contact === null,
    id => { contact = id; choose(names[i], true); }, endContact);
});
function beginCompare(id) {
  contact = id;
  session.comparing = true;
  render();
  if (!player.running) sample(true, session.original);
}
momentary($('#compare'), () => contact === null, beginCompare, endContact);

const fingers = new Map();
function down(id, index) {
  if (fingers.has(id)) return;
  if (!playNote(id, index + 60, session.keys)) return;
  fingers.set(id, index);
  keys[index].classList.add('down');
}
function up(id) {
  if (!fingers.has(id)) return;
  const index = fingers.get(id);
  fingers.delete(id);
  player.up(id);
  if (![...fingers.values()].includes(index)) keys[index].classList.remove('down');
}
function releaseAll() {
  endContact();
  for (const id of fingers.keys()) up(id);
  clearTimeout(sampleTimer);
  player.up('sample');
}
keys.forEach((btn,i) => momentary(btn, () => true, id => down(id,i), up));
window.addEventListener('keydown', e => {
  if ($('dialog').open || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
  if (session.mode === 0 && contact === null) {
    if (e.code === 'KeyR' && session.proposed) beginCompare('KeyR');
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
      step(e.code === 'ArrowLeft' ? -1 : 1);
    }
  }
  if (e.code === 'Escape') select(session.mode, session.focus);
  const index = codes.indexOf(e.code);
  if (index >= 0) down(e.code, index);
});
window.addEventListener('keyup', e => { up(e.code); endContact(e.code); });
window.addEventListener('blur', releaseAll);
window.addEventListener('pagehide', stop);
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

let url;
function show(title, text, save) {
  $('#title').textContent = title;
  $('pre').textContent = text;
  $('#download').hidden = !save;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([text], { type:'text/plain' }));
  $('#download').href = url;
  $('dialog').showModal();
  $('dialog').scrollTop = 0;
}

$('#view').onclick = () => show('Daybreak', session.text, true);
$('#licence').onclick = async () => show('h1', await (await fetch('/h1-LICENSE.txt')).text(), false);
render();
