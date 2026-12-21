/**
 * Arturia MicroFreak, as it leaves the factory.
 * The format is described in src/controllers/README.md.
 *
 * Sizes are millimetres on the top face, measured from the top left. The
 * overall size is Arturia's; the parts are placed by eye.
 *
 * The MicroFreak is a synth, but over USB its knobs send the CCs listed
 * in its manual's MIDI chart, so they can drive variables here. The
 * preset, matrix and volume knobs send nothing and are not drawn. If a
 * knob sends a different number on yours, open the drawing and move it:
 * the drawing learns it.
 */
// Knob centres, read off a photo of the top face (600 px across 311 mm)
const knob = (id, label, cc, cx, cy) => ({ id, kind: 'knob', label, cc, x: cx - 8, y: cy - 8, w: 16, h: 16 });

const MIDDLE = 61;  // glide, oscillator, filter and cycling envelope row
const LOWER = 96;   // arp, lfo and envelope row

export default {
  id: 'arturia-microfreak',
  name: 'MicroFreak',
  maker: 'Arturia',
  match: ['microfreak', 'micro freak'],
  width: 311,
  height: 233,
  controls: [
    // the top row (matrix, preset, volume) sends nothing
    knob('glide', 'glide', 5, 22, MIDDLE),
    knob('type', 'type', 9, 53, MIDDLE),
    knob('wave', 'wave', 10, 73, MIDDLE),
    knob('timbre', 'timbre', 12, 93, MIDDLE),
    knob('shape', 'shape', 13, 115, MIDDLE),
    knob('cutoff', 'cutoff', 23, 158, MIDDLE),
    knob('resonance', 'reso', 83, 179, MIDDLE),
    knob('rise', 'rise', 102, 223, MIDDLE),
    knob('fall', 'fall', 103, 246, MIDDLE),
    knob('hold', 'hold', 28, 269, MIDDLE),
    knob('amount', 'amount', 24, 293, MIDDLE),

    knob('arp-rate', 'arp', 91, 112, LOWER),
    knob('lfo-rate', 'lfo', 93, 182, LOWER),
    knob('attack', 'attack', 105, 228, LOWER),
    knob('decay', 'decay', 106, 249, LOWER),
    knob('sustain', 'sustain', 29, 269, LOWER),
    knob('filter-amount', 'filter', 26, 293, LOWER),

    // above the keys: Hold at the far left (it sends sustain), the bend strip on the right
    { id: 'hold-button', kind: 'pedal', label: 'hold', cc: 64, x: 9, y: 122, w: 14, h: 14 },
    { id: 'pitch', kind: 'strip', label: 'bend', bend: true, x: 166, y: 121, w: 140, h: 15 },

    // 25 touch keys, C3 to C5 with the octave buttons centred
    { id: 'keys', kind: 'keys', from: 48, to: 72, x: 5, y: 148, w: 301, h: 80 },
  ],
};
