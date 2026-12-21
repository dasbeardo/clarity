/**
 * Arturia MiniLab mkII, as it leaves the factory.
 * The format is described in src/controllers/README.md.
 *
 * Sizes are millimetres on the top face, measured from the top left.
 *
 * Knob CCs are the factory "User" preset as Arturia's MIDI Control Center
 * ships it. Knobs 1 and 9 are endless encoders that Arturia sets to
 * relative CCs 112 and 114 for its own software; if yours send something
 * else, open the drawing and move them: HOT MIX learns the number.
 */
const KNOB_CCS = [
  // knob: 1    2   3   4   5   6   7   8
  112, 74, 71, 76, 77, 93, 73, 75,
  // knob: 9   10  11  12  13  14  15  16
  114, 18, 19, 16, 17, 91, 79, 72,
];

const COLUMN_X = 70;   // left edge of the first knob
const COLUMN_STEP = 35.5;

const knobs = KNOB_CCS.map((cc, i) => ({
  id: `knob-${i + 1}`,
  kind: 'knob',
  label: String(i + 1),
  cc,
  x: COLUMN_X + (i % 8) * COLUMN_STEP,
  y: i < 8 ? 14 : 42,
  w: 18,
  h: 18,
}));

// Eight pads, two banks: bank A sends notes 36-43, bank B 44-51, on channel 10
const pads = Array.from({ length: 16 }, (_, i) => ({
  id: `pad-${i + 1}`,
  kind: 'pad',
  label: String(i + 1),
  note: 36 + i,
  channel: 10,
  bank: i < 8 ? 'a' : 'b',
  x: COLUMN_X - 6 + (i % 8) * COLUMN_STEP,
  y: 70,
  w: 30,
  h: 30,
}));

export default {
  id: 'arturia-minilab-mk2',
  name: 'MiniLab mkII',
  maker: 'Arturia',
  match: ['minilab mkii', 'minilab mk2', 'minilab mk ii'],
  width: 355,
  height: 220,
  banks: [
    { id: 'a', label: 'pads 1–8' },
    { id: 'b', label: 'pads 9–16' },
  ],
  controls: [
    { id: 'pitch', kind: 'strip', label: 'pitch', bend: true, x: 12, y: 14, w: 12, h: 64 },
    { id: 'mod', kind: 'strip', label: 'mod', cc: 1, x: 32, y: 14, w: 12, h: 64 },
    { id: 'sustain', kind: 'pedal', label: 'sustain', cc: 64, x: 10, y: 88, w: 36, h: 14 },
    ...knobs,
    ...pads,
    // 25 keys, C3 to C5 with the octave buttons centred
    { id: 'keys', kind: 'keys', from: 48, to: 72, x: 10, y: 112, w: 335, h: 100 },
  ],
};
