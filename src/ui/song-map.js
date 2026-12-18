// Each horizontal lane follows one track across the whole song. Its width
// is measured in beats, independent of the selected track's step size.
export function createSongMap(container, goTo, repeat) {
  const button = container.querySelector('#loop-song-map');
  const label = container.querySelector('#loop-song-name');
  const count = container.querySelector('#loop-song-count');
  const name = container.querySelector('#loop-song-label');
  const clock = container.querySelector('#loop-song-time');
  const svg = button.querySelector('svg');
  const sectionMark = button.querySelector('span');
  const head = button.querySelector('i');
  let song, tempo, active, held, lastBeat, lastSecond;

  name.onclick = repeat;

  label.onclick = () => goTo(song.line);
  button.onclick = event => {
    const box = button.getBoundingClientRect();
    const beat = (event.clientX - box.left) / box.width * song.beats;
    const section = event.detail ? song.sections.findLast(s => s.start <= beat) : active;
    goTo(section?.line ?? song.line);
  };

  function sync(score, bpm, enabled, pending) {
    label.disabled = button.disabled = !enabled || pending;
    if (pending) return;
    container.hidden = !score.song;
    if (song === score.song && tempo === bpm) return;
    song = score.song;
    tempo = bpm;
    if (!song) return;
    const names = score.tracks.map(t => t.name);
    let lanes = '', cuts = '';
    for (const { start, beats, tracks } of song.sections) {
      for (const track of tracks) lanes += 'M' + start + ' ' + (names.indexOf(track) + .5) + 'h' + beats;
      if (start) cuts += 'M' + start + ' 0v' + names.length;
    }
    svg.setAttribute('viewBox', '0 0 ' + song.beats + ' ' + names.length);
    svg.firstChild.setAttribute('d', lanes);
    svg.lastChild.setAttribute('d', cuts);
    button.title = 'Go to a section in the score';
    active = held = lastBeat = lastSecond = undefined;
    paint(null);
  }

  function paint(position, reducedMotion) {
    if (!song) return;
    const beat = position ? Math.floor(position.beat) : null;
    const hold = position?.hold;
    if (lastBeat !== beat || held !== !!hold) {
      const bars = Math.ceil(song.beats / 4);
      count.textContent = position ? 'bar ' + (1 + Math.floor(beat / 4)) + ' / ' + bars
        : song.beats % 4 ? song.beats + (song.beats === 1 ? ' beat' : ' beats')
        : bars + (bars === 1 ? ' bar' : ' bars');
      lastBeat = beat;
    }
    // Bars and the playhead follow the score. The clock follows the take.
    const seconds = position ? Math.floor(position.elapsed * 60 / tempo) : Math.round(song.beats * 60 / tempo);
    if (seconds !== lastSecond) {
      clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      lastSecond = seconds;
    }
    const section = position?.section ?? null;
    if (active !== section || held !== !!hold) {
      active = section;
      held = !!hold;
      name.hidden = !active;
      name.setAttribute('aria-pressed', held);
      head.hidden = sectionMark.hidden = !active;
      sectionMark.classList.toggle('repeating', held);
      if (active) {
        name.querySelector('span').textContent = active.label || 'repeat';
        name.title = held ? 'Finish this pass and continue' : 'Repeat ' + (active.label || 'this section');
        name.setAttribute('aria-label', name.title);
        const range = hold ?? active;
        sectionMark.style.left = range.start / song.beats * 100 + '%';
        sectionMark.style.width = range.beats / song.beats * 100 + '%';
      }
    }
    if (position) head.style.left = (reducedMotion ? beat : position.beat) / song.beats * 100 + '%';
  }

  return { sync, paint };
}
