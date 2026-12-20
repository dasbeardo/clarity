/**
 * The documentation's pages, in reading order. The left column (a menu on
 * phones) is drawn from this list, and test/docs.test.js checks that every
 * page here exists and every page in docs/ is here.
 *
 * To add a page: write docs/<file>.html (copy a short guide page for the
 * frame), then add it below in the group it belongs to.
 */
export const PAGES = [
  { group: 'start', file: 'index.html', title: 'Start here' },

  { group: 'guide', file: 'sections.html', title: 'Sections and indentation' },
  { group: 'guide', file: 'oscillators.html', title: 'Oscillators and waves' },
  { group: 'guide', file: 'pitch.html', title: 'Volume, octave and pitch' },
  { group: 'guide', file: 'voices.html', title: 'Unison, mono and glide' },
  { group: 'guide', file: 'envelopes.html', title: 'Envelopes and inheritance' },
  { group: 'guide', file: 'filters.html', title: 'Filters' },
  { group: 'guide', file: 'effects.html', title: "Effects and master's chain" },
  { group: 'guide', file: 'modulation.html', title: 'LFOs and modulation' },
  { group: 'guide', file: 'variables.html', title: 'Variables and ranges' },
  { group: 'guide', file: 'chords.html', title: 'Notes, keys and chords' },
  { group: 'guide', file: 'arpeggios.html', title: 'Strums, arpeggios and bass' },
  { group: 'guide', file: 'tempo.html', title: 'Tempo' },
  { group: 'guide', file: 'loops.html', title: 'Loops and tracks' },
  { group: 'guide', file: 'songs.html', title: 'Songs, phrases and instruments' },

  { group: 'playing', file: 'keyboard.html', title: 'The computer keyboard' },
  { group: 'playing', file: 'midi.html', title: 'MIDI and controllers' },
  { group: 'playing', file: 'sharing.html', title: 'Sharing, saving and recording' },

  { group: 'reference', file: 'reference.html', title: 'Every attribute' },
  { group: 'reference', file: 'commands.html', title: 'Commands and shortcuts' },
  { group: 'reference', file: 'contributing.html', title: 'Source and contributing' },
];

export const REPO_URL = 'https://github.com/npyati/clarity';
