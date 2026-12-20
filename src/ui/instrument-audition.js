import { adjacentInstrument, isSoundOption, PARTS_ACTION, prepareInstrumentChoice } from '../editor/instrument-choice.js';
import { voiceDestinations } from './voice-panel.js';
import { preparePartChoice } from '../editor/part-choice.js';
import { createTape } from './tape.js';
import './instrument-audition.css';

// The picker, sound strip and piano all use the same temporary choice.
// Only Keep dispatches a document change. A parser update invalidates the
// stored line offsets, even if the selected track still has the same name.
export function createInstrumentAudition({
  engine, player, picker, keyboard, doc, selection, track, tracks, tempo, edit, flush, prepareVoice, enterTry, arranged,
}) {
  const row = document.getElementById('loop-audition');
  const strip = row.querySelector('.audition-sounds');
  const caption = row.querySelector('.audition-caption');
  const detail = row.querySelector('.audition-detail');
  const hold = row.querySelector('.audition-hold');
  const keep = row.querySelector('.audition-keep');
  const cancel = row.querySelector('.audition-cancel');
  let choice = null, loading = null, owner = null;
  const original = () => track().instrument ?? '';
  const focusKeys = () => keyboard.focus({ preventScroll: true });

  const tape = createTape({
    engine, doc, selection, track, arranged, compare, release,
    start() {
      flush();
      if (!track() || picker.disabled) return false;
      close();
      enterTry();
      return true;
    },
    choose: (source, scope) => choose(source.value, source, scope),
    finish(commit) { close(commit); focusKeys(); },
  });

  function tap(patch, pattern = track()) {
    if (player.running || player.isMuted(track().name)) return;
    const note = pattern.events.find(e => e.pitch) ?? { midi: 60, duration: 1 };
    player.audition(pattern, note, tempo(), patch);
  }

  function describe(name) {
    const others = tracks().filter(t => t.name !== track().name && (t.instrument ?? '') === name);
    if (others.length) return 'shared with ' + others.map(t => t.name).join(', ');
    const lost = [];
    for (const [variable, destinations] of voiceDestinations(engine.store)) {
      if (destinations.some(d => d.instrument === original()) && !destinations.some(d => d.instrument === name)) {
        lost.push(variable);
      }
    }
    return lost.length ? (name || 'global') + ' won’t follow ' + lost.join(', ') : '';
  }

  function paint(message) {
    if (tape.active) return tape.paint({
      choice, loading, message, comparing: owner != null,
      detail: choice && describe(choice.name),
    });
    const before = original() || 'global';
    const selected = loading ?? choice;
    const value = selected?.value ?? original();
    const after = selected?.name || 'global';
    picker.value = value;
    caption.textContent = track().name + ' · ' + before + (selected ? ' → ' + after : '');
    detail.textContent = message || (loading ? 'loading…' : choice ? describe(choice.name) : 'original');
    caption.title = caption.textContent;
    detail.title = detail.textContent;
    hold.textContent = (owner == null ? 'hold for ' : 'hearing ') + before;
    keep.textContent = selected ? 'keep ' + after : 'keep';
    keep.title = keep.textContent;
    hold.setAttribute('aria-pressed', owner != null);
    hold.disabled = !choice || !!loading || (!original() && picker.options[0]?.disabled);
    keep.disabled = !choice || !!loading || owner != null;
    for (const button of strip.children) {
      const active = button.value === value;
      button.setAttribute('aria-pressed', active);
      if (active) {
        const middle = button.getBoundingClientRect().left + button.offsetWidth / 2;
        strip.scrollLeft += middle - strip.getBoundingClientRect().left - strip.clientWidth / 2;
      }
    }
  }

  function open() {
    if (!row.hidden) return;
    enterTry();
    const buttons = [];
    for (const option of picker.options) {
      if (!isSoundOption(option)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.text;
      button.value = option.value;
      button.classList.toggle('is-original', option.value === original());
      button.onclick = () => choose(option.value);
      buttons.push(button);
    }
    strip.replaceChildren(...buttons);
    row.hidden = false;
    row.scrollIntoView({ block: 'nearest' });
  }

  function close(commit = false) {
    if (row.hidden && !tape.active) return;
    if (commit && (!choice || loading || owner != null)) return;
    tape.close();
    const changes = choice?.changes;
    owner = choice = loading = null;
    row.hidden = true;
    picker.value = original();
    if (commit && changes) {
      player.keepInstrument();
      edit(changes);
    } else {
      player.cancelInstrument();
    }
  }

  function play() {
    if (!choice || !player.running) return;
    player.previewInstrument(track().name, choice.patch, choice.pattern);
    if (owner != null) player.compareInstrument(true);
  }

  async function choose(value, source, scope) {
    flush();
    if (picker.disabled || !track() || owner != null) return;
    if (source && !tape.active) return;
    if (!source) {
      if (tape.active) close();
      open();
      focusKeys();
    }
    loading = null;
    const proposed = source
      ? preparePartChoice(doc(), track(), source, scope, engine, arranged())
      : prepareInstrumentChoice(doc(), track(), value, engine);
    if (!proposed) {
      choice = null;
      player.cancelInstrument();
      paint(source ? 'unchanged · ' + track().name : undefined);
      if (source || value === original()) tap();
      else detail.textContent = 'sound unavailable';
      return;
    }
    proposed.value = value;
    // Keep the last audible choice until this one is ready. A later tap,
    // score edit or Cancel wins over an in-flight processor download.
    const voice = proposed.patch?.store.getInstrumentVoice(proposed.patch.scopeKey);
    if (voice) {
      loading = proposed;
      paint();
      const ready = await prepareVoice(voice.model);
      if (loading !== proposed) return;
      loading = null;
      if (!ready) {
        if (source) {
          player.cancelInstrument();
          choice = null;
        }
        return paint('sound unavailable');
      }
    }
    choice = proposed;
    if (player.running) play();
    else tap(choice.patch, choice.pattern);
    paint();
  }

  function compare(id) {
    if ((!tape.active && hold.disabled) || loading || owner != null || !choice) return;
    owner = id;
    if (player.running) player.compareInstrument(true);
    else tap();
    paint();
  }

  function release(id) {
    if (owner == null || owner !== id) return;
    owner = null;
    if (player.running) player.compareInstrument(false);
    else tap(choice.patch, choice.pattern);
    paint();
  }

  function edges() {
    strip.classList.toggle('has-before', strip.scrollLeft > 1);
    strip.classList.toggle('has-after', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
  }
  new ResizeObserver(edges).observe(strip);
  strip.onscroll = edges;
  picker.onchange = () => {
    if (picker.value !== PARTS_ACTION) return choose(picker.value);
    picker.value = original();
    tape.browse();
  };
  cancel.onclick = () => { close(); focusKeys(); };
  keep.onclick = () => { close(true); focusKeys(); };
  hold.onpointerdown = event => {
    if (event.button !== 0 || owner != null) return;
    event.preventDefault();
    hold.setPointerCapture(event.pointerId);
    compare(event.pointerId);
  };
  hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = event => release(event.pointerId);
  hold.oncontextmenu = event => event.preventDefault();
  hold.onkeydown = event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    compare(event.key);
  };
  window.addEventListener('keyup', event => release(event.key));
  window.addEventListener('blur', () => release(owner));
  // Limit shortcuts to the piano and this strip. Editor arrows, text
  // selection, native pickers and the command palette keep their meanings.
  function shortcuts(event) {
    if ((row.hidden && !tape.active) || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (key === 'Escape') cancel.click();
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const delta = key === 'ArrowLeft' ? -1 : 1;
      if (tape.active) tape.move(delta);
      else {
        const value = adjacentInstrument(picker.options, picker.value, delta);
        if (value != null) choose(value);
      }
    } else if (event.target === keyboard && key === 'Enter') close(true);
    else if (event.target === keyboard && key === 'Shift') compare(key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  keyboard.addEventListener('keydown', shortcuts);
  row.addEventListener('keydown', shortcuts);

  return {
    play,
    sync: tape.sync,
    get tapeOpen() { return tape.active; },
    get preview() { return owner == null && choice?.pattern ? player.previewPosition() : null; },
    openTape: tape.open,
    browseParts: tape.browse,
    tick(position, reduced) {
      if (tape.active) tape.tick(position, reduced);
    },
    cancel: () => close(),
    get patch() { return owner == null ? choice?.patch : undefined; },
    get value() { return tape.active ? undefined : (loading ?? choice)?.value; },
  };
}
