/**
 * The "playing" readout: the held chord big, then the sounding notes (root
 * notes strong, chord tones faint). Pure, so the app can compare what it
 * would write with what is already there and leave the live region alone.
 */

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

/** 440 -> "a4" */
export function noteName(frequency) {
  const midi = Math.round(12 * Math.log2(frequency / 440) + 69);
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

// "c major" -> root "C", quality "maj" (as the chord keys write it)
const QUALITY = {
  major: 'maj', minor: 'min', diminished: 'dim', augmented: 'aug',
  major7: 'maj7', minor7: 'm7', dominant7: '7', minor7b5: 'm7b5',
  diminished7: 'dim7', major6: '6', minor6: 'm6', major9: 'maj9', minor9: 'm9',
};

/**
 * A chord label as the readout shows it: the root big, the quality after
 * it. Several chords ("c major, g major") are shown as written.
 */
export function chordHTML(label, { idle = false } = {}) {
  const m = /^([a-g][#b]?)\s+(\S+)$/i.exec(label.trim());
  const root = m && m[1][0].toUpperCase() + m[1].slice(1);
  const quality = m && (QUALITY[m[2]] || m[2]);
  const inner = m
    ? `<span class="chord-root">${esc(root)}</span> <span class="chord-quality">${esc(quality)}</span>`
    : esc(label);
  // (data-t is the riso overprint's second pass: the text as shown)
  return `<span class="note-chord overprint${idle ? ' is-idle' : ''}" data-t="${esc(m ? `${root} ${quality}` : label)}">${inner}</span>`;
}

const esc = (t) => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/**
 * @param {object} o
 * @param {Array<{frequency, isSynthetic}>} o.voices - what sounds now
 * @param {string[]} o.labels - labels of the held notes ("c major")
 * @param {boolean} o.holding - a key, pad or pedal is still holding a note
 * @param {string|null} o.previous - what the readout shows now
 * @returns {string} the readout's HTML
 */
export function readoutHTML({ voices, labels = [], holding = false, previous = null }) {
  const chords = [...new Set(labels)].filter(l => /\s/.test(l));
  const chord = chords.length ? chordHTML(chords.join(', ')) : '';
  if (voices.length === 0) {
    // Between the steps of an arpeggio or a bass rhythm nothing sounds for
    // a moment, but the chord is still held: keep showing it
    if (!holding) return '--';
    if (previous && previous !== '--') return previous;
    return chord || '--';
  }
  const notes = voices.map(v => {
    const name = noteName(v.frequency);
    return v.isSynthetic
      ? `<span class="note-synthetic">${name}</span>`
      : `<span class="note-played">${name}</span>`;
  }).join('<span class="note-sep"> · </span>');
  return `${chord}<span class="note-list">${notes}</span>`;
}
