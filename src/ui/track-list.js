import { sectionInk } from './section-colors.js';

// The small scores each span one repeat of their own track. The selected
// track alone gets a full ruler, so an eight-step phrase stays easy to read
// even beside a sixteen-bar hold.
const svgNS = 'http://www.w3.org/2000/svg';

function miniature() {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 120 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.append(document.createElementNS(svgNS, 'path'));
  return svg;
}

function rhythm(track) {
  const scale = 120 / track.length;
  let path = '';
  for (const event of track.events) {
    if (!event.pitch) continue;
    const width = event.duration * scale;
    const gap = Math.min(2, width * .22);
    path += 'M' + (event.start * scale) + ' 8h' + (width - gap);
  }
  return path;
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
  label.textContent = name;
  const instrument = document.createElement('span');
  instrument.className = 'track-sound';
  const preview = document.createElement('span');
  preview.className = 'track-preview';
  const svg = miniature();
  const marker = document.createElement('i');
  marker.hidden = true;
  preview.append(svg, marker);
  button.append(label, instrument, preview);
  row.append(sound, button);
  return { name, row, button, sound, svg, marker, instrument };
}

export function createTrackList(container, player, select, mute) {
  let rows = [];

  function sync(tracks = [], active, valid) {
    container.hidden = !tracks.length;
    container.classList.toggle('has-sounds', tracks.some(t => t.instrument));
    if (rows.length !== tracks.length || rows.some((row, i) => row.name !== tracks[i].name)) {
      rows = tracks.map((t, index) => {
        const item = makeRow(t.name, select, mute);
        item.row.style.setProperty('--track-ink', sectionInk(index));
        return item;
      });
      container.replaceChildren(...rows.map(item => item.row));
    }
    const selectedIndex = tracks.findIndex(t => t.name === active);
    container.parentElement.style.setProperty('--track-ink', selectedIndex < 0 ? '' : sectionInk(selectedIndex));
    for (const [i, item] of rows.entries()) {
      const { name, row, button, sound } = item;
      const selected = name === active;
      const muted = player.isMuted(name);
      item.instrument.textContent = tracks[i].instrument ?? 'global';
      button.disabled = !valid;
      sound.title = (muted ? 'Unmute ' : 'Mute ') + name;
      sound.setAttribute('aria-pressed', muted);
      row.classList.toggle('is-muted', muted);
      const newlySelected = selected && button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', selected);
      if (newlySelected) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      item.track = tracks[i];
    }
  }

  function paint(reducedMotion, section) {
    for (const item of rows) {
      item.row.classList.toggle('sitting-out', !!section && !section.tracks.includes(item.name));
      const pos = player.position(item.name);
      const track = pos?.loop ?? item.track;
      if (track !== item.shown) {
        item.shown = track;
        item.svg.firstChild.setAttribute('d', rhythm(track));
        item.button.title = [track.name, track.instrument, track.length + ' steps', '1/' + 1 / track.step].filter(Boolean).join(' · ');
      }
      item.marker.hidden = !pos;
      if (pos) {
        const at = reducedMotion ? pos.event.start : pos.step;
        item.marker.style.left = at / track.length * 100 + '%';
      }
    }
  }

  return { sync, paint };
}
