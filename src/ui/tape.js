import { acceptsNotes, tapeSources } from '../editor/part-choice.js';
import { colorValue } from './section-colors.js';
import { createSavedPart } from './saved-part.js';
import './tape.css';

const inks = { tines: 'green', round: 'red', reed: 'pink', haze: 'orange', lantern: 'yellow', mist: 'blue' };

const clamp = (value, last) => Math.max(0, Math.min(last, value));
const point = t => {
  const angle = (t - 0.5) * Math.PI * 0.87;
  return [104 * Math.sin(angle), -70 * Math.cos(angle)];
};

// The ink stays still. Only the one needle and the playhead move.
function scale(dial, sources) {
  const last = sources.length - 1;
  const marks = [];
  for (let i = 0; i <= last * 6; i++) {
    const [x, y] = point(i / (last * 6));
    const major = i % 6 === 0;
    const r = major ? 0.56 : i % 3 === 0 ? 0.64 : 0.69;
    const ink = major ? colorValue(inks[sources[i / 6].instrument]) : 'currentColor';
    marks.push(`<path stroke="${ink}" stroke-width="${major ? 4 : 1}" d="M${x * r} ${y * r}L${x * 0.75} ${y * 0.75}"/>`);
  }
  dial.querySelector('g').innerHTML = marks.join('');
  const labels = sources.map((t, i) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    const [x, y] = point(i / last);
    el.setAttribute('x', x);
    el.setAttribute('y', y + 4);
    el.textContent = t.instrument;
    dial.querySelector('svg').append(el);
    return el;
  });
  const needle = dial.querySelector('line');
  return index => {
    const [x, y] = point(index / last);
    needle.setAttribute('x2', x * 0.8);
    needle.setAttribute('y2', y * 0.8);
    labels.forEach((el, i) => el.classList.toggle('active', i === index));
  };
}

function tapeRow(row, track, title, subtitle, table) {
  row.querySelector('strong').textContent = title;
  row.querySelector('small').textContent = subtitle;
  const tones = track.events.flatMap(e => e.midi == null ? [] :
    (table[e.chord] ?? [0]).map(offset => ({ ...e, midi: e.midi + offset })));
  const pitches = tones.map(e => e.midi);
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const bars = track.length * track.step;
  const width = 100 / track.length;
  const marks = [];
  for (let i = 0; i < bars; i += Math.max(1, Math.ceil(bars / 16))) {
    marks.push(`<rect x="${100 * i / bars}%" width="1" height="100%" class="bar"/>`);
  }
  for (const note of tones) {
    const y = high === low ? 44 : 86 * (high - note.midi) / (high - low);
    marks.push(`<rect x="${note.start * width}%" y="${y}%" width="${width * note.duration}%" height="14%"/>`);
  }
  row.querySelector('svg').innerHTML = marks.join('');
}

export function createTape({ engine, doc, selection, track, arranged, choose, start, finish, compare, release }) {
  const view = new URLSearchParams(location.search).get('view');
  const panel = view === 'panel';
  const compact = matchMedia('(max-width: 760px)');
  const short = matchMedia('(max-height: 640px)');
  const trigger = document.createElement('button');
  trigger.id = 'loop-borrow';
  trigger.type = 'button';
  trigger.textContent = 'parts';
  trigger.hidden = true;
  trigger.title = 'Close Parts';
  trigger.setAttribute('aria-controls', 'tape');
  trigger.setAttribute('aria-expanded', 'false');
  document.getElementById('loop-edit').after(trigger);

  const hint = document.createElement('span');
  hint.className = 'tape-hint';
  hint.hidden = true;
  document.querySelector('.loop-mode').before(hint);
  const section = document.createElement('section');
  section.id = 'tape';
  section.hidden = true;
  section.setAttribute('aria-label', 'Try parts');
  const roll = `<div class="tape-row"><div><strong></strong><small></small></div>
    <div class="tape-roll"><svg aria-hidden="true"></svg><i hidden></i></div></div>`;
  section.innerHTML = `
    <div class="tape-dial" role="slider" tabindex="0" aria-label="Source part" aria-valuemin="1">
      <svg viewBox="-128 -83 256 96" aria-hidden="true" text-anchor="middle" fill="currentColor">
        <g stroke="currentColor"></g><line stroke-width="4"/>
        <circle r="9"/><circle r="2.5" fill="var(--bg-deep)"/>
      </svg>
    </div>
    <div class="tape-transfer" hidden>
      <button type="button">back to dial</button>
      <strong></strong><span></span>
    </div>
    <div class="tape-pair">${roll}${roll}</div>
    <div class="tape-keys">
      <div class="tape-scope" role="group" aria-label="What to borrow">
        <button value="sound">sound</button><button value="notes">notes</button><button value="both">both</button>
      </div>
      <div class="tape-actions">
        <button class="tape-try"></button>
        <button class="tape-hold" title="Hold to hear the original part">hold original</button>
        <button class="tape-cancel"></button>
        <button class="tape-keep">keep</button>
      </div>
    </div>
    <span class="tape-feedback" role="status"></span>`;
  const find = selector => section.querySelector(selector);
  const dial = find('.tape-dial');
  const [from, to] = section.querySelectorAll('.tape-row');
  const pair = find('.tape-pair');
  const head = to.querySelector('i');
  const scopes = section.querySelectorAll('.tape-scope button');
  const hold = find('.tape-hold');
  const keep = find('.tape-keep');
  const cancel = find('.tape-cancel');
  const listen = find('.tape-try');
  let sources, needle, index = 0, scope = 'sound', active = false, held = false;
  const transfer = find('.tape-transfer');
  const back = transfer.querySelector('button');
  let saved = null;
  const slot = createSavedPart({
    doc, selection, track,
    use(source) {
      saved = source;
      scope = acceptsNotes(track(), arranged()) ? 'both' : 'sound';
      choose(saved, scope);
      back.focus({ preventScroll: true });
    },
  });
  trigger.after(slot.button);
  back.onclick = () => {
    if (held) return;
    select(index);
    dial.focus({ preventScroll: true });
  };
  let initial = view === 'strip' || panel;

  function mount() {
    const middle = panel && !compact.matches && !short.matches;
    section.classList.toggle('in-panel', middle);
    section.classList.toggle('solid', panel);
    if (middle) document.querySelector('.panel-scroll').before(section);
    else document.querySelector('.loop-score').append(section);
    // A phone has room for one full-width destination miniature. Temporarily
    // put the result in the selected track itself, keeping its hit target.
    const lane = active && compact.matches && document.querySelector('.track-select[aria-pressed=true]');
    (lane || pair).append(to);
  }
  mount();
  compact.addEventListener('change', mount);
  short.addEventListener('change', mount);

  function paint({ choice, loading, comparing, detail, message } = {}) {
    const source = saved ?? sources[index];
    const target = track();
    const trying = choice || loading;
    const result = comparing ? null : trying;
    const sound = (result ? result.name : target.instrument) || 'global';
    const pattern = result?.pattern ?? target;
    const bank = saved ? 'saved' : index < 4 ? 'first light' : 'daybreak';
    const same = !trying && source.instrument === target.instrument && scope === 'sound';
    hint.textContent = message || (loading ? 'loading…' : comparing ? 'original' : same ? 'already on ' + target.name :
      detail || (trying ? 'preview · ' + target.name : bank + ' · ' + source.step * source.length + ' bars'));
    hint.hidden = false;
    const label = scope === 'notes' ? source.name : source.instrument;
    held = comparing;
    slot.button.hidden = false;
    slot.button.disabled = !!held || !!loading;
    dial.hidden = !!saved;
    transfer.hidden = !saved;
    if (saved) {
      transfer.querySelector('strong').textContent = 'saved · ' + saved.name;
      const summary = scope === 'notes' ? 'notes only' :
        saved.moves.join(', ').replaceAll(' → ', '\u00a0→\u00a0') || (saved.definition ? 'add ' : 'use ') + saved.instrument;
      transfer.querySelector('span').textContent = summary;
      transfer.title = summary;
    }
    section.style.setProperty('--source', colorValue(saved ? 'green' : inks[source.instrument]));
    section.style.setProperty('--written', document.getElementById('sequencer').style.getPropertyValue('--track-ink'));
    to.style.setProperty('--source', section.style.getPropertyValue('--source'));
    to.style.setProperty('--written', section.style.getPropertyValue('--written'));
    to.classList.toggle('lift-sound', !!result && result.name !== (target.instrument ?? ''));
    to.classList.toggle('lift-notes', !!result?.pattern);
    needle(index);
    dial.setAttribute('aria-valuenow', index + 1);
    dial.setAttribute('aria-valuetext', source.instrument + ', ' + source.name);
    for (const button of scopes) {
      button.setAttribute('aria-pressed', button.value === scope);
      const blocked = button.value !== 'sound' && !acceptsNotes(target, arranged());
      button.disabled = held || blocked;
      button.title = blocked ? 'Notes need a plain loop track' : 'Borrow ' + button.value;
    }
    tapeRow(from, source, source.originalName ?? source.instrument, source.name, engine.chordTable);
    tapeRow(to, pattern, target.name, sound, engine.chordTable);
    from.title = bank + ' · ' + source.length * source.step + ' bars';
    to.title = detail || (pattern.length * pattern.step + ' bars');
    listen.textContent = loading ? 'loading…' : saved ? 'hear saved' : 'hear ' + label;
    listen.hidden = !!choice && !loading;
    listen.disabled = !!loading;
    hold.hidden = !choice || !!loading;
    hold.setAttribute('aria-pressed', !!held);
    keep.hidden = !choice || !!loading;
    keep.disabled = !!held;
    keep.title = 'Keep ' + scope + ' on ' + target.name;
    cancel.textContent = trying ? 'cancel' : 'close';
    find('.tape-feedback').textContent = [target.name, sound, scope, message || detail].filter(Boolean).join(', ');
  }

  function open() {
    if (trigger.disabled || active || !start()) return;
    active = true;
    sources = tapeSources(engine);
    index = clamp(index, sources.length - 1);
    if (!acceptsNotes(track(), arranged())) scope = 'sound';
    dial.querySelectorAll('text').forEach(el => el.remove());
    needle = scale(dial, sources);
    dial.setAttribute('aria-valuemax', sources.length);
    trigger.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    section.hidden = false;
    mount();
    paint();
  }
  function close() {
    active = held = false;
    slot.close();
    saved = null;
    trigger.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    section.hidden = head.hidden = hint.hidden = true;
    pair.append(to);
  }
  function select(i) {
    if (!active || held) return;
    saved = null;
    index = clamp(i, sources.length - 1);
    choose(sources[index], scope);
  }
  function move(direction) { select(index + direction); }
  trigger.onclick = () => finish(false);
  // Reopening after a track change keeps focus on the track. Only an
  // explicit request from the menu or Commands should focus the dial.
  function browse() {
    open();
    if (active) (saved ? back : dial).focus({ preventScroll: true });
    return active;
  }
  for (const button of scopes) button.onclick = () => {
    scope = button.value;
    choose(saved ?? sources[index], scope);
  };
  listen.onclick = () => {
    choose(saved ?? sources[index], scope);
    (saved ? back : dial).focus({ preventScroll: true });
  };
  cancel.onclick = () => finish(false);
  keep.onclick = () => finish(true);
  hold.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    hold.setPointerCapture(event.pointerId);
    compare(event.pointerId);
  };
  hold.oncontextmenu = event => event.preventDefault();
  hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = e => release(e.pointerId);
  hold.onkeydown = e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    compare(e.key);
  };
  section.onkeydown = e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') finish(false);
    else if (e.key === 'Shift') compare(e.key);
    else if (e.target !== dial) return;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') move(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') move(-1);
    else if (e.key === 'Home') select(0);
    else if (e.key === 'End') select(sources.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      if (!keep.hidden && e.key === 'Enter') keep.click();
      else select(index);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Treat the hub as a horizontal jog control. A touch on the scale
  // itself follows its elliptical markings, including the type above them.
  let jog = null;
  function pointTo(event) {
    const box = dial.getBoundingClientRect();
    if (jog) {
      const steps = Math.round((event.clientX - jog.x) / (box.width / 8));
      return clamp(jog.index + steps, sources.length - 1);
    }
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = 83 / 96 - (event.clientY - box.top) / box.height;
    if (Math.hypot(x, y * 0.48) < 0.09) {
      if (event.type === 'pointerdown') jog = { x: event.clientX, index };
      return index;
    }
    const angle = Math.atan2(x * 256 / 104, Math.max(0, y) * 96 / 70);
    const last = sources.length - 1;
    return clamp(Math.round((angle / (Math.PI * 0.87) + 0.5) * last), last);
  }
  dial.onpointerdown = e => {
    if (e.button !== 0 || held || !e.isPrimary) return;
    jog = null;
    dial.setPointerCapture(e.pointerId);
    select(pointTo(e));
  };
  dial.onpointermove = e => {
    if (!dial.hasPointerCapture(e.pointerId) || !e.isPrimary) return;
    const i = pointTo(e);
    if (i !== index) select(i);
  };

  return {
    get active() { return active; },
    browse, close, open, paint, move,
    sync(disabled) {
      trigger.disabled = disabled;
      if (!disabled && initial) {
        initial = false;
        requestAnimationFrame(open);
      }
    },
    tick(position, reduced) {
      head.hidden = !position || reduced;
      if (!head.hidden) head.style.left = 100 * position.step / position.loop.length + '%';
    },
  };
}
