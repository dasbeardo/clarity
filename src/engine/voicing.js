/**
 * Voicing — pure chord-voicing logic (no audio), so it is unit-testable.
 *
 *   resolveChord(spec, table)  -> { intervals, custom } | null
 *   voiceChord(root, intervals, { voicing, register, previous, leading, custom })
 *     -> sorted MIDI note numbers
 *
 * Voicings (applied to close position):
 *   close  - stacked as defined (root position)
 *   open   - second-lowest tone up an octave
 *   drop2  - second-highest tone down an octave
 *   spread - root down an octave, upper tones as defined
 *
 * `register` (MIDI number) moves the whole chord by octaves so its centre
 * sits as near the register as possible. `leading` picks, among every
 * inversion of the chord in nearby octaves, the one that moves least from
 * the previous chord. Custom numeric chords ("0 4 7 11") are exact: no
 * voicing or leading applies to them.
 */

const NOTE_INDEX = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** 'c4' | 'f#3' | 'bb2' -> MIDI number, or null */
export function noteNameToMidi(name) {
  if (typeof name !== 'string') return null;
  const m = /^([a-g])([#b]?)(-?\d)$/i.exec(name.trim());
  if (!m) return null;
  let pc = NOTE_INDEX[m[1].toLowerCase()];
  if (m[2] === '#') pc += 1;
  if (m[2] === 'b') pc -= 1;
  return (parseInt(m[3], 10) + 1) * 12 + pc;
}

/**
 * @param {string|null} spec - chord name, 'none', or custom "0 4 7"
 * @param {Object} table - { name: [semitones incl. 0] }
 */
export function resolveChord(spec, table) {
  if (spec === null || spec === undefined || spec === '' || spec === 'none') {
    return { intervals: [0], custom: false };
  }
  if (typeof spec === 'string' && /^[\d\s-]+$/.test(spec.trim())) {
    const intervals = spec.trim().split(/\s+/).map(s => parseInt(s, 10)).filter(n => !isNaN(n));
    return intervals.length ? { intervals, custom: true } : null;
  }
  const intervals = table[spec];
  if (!intervals) return null;
  const withRoot = intervals.includes(0) ? [...intervals] : [0, ...intervals];
  return { intervals: withRoot.sort((a, b) => a - b), custom: false };
}

function applyVoicing(notes, voicing) {
  const n = [...notes].sort((a, b) => a - b);
  if (n.length < 3) return n;
  switch (voicing) {
    case 'open':
      n[1] += 12;
      break;
    case 'drop2':
      n[n.length - 2] -= 12;
      break;
    case 'spread':
      n[0] -= 12;
      break;
    default:
      break;
  }
  return n.sort((a, b) => a - b);
}

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

function toRegister(notes, register) {
  if (register === null || register === undefined) return notes;
  const shift = Math.round((register - mean(notes)) / 12) * 12;
  return notes.map(x => x + shift);
}

/** Movement cost from previous chord: each new tone to its nearest old one */
function movement(notes, previous) {
  let cost = 0;
  for (const x of notes) {
    let best = Infinity;
    for (const p of previous) best = Math.min(best, Math.abs(x - p));
    cost += best;
  }
  // Small tie-breaker that keeps the chord from drifting in register
  return cost + Math.abs(mean(notes) - mean(previous)) * 0.25;
}

/** Every inversion of a close-position chord, in octaves around it */
function candidates(notes) {
  const out = [];
  let inv = [...notes].sort((a, b) => a - b);
  for (let i = 0; i < notes.length; i++) {
    for (const oct of [-24, -12, 0, 12]) out.push(inv.map(x => x + oct));
    inv = [...inv.slice(1), inv[0] + 12];
  }
  return out;
}

export function voiceChord(root, intervals, {
  voicing = 'close', register = null, previous = null, leading = false, custom = false,
} = {}) {
  const base = intervals.map(st => root + st);
  if (custom || base.length === 1) return base.sort((a, b) => a - b);

  if (leading && previous && previous.length) {
    let best = null;
    let bestCost = Infinity;
    for (const cand of candidates(base)) {
      const voiced = applyVoicing(cand, voicing);
      // A register keeps leading from wandering up or down over time
      const pull = register === null || register === undefined ? 0 : Math.abs(mean(voiced) - register) * 0.3;
      const cost = movement(voiced, previous) + pull;
      if (cost < bestCost) { best = voiced; bestCost = cost; }
    }
    return best;
  }

  return toRegister(applyVoicing(base, voicing), register);
}

/** Order chord tones for strum/arp */
export function orderNotes(notes, direction, octaves = 1) {
  const up = [...notes].sort((a, b) => a - b);
  let span = [];
  for (let o = 0; o < Math.max(1, octaves); o++) span.push(...up.map(x => x + 12 * o));
  switch (direction) {
    case 'down':
      return span.reverse();
    case 'updown':
      return span.length > 2 ? [...span, ...span.slice(1, -1).reverse()] : span;
    case 'random':
      return span; // shuffled per step by the caller
    default:
      return span;
  }
}
