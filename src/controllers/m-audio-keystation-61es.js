/**
 * M-Audio Keystation 61es, as it leaves the factory.
 * The format is described in src/controllers/README.md.
 *
 * Sizes are millimetres on the top face, measured from the top left. The
 * overall size is from M-Audio's spec sheet; the parts are placed by eye.
 *
 * It has no knobs or pads: a volume slider (cc 7), a pitch wheel, a
 * modulation wheel (cc 1) and a sustain pedal input. The octave and
 * Advanced Functions buttons change the keyboard itself and send nothing,
 * so they are not drawn; the slider can be set to another cc from the
 * Advanced Functions, and the drawing learns it if yours is.
 */
export default {
  id: 'm-audio-keystation-61es',
  name: 'Keystation 61es',
  maker: 'M-Audio',
  match: ['keystation 61es', 'keystation 61 es', 'keystation 61'],
  width: 990,
  height: 216,
  controls: [
    { id: 'volume', kind: 'fader', label: 'volume', cc: 7, x: 22, y: 18, w: 14, h: 56 },
    { id: 'sustain', kind: 'pedal', label: 'sustain', cc: 64, x: 54, y: 18, w: 44, h: 14 },
    { id: 'pitch', kind: 'strip', label: 'pitch', bend: true, x: 24, y: 104, w: 22, h: 84 },
    { id: 'mod', kind: 'strip', label: 'mod', cc: 1, x: 62, y: 104, w: 22, h: 84 },
    // 61 keys, C2 to C7 with the octave buttons centred
    { id: 'keys', kind: 'keys', from: 36, to: 96, x: 116, y: 62, w: 864, h: 144 },
  ],
};
