/**
 * Every controller HOT MIX can draw. To add one, write its module (see
 * src/controllers/README.md) and add one line to the list below.
 */
import arturiaMiniLabMk2 from './arturia-minilab-mk2.js';
import arturiaMicroFreak from './arturia-microfreak.js';
import mAudioKeystation61es from './m-audio-keystation-61es.js';
import teenageEngineeringEp133 from './teenage-engineering-ep-133.js';

export const CONTROLLERS = [
  arturiaMiniLabMk2,
  mAudioKeystation61es,
  arturiaMicroFreak,
  teenageEngineeringEp133,
];

/** The drawing for a MIDI port name, or null when none matches */
export function matchController(portName, list = CONTROLLERS) {
  const name = String(portName || '').toLowerCase();
  if (!name) return null;
  return list.find(c => c.match.some(piece => name.includes(piece))) || null;
}

export const GENERIC_ID = 'generic';

/**
 * For a controller nobody has drawn yet: 25 keys, then a row for each
 * knob or pad it has sent since the page opened, so it can still be
 * mapped by moving things. `seen` is { ccs: number[], pads: number[] }.
 */
export function genericController({ ccs = [], pads = [], learnedPads = [] } = {}) {
  const controls = [];
  let y = 10;
  const shownCCs = [...new Set(ccs)].filter(cc => cc !== 64).slice(0, 12).sort((a, b) => a - b);
  shownCCs.forEach((cc, i) => controls.push({
    id: `cc-${cc}`, kind: 'knob', cc, x: 14 + i * 28, y, w: 16, h: 16,
  }));
  if (shownCCs.length) y += 26;
  const shownPads = [...new Set(pads)].slice(0, 12).sort((a, b) => a - b);
  shownPads.forEach((note, i) => controls.push({
    id: `pad-${note}`, kind: 'pad', note, channel: 10, x: 10 + i * 28, y, w: 22, h: 22,
  }));
  if (shownPads.length) y += 30;
  // Pads learned for this device (src/midi-pads.js): pad 1, 2... in the order learned
  learnedPads.slice(0, 12).forEach((p, i) => controls.push({
    id: `learned-${i + 1}`, kind: 'pad', label: String(i + 1), note: p.note, channel: p.channel, pad: i + 1,
    x: 10 + i * 28, y, w: 22, h: 22,
  }));
  if (learnedPads.length) y += 30;
  controls.push({ id: 'keys', kind: 'keys', from: 48, to: 72, x: 10, y, w: 335, h: 100 });
  y += 106;
  if (ccs.includes(64)) {
    controls.push({ id: 'sustain', kind: 'pedal', label: 'sustain', cc: 64, x: 300, y, w: 45, h: 14 });
    y += 20;
  }
  return {
    id: GENERIC_ID,
    name: 'any controller',
    maker: 'HOT MIX',
    match: ['generic'],
    width: 355,
    height: y,
    controls,
  };
}

/**
 * A drawing with the CCs this browser has learned for it (moving a
 * control while its picker is open). `learned` is { controlId: cc }.
 */
export function withLearned(controller, learned = {}) {
  if (!learned || !Object.keys(learned).length) return controller;
  return {
    ...controller,
    controls: controller.controls.map(k => (learned[k.id] !== undefined && k.cc !== undefined
      ? { ...k, cc: learned[k.id], learned: true }
      : k)),
  };
}
