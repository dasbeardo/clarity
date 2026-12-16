import { scoreIdentifier } from './loop.js';

export const MAX_SONG_BARS = 4096;

// Track subdivisions vary, so song positions are always counted in quarter
// notes from beat zero. Keep one row per section, even for very long songs.
export function parseSong(lines, index, getIndent, { errors, sourceMap }) {
  const line = index + 1;
  const song = { line, endLine: line, beats: 0, sections: [] };
  const error = (line, message) => errors.push({ line, message });
  const code = raw => raw.replace(/(?:^|\s)#.*/, '').trim();
  sourceMap.set(line, { kind: 'song', line, attribute: 'song' });
  if (getIndent(lines[index])) error(line, 'Start "song" at the left margin.');
  if (code(lines[index]) !== 'song') error(line, 'Write "song" on its own line. The loop already names the piece.');

  let level;
  for (let i = index + 1; i < lines.length; i++) {
    const text = code(lines[i]);
    if (!text) continue;
    const indent = getIndent(lines[i]);
    // A number cannot start another top-level block. Point to the stray
    // row itself rather than reporting an empty song on the line above.
    if (!indent && !/^\d/.test(text)) break;
    const line = i + 1;
    song.endLine = line;
    sourceMap.set(line, { kind: 'song', line, attribute: 'section' });
    if (!indent) {
      error(line, 'Indent this section under "song".');
      continue;
    }
    level ??= indent;
    if (indent !== level) error(line, 'Align all sections at the same indentation under "song".');

    const [count, unit, ...tracks] = text.split(/\s+/);
    const label = tracks[0]?.endsWith(':') ? tracks.shift().slice(0, -1) : null;
    if (!/^[1-9]\d*$/.test(count)) {
      error(line, 'Start with a positive whole number of bars or beats, e.g. "2 bars keys".');
    } else if (!/^(bars?|beats?)$/.test(unit)) {
      error(line, 'Give the length in bars or beats, e.g. "1 bar keys" or "3 beats bass".');
    } else if (label !== null && !scoreIdentifier.test(label)) {
      error(line, 'Give the section a name before the colon, e.g. "8 bars verse: keys bass".');
    } else if (!tracks.length) {
      error(line, 'Name the tracks to play, e.g. "2 bars keys bass".');
    } else {
      const beats = Number(count) * (unit.startsWith('bar') ? 4 : 1);
      if (song.beats + beats > 4 * MAX_SONG_BARS) {
        error(line, `Shorten the song to at most ${MAX_SONG_BARS} bars.`);
        continue;
      }
      const section = { line, start: song.beats, beats, tracks };
      if (label !== null) {
        section.label = label;
        sourceMap.get(line).label = label;
      }
      song.sections.push(section);
      song.beats += beats;
    }
  }
  if (song.endLine === line) error(line, 'Add a section under "song", e.g. "  2 bars keys bass".');
  return song;
}

// A song may come before the loop that supplies its tracks.
export function attachSong(song, loop, errors) {
  if (!loop?.tracks?.length) {
    errors.push({ line: song.line, message: 'A song needs a loop with named tracks. Add a track such as "track keys" under the loop.' });
    return;
  }
  const byName = new Map(loop.tracks.map(track => [track.name, track]));
  for (const section of song.sections) {
    const { line, tracks, label } = section;
    const seen = new Set();
    for (const [i, ref] of tracks.entries()) {
      const [name, explicit, extra] = ref.split('.');
      if (extra !== undefined || !scoreIdentifier.test(name) || (explicit !== undefined && !scoreIdentifier.test(explicit))) {
        errors.push({ line, message: `Write a track name or track.phrase, e.g. "keys" or "keys.verse". Check "${ref}".` });
        break;
      }
      const track = byName.get(name);
      if (!track) {
        errors.push({ line, message: `Unknown track "${name}". Choose from ${[...byName.keys()].join(', ')}.` });
        break;
      }
      if (seen.has(name)) {
        errors.push({ line, message: `List "${name}" only once in this section.` });
        break;
      }
      seen.add(name);
      tracks[i] = name;
      // A label selects the same phrase on each named part. Explicit
      // references can make one part vary while the others keep playing.
      if (!track.phrases?.length) {
        if (explicit) errors.push({ line, message: `"${name}" has no named phrases. Use "${name}" or add "phrase ${explicit}" to that track.` });
        continue;
      }
      const chosen = explicit ?? label ?? track.phrases[0].name;
      if (!track.phrases.some(p => p.name === chosen)) {
        errors.push({ line, message: `Unknown phrase "${chosen}" on "${name}". Choose from ${track.phrases.map(p => p.name).join(', ')}.` });
        continue;
      }
      section.phrases ??= Object.create(null);
      section.phrases[name] = chosen;
    }
  }
  loop.song = song;
}
