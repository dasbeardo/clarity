import { trackInk } from './section-colors.js';
import './track-list.css';

// One repeat per track. Use the score's exact step units for x, including
// the silences. The y axis follows the written roots within each phrase.
// A minimum octave keeps tiny intervals from looking like giant leaps.
export function trackContour({ length, step = 1, events }) {
  const pitches = events.filter(e => e.midi != null).map(e => e.midi);
  const low = pitches.length ? Math.min(...pitches) : 0;
  const high = pitches.length ? Math.max(...pitches) : 0;
  const center = (low + high) / 2;
  const scale = 22 / Math.max(12, high - low);
  const strokes = new Map();
  let attacks = '', bars = '';
  let previous;
  for (const event of events) {
    if (event.midi == null) {
      previous = null;
      continue;
    }
    const y = 16 - Math.round((event.midi - center) * scale);
    strokes.set(event, `M${event.start} ${y}h${event.duration}`);
    // A thin paper cut separates attacks without moving either endpoint.
    // Chord changes on the same held note leave an uninterrupted stroke.
    if (previous && (event.groupLine == null || previous.groupLine !== event.groupLine)) {
      attacks += `M${event.start} ${y - 3}v6`;
    }
    previous = event;
  }

  // Subdivide only at whole bars. Use wider intervals for long phrases.
  let stride = 1 / step;
  while (length > 8 * stride) stride *= 2;
  for (let x = stride; x < length; x += stride) bars += `M${x} 1v30`;
  return { notes: [...strokes.values()].join(''), strokes, attacks, bars };
}

function miniature() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('preserveAspectRatio', 'none');
  const line = name => {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', name);
    svg.append(path);
    return path;
  };
  const bars = line('track-bars'), notes = line('track-notes');
  const active = line('track-active'), attacks = line('track-attacks');
  let strokes, playing;
  function draw(track) {
    const paths = trackContour(track);
    strokes = paths.strokes;
    svg.setAttribute('viewBox', `0 0 ${track.length || 1} 32`);
    bars.setAttribute('d', paths.bars);
    notes.setAttribute('d', paths.notes);
    attacks.setAttribute('d', paths.attacks);
    attacks.setAttribute('stroke-width', Math.min(track.length * 0.006, 0.23));
  }
  function light(event) {
    if (playing === event) return;
    playing = event;
    active.setAttribute('d', strokes.get(event) ?? '');
  }
  return { svg, draw, light };
}

function makeRow(name, select, mute) {
  const row = document.createElement('div');
  row.className = 'track-row';
  const sound = document.createElement('button');
  sound.className = 'track-mute';
  sound.setAttribute('aria-label', 'Mute ' + name);
  sound.innerHTML = `<svg viewBox="0 0 20 20" height="17" width="17" aria-hidden="true">
    <path fill="currentColor" d="M1 7h4l6-5v16l-6-5H1z"/>
    <g fill="none" stroke="currentColor" stroke-width="1.8">
      <path class="speaker-on" d="M13 6q4 4 0 8M16 3q6 7 0 14"/>
      <path class="speaker-off" d="M13 7l6 6m-6 0 6-6"/>
    </g></svg>`;
  sound.onclick = () => mute(name);
  const button = document.createElement('button');
  button.className = 'track-select';
  button.setAttribute('aria-label', 'Select track ' + name);
  button.onclick = () => select(name);
  const label = document.createElement('span');
  label.className = 'track-name';
  label.textContent = name;
  const instrument = document.createElement('span');
  instrument.className = 'track-sound';
  const preview = document.createElement('span');
  preview.className = 'track-preview';
  const { svg, draw, light } = miniature();
  const marker = document.createElement('i');
  marker.hidden = true;
  preview.append(svg, marker);
  button.append(label, instrument, preview);
  row.append(sound, button);
  return { name, row, button, sound, draw, light, marker, instrument };
}

export function createTrackList(container, player, select, mute) {
  let rows = [];
  let selectedRow, lastHeight = 0;
  function revealSelection() {
    selectedRow?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // Write can collapse three tracks to one without changing the selected
  // track. Reveal it on shrink, but leave scrolling alone during playback.
  new ResizeObserver(([entry]) => {
    const { height } = entry.contentRect;
    if (height && height < lastHeight) revealSelection();
    lastHeight = height;
  }).observe(container);

  function sync(tracks = [], active, valid, hasGlobal = true, colors) {
    container.hidden = !tracks.length;
    if (rows.length !== tracks.length || rows.some((row, i) => row.name !== tracks[i].name)) {
      rows = tracks.map(t => makeRow(t.name, select, mute));
      container.replaceChildren(...rows.map(item => item.row));
    }
    const selectedIndex = tracks.findIndex(t => t.name === active);
    container.parentElement.style.setProperty('--track-ink', selectedIndex < 0 ? '' : trackInk(tracks[selectedIndex], selectedIndex, colors));
    for (const [i, item] of rows.entries()) {
      const { name, row, button, sound } = item;
      row.style.setProperty('--track-ink', trackInk(tracks[i], i, colors));
      const selected = name === active;
      const muted = player.isMuted(name);
      const instrument = tracks[i].instrument ?? (hasGlobal ? 'global' : 'choose sound');
      item.instrument.textContent = instrument;
      button.setAttribute('aria-description', instrument);
      button.disabled = !valid;
      const pending = player.mutePending(name);
      const action = muted ? 'unmute ' : 'mute ';
      sound.title = pending ? 'Tap to cancel ' + action + name + ' on the next beat' : action + name;
      sound.setAttribute('aria-description', pending ? 'Changes next beat. Press again to cancel.' : '');
      row.classList.toggle('mute-pending', pending);
      sound.setAttribute('aria-pressed', muted);
      row.classList.toggle('is-muted', muted);
      button.setAttribute('aria-pressed', selected);
      item.track = tracks[i];
    }
    if (selectedRow !== rows[selectedIndex]?.row) {
      selectedRow = rows[selectedIndex]?.row;
      revealSelection();
    }
  }

  function paint(reducedMotion, section) {
    for (const item of rows) {
      const present = !section || section.tracks.includes(item.name);
      item.row.classList.toggle('sitting-out', !present);
      const pos = player.position(item.name);
      let track = pos?.loop ?? item.track;
      // An empty named phrase has no running clock. Clear its miniature
      // instead of leaving the previously selected phrase on display.
      if (!pos && section?.phrases?.[item.name] && !player.songPending) {
        const phrase = track.phrases?.find(p => p.name === section.phrases[item.name]);
        if (phrase && !phrase.length) track = phrase;
      }
      if (track !== item.shown) {
        item.shown = track;
        item.draw(track);
        item.button.title = [item.name, item.track.instrument, track.length + ' steps', '1/' + 1 / item.track.step].filter(Boolean).join(' · ');
      }
      item.light(present && !player.isMuted(item.name) && track.volume !== 0 ? pos?.event : null);
      item.marker.hidden = !pos || !present;
      if (pos && present) {
        const at = reducedMotion ? pos.event.start : pos.step;
        item.marker.style.left = at / track.length * 100 + '%';
      }
    }
  }

  return { sync, paint };
}
