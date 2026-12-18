import { InstanceStore } from '../../dsl/instance-store.js';
import { Parser } from '../../dsl/parser.js';
import * as schemas from '../../dsl/schemas.js';
import { sectionInk } from '../section-colors.js';

// All horizontal positions use quarter-note beats. For loops, show one
// pass of the longest part. Song rows instead show when each part is in.
export function diagramFor(text) {
  const { loop } = new Parser(schemas, new InstanceStore()).parse(text);
  const tracks = loop.tracks ?? [loop];
  const period = t => t.length * t.step * 4;
  const beats = loop.song?.beats ?? Math.max(...tracks.map(period));
  const lanes = tracks.map(track => {
    const marks = [];
    if (loop.song) {
      for (const row of loop.song.sections) {
        if (!row.tracks.includes(track.name)) continue;
        const phrase = row.phrases?.[track.name];
        const previous = marks.at(-1);
        // A section boundary alone doesn't restart the track.
        if (previous && previous.start + previous.beats === row.start && previous.phrase === phrase) {
          previous.beats += row.beats;
        } else {
          marks.push({ start: row.start, beats: row.beats, phrase });
        }
      }
    } else if (period(track) > 0) {
      for (let at = 0; at < beats; at += period(track)) {
        for (const event of track.events) {
          const start = at + event.start * track.step * 4;
          if (event.midi == null || start >= beats) continue;
          marks.push({ start, beats: Math.min(beats - start, event.duration * track.step * 4), midi: event.midi });
        }
      }
    }
    return { name: track.name, marks };
  });
  return { beats, lanes, song: !!loop.song };
}

export function drawScore(text) {
  const { beats, lanes, song } = diagramFor(text);
  const figure = document.createElement('figure');
  figure.className = 'guide-figure';
  const caption = document.createElement('figcaption');
  const length = beats > 32 ? (beats / 4) + ' bars' : beats + ' beats';
  caption.textContent = (song ? 'track entrances' : 'notes and rests') + ' · ' + length;
  figure.append(caption);
  for (const [index, { name, marks }] of lanes.entries()) {
    const label = document.createElement('span');
    label.textContent = name;
    const lane = document.createElement('div');
    lane.setAttribute('aria-hidden', 'true');
    lane.style.setProperty('--beat', (beats > 32 ? 400 : 100) / beats + '%');
    lane.style.setProperty('--part', sectionInk(index));
    const pitches = marks.map(m => m.midi ?? 0);
    const top = Math.max(...pitches);
    const span = top - Math.min(...pitches);
    for (const mark of marks) {
      const bar = document.createElement('i');
      bar.style.left = mark.start * 100 / beats + '%';
      bar.style.width = mark.beats * 100 / beats + '%';
      if (span > 0) bar.style.top = 12 + 52 * (top - mark.midi) / span + '%';
      if (mark.phrase && mark.beats / beats >= 0.18 && beats <= 32) {
        bar.textContent = mark.phrase;
        bar.className = 'guide-phrase';
      }
      lane.append(bar);
    }
    figure.append(label, lane);
  }
  return figure;
}
