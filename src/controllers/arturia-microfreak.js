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
const knob = (id, label, cc, x, y) => ({ id, kind: 'knob', label, cc, x, y, w: 16, h: 16 });

const TOP = 34;     // oscillator and filter row
const BOTTOM = 84;  // cycling envelope, arp, lfo and envelope row

export default {
  id: 'arturia-microfreak',
  name: 'MicroFreak',
  maker: 'Arturia',
  match: ['microfreak', 'micro freak'],
  width: 311,
  height: 233,
  controls: [
    knob('glide', 'glide', 5, 16, TOP),
    knob('type', 'type', 9, 128, TOP),
    knob('wave', 'wave', 10, 158, TOP),
    knob('timbre', 'timbre', 12, 188, TOP),
    knob('shape', 'shape', 13, 218, TOP),
    knob('cutoff', 'cutoff', 23, 253, TOP),
    knob('resonance', 'reso', 83, 283, TOP),

    knob('rise', 'rise', 102, 16, BOTTOM),
    knob('fall', 'fall', 103, 44, BOTTOM),
    knob('hold', 'hold', 28, 72, BOTTOM),
    knob('amount', 'amount', 24, 100, BOTTOM),
    knob('arp-rate', 'arp', 91, 138, BOTTOM),
    knob('lfo-rate', 'lfo', 93, 168, BOTTOM),
    knob('attack', 'attack', 105, 203, BOTTOM),
    knob('decay', 'decay', 106, 230, BOTTOM),
    knob('sustain', 'sustain', 29, 257, BOTTOM),
    knob('filter-amount', 'filter', 26, 284, BOTTOM),

    // the touch strip bends pitch; the keyboard's Hold button sends sustain
    { id: 'pitch', kind: 'strip', label: 'bend', bend: true, x: 12, y: 126, w: 110, h: 12 },
    { id: 'hold-button', kind: 'pedal', label: 'hold', cc: 64, x: 134, y: 126, w: 30, h: 12 },

    // 25 touch keys, C3 to C5 with the octave buttons centred
    { id: 'keys', kind: 'keys', from: 48, to: 72, x: 12, y: 150, w: 287, h: 74 },
  ],
};
