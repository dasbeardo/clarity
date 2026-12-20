// Small, editable Clarity instruments. Choosing a new sound copies its
// definition into the score so the document carries everything it needs.
import { VOICE_SCHEMAS } from './dsl/schemas.js';

function voiceTemplate(model, name = model, settings = {}) {
  const params = Object.entries(VOICE_SCHEMAS[model].attributes);
  return [`instrument ${name}`, `  voice ${model}`,
    ...params.map(([key, attr]) => `    ${key} ${settings[key] ?? attr.default}`)].join('\n');
}

export const WIRE_INSTRUMENTS = {
  wire: voiceTemplate('wire'),
  muted: voiceTemplate('wire', 'muted', { point: 74, hardness: 31, damp: 76, pair: 0 }),
  bridge: voiceTemplate('wire', 'bridge', { point: 13, hardness: 78, damp: 48, pair: 14 }),
};

const H1_INSTRUMENTS = {
  kalimba: voiceTemplate('kalimba'),
  aurora: voiceTemplate('aurora'),
};

// Only new-instrument menus depend on the current score. Keep the full
// registry available for pasted scores, saved Parts and audition previews.
export function usesH1(store) {
  return store.getTriggersByType('instrument').some(key =>
    Object.hasOwn(H1_INSTRUMENTS, store.getInstrumentVoice(key)?.model));
}

export function templatesForScore(store) {
  const h1 = usesH1(store);
  return Object.keys(TRACK_INSTRUMENTS).filter(name => h1 || !Object.hasOwn(H1_INSTRUMENTS, name));
}

export const TRACK_INSTRUMENTS = {
  ...WIRE_INSTRUMENTS,
  ...H1_INSTRUMENTS,

  tines: `instrument tines
  attack 4
  decay 850
  sustain 33
  release 480
  oscillator body
    wave sine
    volume 32
    attack 6
    sustain 96
  oscillator chime
    wave sine
    octave 2
    pitch 702
    detune 8
    volume 11
      modulation strike
    attack 4
    sustain 5
  envelope strike
    attack 3
    decay 193
    sustain 0
    release 70
    depth 87
  pan left
    position -18`,

  haze: `instrument haze
  attack 860
  decay 1200
  sustain 92
  release 1050
  oscillator mist
    wave sine
    volume 17
      modulation tide
    attack 340
    sustain 90
    release 1200
  oscillator halo
    wave triangle
    volume 9
    detune 4
    attack 670
    sustain 88
    release 1200
  oscillator glow
    wave sine
    octave 1
    detune -5
    volume 5
    attack 1100
    sustain 92
    release 1200
  lfo tide
    wave sine
    rate 0.21
    depth 17
  pan right
    position 23`,

  round: `instrument round
  attack 5
  decay 370
  sustain 52
  release 128
  oscillator string
    wave triangle
    volume 38
    pitch 0
      modulation pluck
    attack 4
    sustain 96
  oscillator wood
    wave triangle
    octave 1
    volume 13
    attack 6
    sustain 84
  envelope pluck
    attack 3
    decay 63
    sustain 0
    release 40
    depth 34
  lowpass tone
    frequency 490
    resonance 0.5`,

  reed: `instrument reed
  attack 24
  decay 170
  sustain 78
  release 220
  oscillator breath
    wave square
    volume 8
    pitch 0
      modulation flutter
    attack 29
    sustain 90
  oscillator core
    wave sine
    volume 14
    pitch 0
      modulation flutter
    attack 8
    sustain 94
  lfo flutter
    wave sine
    rate 5.2
    depth 7
  lowpass warmth
    frequency 2650
    resonance 0.4
  pan seat
    position 9`,

  glass: `instrument glass
  attack 4
  decay 1300
  sustain 14
  release 940
  oscillator bowl
    wave sine
    volume 22
    attack 4
    sustain 94
    release 1100
  oscillator rim
    wave sine
    octave 1
    pitch 735
    volume 9
    attack 7
    sustain 74
    release 800`,

  felt: `instrument felt
  attack 19
  decay 390
  sustain 48
  release 310
  oscillator soft
    wave triangle
    volume 23
    attack 5
    sustain 92
  oscillator dust
    wave sine
    octave 1
    detune -4
    volume 8
    attack 42
    sustain 85`,

  flute: `instrument flute
  attack 38
  decay 210
  sustain 82
  release 180
  oscillator air
    wave sine
    volume 27
    pitch 0
      modulation vibrato
    attack 22
    sustain 95
  oscillator lip
    wave triangle
    octave 1
    volume 5
    detune 4
    attack 48
    sustain 73
  lfo vibrato
    wave sine
    rate 4.8
    depth 9
  pan stage
    position 12`,

  harp: `instrument harp
  attack 4
  decay 420
  sustain 10
  release 390
  oscillator soundboard
    wave triangle
    volume 26
    attack 5
    sustain 92
  oscillator harmonic
    wave sine
    octave 1
    pitch 702
    volume 8
    attack 3
    sustain 8
  pan side
    position -32`,
};

// Component names are unique across the entire document, including between
// instruments. Rename a copied modulator and its references together.
export function newInstrument(template, store) {
  const used = new Set(store.nameRegistry.keys());
  const instruments = new Set(store.getTriggersByType('instrument').map(key => key.slice('instrument_'.length)));
  const unique = (name, names) => {
    let result = name, n = 2;
    while (names.has(result)) result = name + n++;
    names.add(result);
    return result;
  };
  const name = unique(template, instruments);
  const components = new Map();
  const definition = TRACK_INSTRUMENTS[template]
    .replace(/^instrument \w+/, 'instrument ' + name)
    .replace(/^  (\w+) ([a-z_]\w*)$/gm, (line, type, id) => {
      if (type === 'voice') return line; // a fixed model, never a component name
      components.set(id, unique(id, used));
      return '  ' + type + ' ' + components.get(id);
    })
    .replace(/modulation (\w+)/g, (_, id) => 'modulation ' + components.get(id));
  return { name, definition };
}
