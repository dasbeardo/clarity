// Key mode (CL-55): `master` `key d minor` makes the number keys play the
// chords of the key. A key is a tonic and a scale; each step's chord is
// stacked in thirds from the scale's own tones.

const PITCH_CLASSES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const FLATS = { db: 'c#', eb: 'd#', gb: 'f#', ab: 'g#', bb: 'a#', cb: 'b', fb: 'e' };

// Semitones of each step from the tonic. A pentatonic scale borrows its
// chord qualities from its parent scale (`parent`), on its own five steps
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
};
const PENTATONIC_PARENT = {
  'major pentatonic': { scale: 'major', steps: [0, 1, 2, 4, 5] },
  'minor pentatonic': { scale: 'minor', steps: [0, 2, 3, 4, 6] },
};

const SCALE_NAMES = Object.keys(SCALES);

/** "d minor" -> { tonic: 2, scale: 'minor', name: 'd minor' }; null if not a key */
function parseKey(text) {
  if (typeof text !== 'string') return null;
  const words = text.trim().toLowerCase().split(/\s+/);
  if (words.length < 2) return null;
  const tonicWord = FLATS[words[0]] || words[0];
  const tonic = PITCH_CLASSES.indexOf(tonicWord);
  const scale = words.slice(1).join(' ');
  if (tonic < 0 || !SCALES[scale]) return null;
  return { tonic, scale, name: `${tonicWord} ${scale}` };
}

const keyRule = (value) => (value === 'none' || parseKey(value)
  ? null
  : `a note and a scale, like "d minor" (${SCALE_NAMES.join(', ')})`);

const TRIAD_NAMES = { '0 4 7': 'major', '0 3 7': 'minor', '0 3 6': 'diminished', '0 4 8': 'augmented' };
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];

/** The triad on step `index` (0-based) of a seven-note scale */
function triadOn(steps, index) {
  const at = (n) => steps[n % 7] + 12 * Math.floor(n / 7);
  const root = at(index);
  const shape = [0, at(index + 2) - root, at(index + 4) - root].join(' ');
  return { offset: root, quality: TRIAD_NAMES[shape] || shape };
}

/**
 * The chord a number key plays in a key: `digit` 1-8 (8 is V7). Returns
 * { offset, chord, numeral } with offset in semitones above the tonic, or
 * null when the key has no such step (a pentatonic has five).
 */
function stepChord(key, digit) {
  if (!key) return null;
  if (digit === 8) {
    return { offset: 7, chord: 'dominant7', numeral: 'V7' };
  }
  const parent = PENTATONIC_PARENT[key.scale];
  const steps = parent ? SCALES[parent.scale] : SCALES[key.scale];
  const index = parent ? parent.steps[digit - 1] : digit - 1;
  if (index === undefined || digit < 1 || digit > 7) return null;
  const { offset, quality } = triadOn(steps, index);
  const roman = ROMAN[index];
  const numeral = quality === 'major' ? roman.toUpperCase()
    : quality === 'augmented' ? `${roman.toUpperCase()}+`
    : quality === 'diminished' ? `${roman}°`
    : roman;
  return { offset, chord: quality, numeral };
}

/** Pitch class name of a step chord's root, "a#" */
function rootName(key, offset) {
  return PITCH_CLASSES[(key.tonic + offset) % 12];
}

/** Move a MIDI note to the nearest note in the key (ties go down) */
function snapToKey(midi, key) {
  if (!key) return midi;
  const inKey = new Set(SCALES[key.scale].map(s => (key.tonic + s) % 12));
  for (let d = 0; d <= 6; d++) {
    if (inKey.has(((midi - d) % 12 + 12) % 12)) return midi - d;
    if (inKey.has((midi + d) % 12)) return midi + d;
  }
  return midi;
}

// The number keys' chords sound with their tonic at C3's octave
const TONIC_OCTAVE_BASE = 48;

/**
 * What a number key plays in key mode: { midi, chord, numeral, label } or
 * null. `key` is a parsed key; `shift` the keyboard's octave shift.
 */
function keyModeNote(key, digit, shift = 0) {
  const step = stepChord(key, digit);
  if (!step) return null;
  const midi = TONIC_OCTAVE_BASE + key.tonic + step.offset + 12 * shift;
  return { midi, chord: step.chord, numeral: step.numeral, label: `${rootName(key, step.offset)} ${step.chord}` };
}

/**
 * The key in force: the last held section that sets `key` (a key, pad or
 * note section), else master's. `get(scope, attr)` reads the document.
 */
function currentKey(get, heldScopes = []) {
  for (const scope of [...heldScopes].reverse()) {
    const own = get(scope, 'key');
    if (own) return own === 'none' ? null : parseKey(own);
  }
  const master = get('master', 'key');
  return master && master !== 'none' ? parseKey(master) : null;
}

export {
  SCALES, SCALE_NAMES, parseKey, keyRule, stepChord, snapToKey, keyModeNote, currentKey, rootName,
};
