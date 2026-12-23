/**
 * teenage engineering EP-133 K.O. II.
 * The format is described in src/controllers/README.md.
 *
 * Source: teenage engineering's EP-133 guide, system chapter,
 * https://teenage.engineering/guides/ep-133/system
 *   14.1 midi implementation chart: note numbers "36-47 (group a)",
 *        "48-59 (group b)", "60-71 (group c)", "72-83 (group d)";
 *        basic channel 1 by default.
 *   14.2 midi note map: within a group the twelve notes run
 *        . 0 enter 1 2 3 4 5 6 7 8 9 (36 is ".", 37 "0", 38 "enter",
 *        39 "1" ... 47 "9"). In keys mode the pads play chromatically instead.
 *   14.5 midi cc map: the CCs it lists (1, 12, 13, 64) are ones it
 *        receives; the guide doesn't say its knobs or fader send any, so
 *        they aren't drawn here.
 *
 * Pads don't send on channel 10 as most controllers' do, so each one names
 * its number in the document: group A is pad 1 to 12 in that note order
 * ("." is pad 1, "9" is pad 12), group B pad 13 to 24, C 25 to 36, D 37 to 48.
 * A pad's channel can be changed in its sound's MIDI page, so any channel
 * is accepted.
 *
 * Size: 240 × 176 mm (maker's spec). Parts are placed by eye from photos;
 * only the pads are drawn.
 */
const GROUPS = ['a', 'b', 'c', 'd'];

// The pad grid as printed, top row first, and each pad's place in the note order
const ROWS = [
  ['7', '8', '9'],
  ['4', '5', '6'],
  ['1', '2', '3'],
  ['.', '0', 'enter'],
];
const NOTE_ORDER = ['.', '0', 'enter', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const PAD = 30;
const GAP = 8;
const LEFT = 122;
const TOP = 22;

const pads = GROUPS.flatMap((group, g) => ROWS.flatMap((row, r) => row.map((label, c) => {
  const index = NOTE_ORDER.indexOf(label);
  return {
    id: `pad-${group}-${label === '.' ? 'dot' : label}`,
    kind: 'pad',
    label,
    note: 36 + g * 12 + index,
    pad: g * 12 + index + 1,
    bank: group,
    x: LEFT + c * (PAD + GAP),
    y: TOP + r * (PAD + GAP),
    w: PAD,
    h: PAD,
  };
})));

export default {
  id: 'teenage-engineering-ep-133',
  name: 'EP-133 K.O. II',
  maker: 'teenage engineering',
  match: ['ep-133', 'ep133', 'ep 133', 'k.o. ii', 'k.o.ii', 'ko ii', 'ko-ii'],
  width: 240,
  height: 176,
  banks: GROUPS.map((group, g) => ({ id: group, label: `group ${group.toUpperCase()}: pads ${g * 12 + 1}–${g * 12 + 12}` })),
  controls: pads,
};
