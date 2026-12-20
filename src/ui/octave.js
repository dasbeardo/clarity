/**
 * Octave shift for the computer keyboard and the phone's one octave.
 * The keys sit from C3 to D#6; - and = (or ‹ › on the strip) move them all
 * by an octave, three each way, so they reach from C0 to D#9.
 */
export const OCTAVE_RANGE = { min: -3, max: 3 };

/** The shift after a step of `delta`, kept in range */
export function stepOctave(shift, delta) {
  return Math.max(OCTAVE_RANGE.min, Math.min(OCTAVE_RANGE.max, shift + delta));
}

/** A key's MIDI note under a shift (undefined for a key that plays none) */
export function shiftedNote(base, shift) {
  return base === undefined ? undefined : base + 12 * shift;
}

/** What the strip shows: "oct 0", "oct +1", "oct -2" */
export function octaveLabel(shift) {
  return `oct ${shift > 0 ? '+' : ''}${shift}`;
}

/** The keys that step the octave, by keyOfEvent's key */
export const OCTAVE_KEYS = { '-': -1, '=': 1 };
