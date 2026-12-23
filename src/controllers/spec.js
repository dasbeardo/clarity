/**
 * The controller format (src/controllers/README.md), as code: what a
 * control may be, how its MIDI message reads, the checks every module has
 * to pass, and the geometry of a keyboard. Pure, so tests and the drawing
 * share it.
 */

/** Every kind of control a drawing may hold, and how it is drawn */
export const KINDS = {
  keys: 'a run of piano keys, from one MIDI note to another',
  knob: 'a round knob or encoder (cc)',
  fader: 'a straight slider (cc)',
  strip: 'a touch strip or wheel (cc, or bend for pitch)',
  pad: 'a drum pad (note)',
  button: 'a button (cc or note)',
  pedal: 'a pedal input (cc)',
};

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** The highest `pad N` the document takes */
export const PAD_MAX = 64;

const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * The message a control sends: { type: 'cc', number, channel } |
 * { type: 'note', number, channel } | { type: 'bend', channel } |
 * { type: 'keys', from, to, channel }. channel is 1-16, or null for any.
 */
export function messageOf(control) {
  const channel = control.channel ?? null;
  if (control.kind === 'keys') return { type: 'keys', from: control.from, to: control.to, channel };
  if (control.bend) return { type: 'bend', channel };
  if (control.cc !== undefined) return { type: 'cc', number: control.cc, channel };
  if (control.note !== undefined) {
    // A pad can name its number in the document (`pad: 13`), for pads that
    // don't send the usual channel 10, notes 36-51
    return control.pad !== undefined
      ? { type: 'note', number: control.note, channel, pad: control.pad }
      : { type: 'note', number: control.note, channel };
  }
  return null;
}

/**
 * Everything wrong with a controller module, as sentences; an empty list
 * means it is fine. Checked: the fields, unique ids, known kinds, one
 * valid MIDI message per control, every control inside the drawing, and
 * no two controls overlapping (unless they sit in different pad banks).
 */
export function validateController(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return ['the module must export a controller object as default'];
  const where = c.id || '(no id)';
  if (typeof c.id !== 'string' || !ID.test(c.id)) errors.push(`${where}: id must be lower-case words joined by hyphens`);
  for (const field of ['name', 'maker']) {
    if (typeof c[field] !== 'string' || !c[field].trim()) errors.push(`${where}: ${field} is missing`);
  }
  if (!Array.isArray(c.match) || !c.match.length || !c.match.every(m => typeof m === 'string' && m && m === m.toLowerCase())) {
    errors.push(`${where}: match must list lower-case pieces of the MIDI port name`);
  }
  if (!isNum(c.width) || c.width <= 0 || !isNum(c.height) || c.height <= 0) {
    errors.push(`${where}: width and height must be positive numbers`);
  }
  const banks = new Set();
  if (c.banks !== undefined) {
    if (!Array.isArray(c.banks)) errors.push(`${where}: banks must be a list`);
    else for (const b of c.banks) {
      if (!b || typeof b.id !== 'string' || typeof b.label !== 'string') errors.push(`${where}: each bank needs an id and a label`);
      else if (banks.has(b.id)) errors.push(`${where}: bank "${b.id}" is listed twice`);
      else banks.add(b.id);
    }
  }
  if (!Array.isArray(c.controls) || !c.controls.length) {
    errors.push(`${where}: controls must list at least one control`);
    return errors;
  }

  const ids = new Set();
  for (const k of c.controls) {
    const at = `${where} ${k && k.id ? k.id : '(control without id)'}`;
    if (!k || typeof k.id !== 'string' || !ID.test(k.id)) { errors.push(`${at}: id must be lower-case words joined by hyphens`); continue; }
    if (ids.has(k.id)) errors.push(`${at}: id is used twice`);
    ids.add(k.id);
    if (!KINDS[k.kind]) errors.push(`${at}: kind "${k.kind}" is not one of ${Object.keys(KINDS).join(', ')}`);
    if (![k.x, k.y, k.w, k.h].every(isNum) || k.w <= 0 || k.h <= 0) {
      errors.push(`${at}: x, y, w and h must be numbers, w and h above 0`);
    } else if (k.x < 0 || k.y < 0 || k.x + k.w > c.width || k.y + k.h > c.height) {
      errors.push(`${at}: lies outside the ${c.width} × ${c.height} drawing`);
    }
    if (k.channel !== undefined && !isInt(k.channel, 1, 16)) errors.push(`${at}: channel must be 1 to 16`);
    if (k.bank !== undefined && !banks.has(k.bank)) errors.push(`${at}: bank "${k.bank}" is not in banks`);
    if (k.label !== undefined && typeof k.label !== 'string') errors.push(`${at}: label must be text`);

    const sends = ['cc', 'note', 'bend'].filter(f => k[f] !== undefined);
    if (k.kind === 'keys') {
      if (sends.length) errors.push(`${at}: keys take from and to, not ${sends.join(' or ')}`);
      if (!isInt(k.from, 0, 127) || !isInt(k.to, 0, 127) || k.to <= k.from) errors.push(`${at}: from and to must be MIDI notes 0-127, from below to`);
      continue;
    }
    if (sends.length !== 1) { errors.push(`${at}: give exactly one of cc, note or bend`); continue; }
    if (k.cc !== undefined && !isInt(k.cc, 0, 127)) errors.push(`${at}: cc must be 0 to 127`);
    if (k.note !== undefined && !isInt(k.note, 0, 127)) errors.push(`${at}: note must be 0 to 127`);
    if (k.bend !== undefined && k.bend !== true) errors.push(`${at}: bend must be true`);
    if (k.kind === 'pad' && k.note === undefined) errors.push(`${at}: a pad sends a note`);
    if (k.pad !== undefined && (k.kind !== 'pad' || !isInt(k.pad, 1, PAD_MAX))) errors.push(`${at}: pad must be a pad's number, 1 to ${PAD_MAX}`);
    if ((k.kind === 'knob' || k.kind === 'fader' || k.kind === 'pedal') && k.cc === undefined) errors.push(`${at}: a ${k.kind} sends a cc`);
  }

  // Overlaps: rectangles that share area, unless they're in different banks
  const placed = c.controls.filter(k => k && [k.x, k.y, k.w, k.h].every(isNum));
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (a.bank && b.bank && a.bank !== b.bank) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      if (overlap) errors.push(`${where}: ${a.id} and ${b.id} overlap`);
    }
  }
  return errors;
}

const WHITE = new Set([0, 2, 4, 5, 7, 9, 11]);
export const isWhite = (note) => WHITE.has(((note % 12) + 12) % 12);

/**
 * The single keys of a `keys` control, each with its own rectangle:
 * [{ note, white, x, y, w, h }]. Black keys come after the white ones, so
 * drawn in order they sit on top.
 */
export function keyGeometry(k) {
  const notes = [];
  for (let n = k.from; n <= k.to; n++) notes.push(n);
  const whites = notes.filter(isWhite);
  const ww = k.w / whites.length;
  const bw = ww * 0.6;
  const bh = k.h * 0.6;
  const white = whites.map((note, i) => ({ note, white: true, x: k.x + i * ww, y: k.y, w: ww, h: k.h }));
  const black = [];
  let whiteIndex = -1;
  for (const note of notes) {
    if (isWhite(note)) { whiteIndex++; continue; }
    // On the line between the white key before it and the next
    const edge = k.x + (whiteIndex + 1) * ww;
    black.push({ note, white: false, x: edge - bw / 2, y: k.y, w: bw, h: bh });
  }
  return [...white, ...black];
}

/** Does `control` send this incoming message ({ type, number, channel 1-16 })? */
export function controlMatches(control, { type, number, channel }) {
  const m = messageOf(control);
  if (!m) return false;
  if (m.channel !== null && m.channel !== channel) return false;
  if (m.type === 'keys') return (type === 'note' || type === 'noteoff') && number >= m.from && number <= m.to;
  if (m.type === 'bend') return type === 'bend';
  if (m.type === 'note') return (type === 'note' || type === 'noteoff') && m.number === number;
  return m.type === type && m.number === number;
}

/**
 * A raw MIDI message as { type: 'note' | 'noteoff' | 'cc' | 'bend',
 * number, value, channel (1-16) }, or null for anything else.
 */
export function readMessage(data) {
  const [status = 0, d1 = 0, d2 = 0] = data;
  const kind = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  if (kind === 0x90 && d2 > 0) return { type: 'note', number: d1, value: d2, channel };
  if (kind === 0x80 || kind === 0x90) return { type: 'noteoff', number: d1, value: 0, channel };
  if (kind === 0xb0) return { type: 'cc', number: d1, value: d2, channel };
  if (kind === 0xe0) return { type: 'bend', number: 0, value: ((d2 << 7) | d1) - 8192, channel };
  return null;
}
