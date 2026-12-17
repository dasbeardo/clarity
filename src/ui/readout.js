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
  const chord = chords.length
    ? `<span class="note-chord overprint" data-t="${esc(chords.join(', '))}">${esc(chords.join(', '))}</span>`
    : '';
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
