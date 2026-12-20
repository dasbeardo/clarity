// The instrument owns the music. These wider views only project its state,
// so rotating a tablet never restarts the loop or makes a second draft.
import { candidates, initial, names, beats, material, textOf } from './score.js';
import { miniature } from './draw.js';

const $ = (s) => document.querySelector(s);
const pressed = (el, value) => el.setAttribute('aria-pressed', String(value));
const desktop = matchMedia('(min-width: 960px)');

export function mountDesk({ choose, select, replaceSound, setLevel, edit, refresh }) {
  const tracks = initial.map((track, i) => {
    const button = document.createElement('button');
    button.dataset.track = i;
    button.innerHTML = `<kbd>${i ? 'B' : 'A'}</kbd><strong>${track.name}</strong><span></span><small></small>`;
    button.onclick = () => select(i);
    $('#tracks').append(button);
    return button;
  });

  const sounds = $('#sound-field select');
  const strips = candidates.map((track, i) => {
    sounds.add(new Option(names[i], String(i)));
    const button = document.createElement('button');
    button.dataset.source = i;
    button.innerHTML = `<kbd>${i + 1}</kbd><span><strong>${names[i]}</strong><small>${track.name}</small></span>
      <span class="roll-mini"><canvas aria-hidden="true"></canvas><i></i></span>`;
    button.title = 'Try ' + names[i] + ' · ' + beats(track) / 4 + ' bars';
    button.onclick = (e) => {
      if (!e.detail) choose(i);
    };
    $(i < 4 ? '#first-parts' : '#day-parts').append(button);
    return button;
  });
  sounds.onchange = () => replaceSound(Number(sounds.value));
  $('#open-editor').onclick = edit;
  const volume = $('#volume');
  volume.onfocus = () => volume.select();
  volume.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      volume.value = volume.dataset.current;
      volume.blur();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      volume.blur();
    }
  };
  volume.onchange = () => {
    if (volume.value && volume.validity.valid) setLevel(volume.valueAsNumber);
    else volume.value = volume.dataset.current;
  };
  const notation = $('#events'),
    meter = $('#meter');
  const paper = $('#paper');
  const cursors = strips.map((s) => s.querySelector('i'));
  let playingNotes = [];
  let visibleTrack, lastHit, lastPalette, lastSize, shownBars, lastBeat;
  function paint({ take, pair, target, source, mode, palette, solo }) {
    if (!desktop.matches) return;
    playingNotes = solo ? [source.notes] : [...new Set(take.map((c) => c.notes))];
    for (const cursor of cursors) cursor.hidden = true;
    const current = take[target];
    const original = pair[target];
    const lane = material(current, target);
    tracks.forEach((button, i) => {
      pressed(button, i === target);
      button.querySelector('span').textContent = names[take[i].sound];
      button.querySelector('small').textContent = take[i].level + '%';
      button.classList.toggle('trying', take[i] !== pair[i]);
    });
    const width = $('#library').clientWidth;
    strips.forEach((button, i) => {
      const active =
        mode === 'notes'
          ? source.notes === i
          : mode === 'sound'
            ? source.sound === i
            : source.sound === i && source.notes === i;
      pressed(button, active);
      if (lastPalette !== palette || lastSize !== width)
        miniature(button.querySelector('canvas'), candidates[i], palette.ink);
    });
    lastPalette = palette;
    lastSize = width;
    $('#track-name').textContent = lane.name;
    const previous = $('#previous-sound');
    previous.hidden = current.sound === original.sound;
    previous.textContent = names[original.sound];
    $('#sound-field span').textContent = lane.instrument;
    sounds.value = String(current.sound);
    if (volume.dataset.current !== String(current.level)) {
      volume.value = volume.dataset.current = String(current.level);
    }
    $('#sound-field').classList.toggle('revision', current.sound !== original.sound);
    volume.classList.toggle('revision', current.level !== original.level);
    notation.classList.toggle('revision', current.notes !== original.notes);
    $('#source-bars').textContent = beats(candidates[source.notes]) / 4 + ' bars';
    $('#destination-bars').textContent = beats(lane) / 4 + ' bars';
    const shown = target + '-' + current.notes;
    if (visibleTrack === shown) return;
    visibleTrack = shown;
    lastHit = null;
    // Use the exact score writer, including rests and phrase breaks. Values
    // come from the closed preset catalogue, never from a shared string.
    const fragment = document.createDocumentFragment();
    for (const line of textOf(lane).split('\n').slice(3)) {
      const row = document.createElement('div');
      if (line.trim()) {
        const parts = line.trim().split(' ');
        for (const word of parts) {
          const span = document.createElement(
            ['step', 'note', 'for', 'chord', 'rest'].includes(word) ? 'b' : 'span',
          );
          span.textContent = word;
          if (row.childNodes.length) row.append(' ');
          row.append(span);
        }
        if (parts[0] !== 'step') row.dataset.event = '';
      } else row.className = 'break';
      fragment.append(row);
    }
    notation.replaceChildren(fragment);
    paper.scrollTop = 0;
    paper.classList.toggle('overflows', paper.scrollHeight > paper.clientHeight);
  }
  let events = [];
  function clock(beat, bars, track, solo) {
    if (!desktop.matches) return;
    if (shownBars !== bars) {
      shownBars = bars;
      meter.replaceChildren(...Array.from({ length: bars }, () => document.createElement('span')));
      lastBeat = undefined;
    }
    for (const index of playingNotes) {
      const cursor = cursors[index];
      cursor.hidden = beat == null;
      if (beat != null) cursor.style.left = ((beat / beats(candidates[index])) % 1) * 100 + '%';
    }
    const phase = beat == null ? -1 : Math.floor(beat) % (bars * 4);
    if (lastBeat !== phase) {
      lastBeat = phase;
      for (const [index, el] of Array.from(meter.children).entries()) {
        const steps = Math.max(0, Math.min(4, phase - index * 4 + 1));
        el.style.setProperty('--progress', steps * 25 + '%');
        el.classList.toggle('current', index === Math.floor(phase / 4));
      }
    }
    const step = beat == null || solo ? -1 : (beat % beats(track)) / (track.step * 4);
    if (!lastHit || step < lastHit.start || step >= lastHit.start + lastHit.duration) {
      lastHit?.node?.classList.remove('sounding');
      if (events[0]?.parentNode !== notation) events = [...notation.querySelectorAll('[data-event]')];
      const n = step < 0 ? -1 : track.events.findLastIndex((e) => e.start <= step);
      lastHit = n < 0 ? null : { ...track.events[n], node: events[n] };
      lastHit?.node?.classList.add('sounding');
      // Turn a page only at an event edge. Keep the text still for someone
      // reading or editing it, and return to the top after the final rest.
      if (lastHit?.node && !paper.matches(':hover,:focus-within') && !window.getSelection()?.toString()) {
        const y = lastHit.node.offsetTop;
        if (y < paper.scrollTop || y + lastHit.node.offsetHeight > paper.scrollTop + paper.clientHeight - 14)
          paper.scrollTop = n === 0 ? 0 : Math.max(0, y - paper.clientHeight * 0.25);
      }
    }
  }
  desktop.addEventListener('change', () => {
    lastSize = null;
    refresh();
  });
  new ResizeObserver(() => {
    if (desktop.matches && $('#library').clientWidth !== lastSize) refresh();
  }).observe($('#library'));
  return { paint, clock };
}

// Single-key actions stay out of text entry, native controls and dialogs.
// Preserve normal focus traversal and browser shortcuts.
export function shortcuts({ begin, finish, select, play, keep, undo, silence, abort }) {
  let tabbing = false;
  window.addEventListener(
    'pointerdown',
    () => {
      tabbing = false;
    },
    true,
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') tabbing = true;
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey ||
      $('#panel').open
    )
      return;
    if (e.code === 'Escape') {
      silence();
      return;
    }
    if (e.target.closest('select,input,textarea,[contenteditable]')) return;
    if (e.code === 'Space') {
      if (tabbing && e.target.closest('button,a')) return;
      e.preventDefault();
      if (!e.repeat) play();
      return;
    }
    if (!desktop.matches) return;
    if (e.repeat) return;
    const key = e.key.toLowerCase();
    if (/^[1-6]$/.test(key)) begin(e.code, Number(key) - 1);
    else if (key === 'c') begin(e.code);
    else if (key === 'a' || key === 'b') select(key === 'b' ? 1 : 0);
    else if (key === 'k') keep();
    else if (key === 'z') undo();
    else return;
    e.preventDefault();
  });
  window.addEventListener('keyup', (e) => finish(e.code));
  window.addEventListener('blur', abort);
}
