import { CHORD_DEFINITIONS } from './chords.js';
import { SCALE_NAMES, keyRule } from './scales.js';
import { waveRule } from './wave-shape.js';
/**
 * ============================================================================
 * COMPONENT AND ATTRIBUTE SCHEMAS
 * ============================================================================
 *
 * This file defines the schema for all component types, triggers, and their
 * attributes. These schemas drive:
 * - Document parsing and validation
 * - UI generation
 * - Audio engine instantiation
 * - Modulation routing
 *
 * The schema system enables adding new component types and attributes without
 * modifying parser, UI, or audio engine code.
 */

/**
 * Attribute types define how values are stored, validated, and rendered
 */
const AttributeType = {
  // Numeric value with range
  NUMBER: 'number',
  // Integer value with range
  INTEGER: 'integer',
  // Percentage (0-100, stored as 0-1 internally)
  PERCENTAGE: 'percentage',
  // Time value in milliseconds
  TIME_MS: 'time_ms',
  // Time value in seconds
  TIME_SEC: 'time_sec',
  // Frequency in Hz
  FREQUENCY: 'frequency',
  // Enum (predefined set of values)
  ENUM: 'enum',
  // Reference to a variable
  VARIABLE_REF: 'variable_ref',
  // Reference to a component (for modulation)
  COMPONENT_REF: 'component_ref'
};

/**
 * Component roles define how components are used in the audio graph
 */
const ComponentRole = {
  // Generates audio signal (oscillator)
  SOURCE: 'source',
  // Modulates other parameters (lfo, envelope)
  MODULATOR: 'modulator',
  // Processes audio signal (filter, compressor)
  PROCESSOR: 'processor'
};

/**
 * Names and values the language checks. Each rule returns null when the
 * text is fine, otherwise a short reason for the editor diagnostic.
 */
// One rule for every name a document declares (components, variables,
// named plays): a word of letters, digits and _, not starting with a digit
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const identifierRule = (name) => (IDENTIFIER.test(name)
  ? null
  : 'a name is one word of letters, digits and _, not starting with a digit');

// The keys of the playing keyboard (chromatic from C3, see app.js keyToNote)
const PLAYING_KEYS = 'zxcvbnm,./asdfghjkl;qwertyuiop1234567890'.split('');
// Note sections are matched against played notes, named with sharps
const NOTE_NAME = /^(c|c#|d|d#|e|f|f#|g|g#|a|a#|b)(-1|[0-9])?$/;
const MIDI_KEY_NAME = /^(c|c#|d|d#|e|f|f#|g|g#|a|a#|b)(-1|[0-9])$/;
const integerIn = (min, max) => (text) => {
  const n = /^\d+$/.test(text) ? parseInt(text, 10) : NaN;
  return n >= min && n <= max ? null : `a number from ${min} to ${max}`;
};

const CUSTOM_CHORD = /^-?\d+(\s+-?\d+)*$/;
const chordRule = (value) => (value === 'none' || CUSTOM_CHORD.test(value) ||
  CHORD_DEFINITIONS.some(c => c.name === value)
  ? null
  : `a chord name (${CHORD_DEFINITIONS.slice(0, 4).map(c => c.name).join(', ')}...) or semitones like "0 4 7"`);
const registerRule = (value) => (value === 'none' || /^[a-g][#b]?-?\d$/i.test(value)
  ? null
  : 'a note such as c4, or none');

/**
 * Define all component type schemas
 */
const COMPONENT_SCHEMAS = {
  oscillator: {
    role: ComponentRole.SOURCE,
    description: 'Audio oscillator that generates waveforms',
    attributes: {
      wave: {
        type: AttributeType.ENUM,
        values: ['sine', 'square', 'sawtooth', 'triangle', 'pulse'],
        default: 'sine',
        description: 'Waveform: sine, square, sawtooth, triangle, pulse (as wide as duty), harmonics 1 0.5 0.33 (strengths, the fundamental first), or shape <formula of x> (one cycle, x from 0 to 2 pi: shape sin(x) + 0.3 * sin(3 * x))',
        ui: { control: 'select' },
        allowCustom: true, // harmonics and shape lines
        validate: waveRule
      },
      // A pulse's width; an lfo on it is pulse-width modulation. No
      // template line, and not shown until written.
      duty: {
        type: AttributeType.PERCENTAGE,
        min: 1,
        max: 99,
        step: 1,
        default: undefined,
        unset: 50,
        description: 'With wave pulse: how much of each cycle is high (50 is a square; 50 unless set)',
        ui: { control: 'slider', hideUnset: true },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'absolute'
      },
      // Written `plays` until Dec 22; the parser still reads that, with a warning
      part: {
        type: AttributeType.ENUM,
        values: ['both', 'chord', 'bass'],
        default: 'both',
        description: 'Which part this oscillator sounds in: the chord, the bass section, or both',
        ui: { control: 'select' }
      },
      play: {
        type: AttributeType.ENUM,
        values: ['main'], // plus the document's named play sections (panel)
        default: undefined, // no template line: new oscillators use the main play
        description: 'Named play section this oscillator follows (e.g. play sparkle); main is the unnamed one',
        ui: { control: 'select', options: 'plays' },
        allowCustom: true
      },
      octave: {
        hardMin: -6,
        hardMax: 6,
        type: AttributeType.INTEGER,
        min: -2,
        max: 2,
        step: 1,
        default: 0,
        description: 'Octave offset',
        ui: { control: 'slider' },
        modulationUnit: 'steps',
        modulationTiming: 'note'
      },
      detune: {
        hardMin: -1200,
        hardMax: 1200,
        type: AttributeType.INTEGER,
        min: -100,
        max: 100,
        step: 1,
        default: 0,
        unit: 'cents',
        description: 'Fine pitch adjustment',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'cents'
      },
      volume: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 50,
        description: 'Oscillator volume',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      pitch: {
        hardMin: -4800,
        hardMax: 4800,
        type: AttributeType.INTEGER,
        min: -1200,
        max: 1200,
        step: 1,
        default: 0,
        unit: 'cents',
        description: 'Pitch offset in cents (base detune before modulation)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'cents'
      },
      // Unison: copies of the oscillator, detuned apart and spread across
      // the stereo field. No template line, and not shown until written.
      unison: {
        hardMax: 16,
        type: AttributeType.INTEGER,
        min: 1,
        max: 8,
        step: 1,
        default: undefined,
        unset: 1,
        description: 'Copies of this oscillator sounding together, detuned apart by spread (1 unless set)',
        ui: { control: 'slider', hideUnset: true },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'steps',
        modulationTiming: 'note'
      },
      spread: {
        type: AttributeType.NUMBER,
        min: 0,
        max: 100,
        step: 1,
        default: undefined,
        unset: 20,
        unit: 'cents',
        description: 'With unison: cents from the lowest copy to the highest (20 unless set)',
        ui: { control: 'slider', hideUnset: true },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      width: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: undefined,
        unset: 100,
        description: 'With unison: how far the copies spread left and right; 0 keeps them centred (100 unless set)',
        ui: { control: 'slider', hideUnset: true },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      // Envelope lines are inherited: an oscillator without its own takes
      // master's (`inherits`), so no default and no template line here
      attack: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: undefined,
        inherits: 'master',
        description: "Attack time (master's unless set here)",
        ui: { control: 'slider', label: 'attack time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      decay: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: undefined,
        inherits: 'master',
        description: "Decay time (master's unless set here)",
        ui: { control: 'slider', label: 'decay time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      sustain: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: undefined,
        inherits: 'master',
        description: "Sustain level (master's unless set here)",
        ui: { control: 'slider', label: 'sustain level' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      release: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 5000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: undefined,
        inherits: 'master',
        description: "Release time (master's unless set here)",
        ui: { control: 'slider', label: 'release time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      filter: {
        type: AttributeType.COMPONENT_REF,
        acceptsComponents: ['lowpass', 'highpass', 'bandpass', 'notch'],
        default: undefined,
        description: 'A filter of its own: each note gets one, so an envelope on its frequency sweeps every key press'
      },
      // Effects of its own, after its filter, in the order they are heard.
      // Inherits nothing: an oscillator without the line has none.
      effect: {
        type: AttributeType.COMPONENT_REF,
        acceptsComponents: ['distortion', 'pan', 'lowpass', 'highpass', 'bandpass', 'notch', 'compressor', 'delay', 'reverb'],
        list: true,
        default: undefined,
        description: 'Effects on this oscillator alone, after its filter, in the order they are heard: several names on one line (effect grit wide), or one effect line each. Each note gets its own; a delay or reverb is shared by every note of the oscillator'
      }
    }
  },

  lfo: {
    role: ComponentRole.MODULATOR,
    description: 'Low frequency oscillator for modulation',
    attributes: {
      rate: {
        hardMax: 20000, // up to audio rate
        type: AttributeType.NUMBER,
        min: 0,
        max: 20,
        step: 0.1,
        default: 5,
        unit: 'Hz',
        description: 'LFO rate in Hz, or one cycle per length in bars or beats to follow master tempo (1 bar, 1/4 bar, 1/8t bar, 1 beat)',
        tempoSync: 'hz',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      depth: {
        hardMin: -100000,
        hardMax: 100000,
        type: AttributeType.NUMBER,
        min: 0,
        max: 100,
        step: 1,
        default: 10,
        unit: 'cents',
        description: 'Modulation depth, read in the unit of what it modulates (cents for pitch, % of the value for volume and filters; each attribute says)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      wave: {
        type: AttributeType.ENUM,
        values: ['sine', 'triangle', 'square', 'sawtooth'],
        default: 'sine',
        description: 'LFO waveform',
        ui: { control: 'select' }
      }
    }
  },

  noise: {
    role: ComponentRole.MODULATOR,
    description: 'Random noise modulation for organic drift',
    attributes: {
      rate: {
        hardMax: 1000,
        type: AttributeType.NUMBER,
        min: 0.01,
        max: 10,
        step: 0.01,
        default: 0.5,
        unit: 'Hz',
        description: 'Rate of random value changes (lower = slower drift)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      depth: {
        hardMin: -100000,
        hardMax: 100000,
        type: AttributeType.NUMBER,
        min: 0,
        max: 100,
        step: 1,
        default: 2,
        unit: 'cents',
        description: 'Maximum deviation, read in the unit of what it modulates (cents for pitch, % of the value for volume and filters; each attribute says)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  delay: {
    role: ComponentRole.PROCESSOR,
    description: 'Echo/delay effect',
    // Inside a note or key section it sits after the note's envelope and
    // the note lasts until its echoes have died away
    ringsOut: true,
    attributes: {
      time: {
        hardMax: 10000,
        type: AttributeType.TIME_MS,
        min: 1,
        max: 2000,
        step: 1,
        default: 300,
        description: 'Delay time in ms, or in bars or beats to follow master tempo (1/8 bar, 1/4d bar dotted, 1/8t bar triplet, 1 beat); up to 2000 ms',
        tempoSync: 'ms',
        ui: { control: 'slider', label: 'delay time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      feedback: {
        hardMax: 100, // past 95 only with master's limiter on (the parser checks)
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 95,
        step: 1,
        default: 35,
        description: 'Echo feedback amount',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      mix: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 40,
        description: 'Wet/dry balance',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  reverb: {
    role: ComponentRole.PROCESSOR,
    description: 'Reverberation (generated impulse response)',
    ringsOut: true,
    attributes: {
      decay: {
        hardMax: 20000,
        type: AttributeType.TIME_MS,
        min: 100,
        max: 8000,
        step: 50,
        default: 1500,
        description: 'Reverb tail length',
        ui: { control: 'slider', label: 'decay time' },
        canReference: [AttributeType.VARIABLE_REF],
        noModulation: 'a new decay builds a new reverb, so it can\'t move while sounding; modulate mix instead'
      },
      mix: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 30,
        description: 'Wet/dry balance',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  distortion: {
    role: ComponentRole.PROCESSOR,
    description: 'Waveshaping distortion',
    attributes: {
      amount: {
        type: AttributeType.INTEGER,
        min: 0,
        max: 100,
        step: 1,
        default: 25,
        description: 'Drive amount',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        // The curve is built for the written amount; modulation drives the
        // signal into it harder or softer
        modulationUnit: 'percentage',
        modulationNote: 'drives the signal harder into the curve'
      },
      mix: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 100,
        description: 'Wet/dry balance',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  pan: {
    role: ComponentRole.PROCESSOR,
    description: 'Stereo position',
    attributes: {
      position: {
        type: AttributeType.INTEGER,
        min: -100,
        max: 100,
        step: 1,
        default: 0,
        description: 'Stereo position (-100 left, 100 right)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  envelope: {
    role: ComponentRole.MODULATOR,
    description: 'Envelope (attack, decay, sustain, release) to modulate with',
    attributes: {
      attack: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: 100,
        description: 'Attack time',
        ui: { control: 'slider', label: 'attack time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      decay: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: 100,
        description: 'Decay time',
        ui: { control: 'slider', label: 'decay time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      sustain: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 100,
        description: 'Sustain level',
        ui: { control: 'slider', label: 'sustain level' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      release: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 5000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 50,
        default: 500,
        description: 'Release time',
        ui: { control: 'slider', label: 'release time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      depth: {
        hardMin: -100000, // negative: a pitch drop (a kick) or a closing filter
        hardMax: 100000,
        type: AttributeType.NUMBER,
        min: 0,
        max: 400,
        step: 1,
        default: 100,
        description: 'Modulation depth at the envelope\'s peak, read in the unit of what it modulates (each attribute says); negative moves the other way, such as a pitch drop',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      }
    }
  },

  lowpass: {
    role: ComponentRole.PROCESSOR,
    description: 'Low-pass filter',
    attributes: {
      frequency: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: 20000,
        unit: 'Hz',
        description: 'Filter cutoff frequency',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'frequency'
      },
      resonance: {
        type: AttributeType.NUMBER,
        min: 0.0001,
        max: 20,
        step: 0.1,
        default: 1,
        description: 'Filter resonance (Q factor)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      }
    }
  },

  highpass: {
    role: ComponentRole.PROCESSOR,
    description: 'High-pass filter',
    attributes: {
      frequency: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: 20,
        unit: 'Hz',
        description: 'Filter cutoff frequency',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'frequency'
      },
      resonance: {
        type: AttributeType.NUMBER,
        min: 0.0001,
        max: 20,
        step: 0.1,
        default: 1,
        description: 'Filter resonance (Q factor)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      }
    }
  },

  bandpass: {
    role: ComponentRole.PROCESSOR,
    description: 'Band-pass filter',
    attributes: {
      frequency: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: 2000,
        unit: 'Hz',
        description: 'Centre of the band',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'frequency'
      },
      width: {
        type: AttributeType.NUMBER,
        min: 0.1,
        max: 8,
        step: 0.1,
        default: undefined,
        unit: 'octaves',
        description: 'How wide the band is, in octaves around its frequency',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      low: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: undefined,
        unit: 'Hz',
        pairedWith: 'high',
        modulationUnit: 'frequency',
        description: 'Where the band starts (with high, in place of frequency and width)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      high: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: undefined,
        unit: 'Hz',
        pairedWith: 'low',
        modulationUnit: 'frequency',
        description: 'Where the band ends (with low, in place of frequency and width)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      resonance: {
        type: AttributeType.NUMBER,
        min: 0.0001,
        max: 20,
        step: 0.1,
        default: 1,
        description: 'How sharp the band is, as Q (width says it in octaves)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      }
    }
  },

  notch: {
    role: ComponentRole.PROCESSOR,
    description: 'Notch filter (band-stop)',
    attributes: {
      frequency: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: 2000,
        unit: 'Hz',
        description: 'Centre of the notch',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'frequency'
      },
      width: {
        type: AttributeType.NUMBER,
        min: 0.1,
        max: 8,
        step: 0.1,
        default: undefined,
        unit: 'octaves',
        description: 'How wide the notch is, in octaves around its frequency',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      low: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: undefined,
        unit: 'Hz',
        pairedWith: 'high',
        modulationUnit: 'frequency',
        description: 'Where the notch starts (with high, in place of frequency and width)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      high: {
        type: AttributeType.FREQUENCY,
        min: 20,
        max: 20000,
        step: 1,
        default: undefined,
        unit: 'Hz',
        pairedWith: 'low',
        modulationUnit: 'frequency',
        description: 'Where the notch ends (with low, in place of frequency and width)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      resonance: {
        type: AttributeType.NUMBER,
        min: 0.0001,
        max: 20,
        step: 0.1,
        default: 1,
        description: 'How sharp the notch is, as Q (width says it in octaves)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      }
    }
  },

  compressor: {
    role: ComponentRole.PROCESSOR,
    description: 'Dynamic range compressor',
    attributes: {
      threshold: {
        type: AttributeType.NUMBER,
        min: -100,
        max: 0,
        step: 1,
        default: -20,
        unit: 'dB',
        description: 'Compression threshold',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      ratio: {
        type: AttributeType.NUMBER,
        min: 1,
        max: 20,
        step: 0.1,
        default: 12,
        description: 'Compression ratio',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      knee: {
        type: AttributeType.NUMBER,
        min: 0,
        max: 40,
        step: 1,
        default: 30,
        unit: 'dB',
        description: 'Knee width',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF]
      },
      // Milliseconds, like every other time (seconds until Dec 22: the
      // parser warns on a value that still looks like seconds)
      attack: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 1000,
        step: 1,
        default: 3,
        description: 'Attack time in ms',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      release: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 3000,
        step: 10,
        default: 250,
        description: 'Release time in ms',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      }
    }
  }
};

// A recording played as an instrument (src/engine/samples.js): an
// oscillator whose sound is a file dropped on the page, not a wave. Other
// keys play it faster or slower, so its pitch and length move together, as
// tape does. Stored with the oscillators, so it sounds wherever they do.
const SAMPLE_NOTE = /^[a-g][#b]?-?\d$/i;
const { wave: _wave, ...OSCILLATOR_LINES } = COMPONENT_SCHEMAS.oscillator.attributes;
COMPONENT_SCHEMAS.sample = {
  role: ComponentRole.SOURCE,
  description: 'A sound file played as an instrument: drop a file on the page to add one',
  attributes: {
    file: {
      type: AttributeType.ENUM,
      values: [], // the sounds this browser keeps (panel)
      default: undefined,
      description: 'The sound: its file name and fingerprint, written when you drop the file on the page. The sound is kept in this browser; a shared link carries the name only',
      ui: { control: 'select', options: 'samples' },
      allowCustom: true,
      example: 'bell.wav #3f9a2c1e',
      validate: (value) => (value.trim() ? null : 'a sound file name'),
    },
    root: {
      type: AttributeType.ENUM,
      values: ['c3', 'c4', 'c5'],
      default: 'c4',
      description: 'The note that plays the sound as recorded; higher notes play it faster and shorter, lower ones slower and longer',
      ui: { control: 'select' },
      allowCustom: true,
      validate: (value) => (SAMPLE_NOTE.test(value) ? null : 'a note such as c4 or f#3'),
    },
    start: {
      type: AttributeType.TIME_MS,
      min: 0,
      max: 2000,
      openAbove: true,
      step: 10,
      default: undefined,
      unset: 0,
      description: 'Where in the file the sound starts (0 unless set)',
      ui: { control: 'slider', hideUnset: true },
      canReference: [AttributeType.VARIABLE_REF],
      noModulation: 'it is read as the sound is loaded',
    },
    end: {
      type: AttributeType.TIME_MS,
      min: 0,
      max: 10000,
      openAbove: true,
      step: 10,
      default: undefined,
      unset: 0,
      description: 'Where in the file the sound stops (the end of the file unless set, or 0)',
      ui: { control: 'slider', hideUnset: true },
      canReference: [AttributeType.VARIABLE_REF],
      noModulation: 'it is read as the sound is loaded',
    },
    // (not `loop`: a line starting `loop` begins a loop)
    repeat: {
      type: AttributeType.ENUM,
      values: ['off', 'on'],
      default: 'off',
      description: 'on: from the end back to the start for as long as the note is held',
      ui: { control: 'select' },
    },
    ...OSCILLATOR_LINES,
  },
};

/**
 * Define trigger schemas
 * Triggers create scopes and can contain components, attributes, and variable overrides
 */
// The six colours of the palette (style.css --spray-*), in order
const SECTION_COLORS = ['yellow', 'blue', 'green', 'red', 'pink', 'orange'];
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const sliceColorsRule = (value) => (value.split(/\s+/).every(w => SECTION_COLORS.includes(w) || HEX_COLOR.test(w))
  ? null
  : `plain, colors, or colours in order, like "pink blue yellow" (${SECTION_COLORS.join(', ')} or #hex)`);

const FIRST_ATTRIBUTE = {
  type: AttributeType.ENUM,
  values: ['on', 'off'],
  default: undefined,
  flag: true, // written on its own: `first`
  description: 'Written on its own, first: this section wins over the others that reach the same note. Without it a held key or pad wins, then the exact note (note c4), then the note in any octave (note c), then the document',
  ui: { control: 'select' },
};

const TRIGGER_SCHEMAS = {
  master: {
    description: 'The whole instrument: level, the envelope oscillators inherit, chord, tempo, filter and effects',
    allowsName: false,
    canHaveAttributes: true,
    canContainComponents: true,
    canOverrideVariables: true,
    attributes: {
      volume: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 80,
        description: 'Master volume',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      attack: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: 100,
        description: 'Master attack time',
        ui: { control: 'slider', label: 'attack time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      decay: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: 100,
        description: 'Master decay time',
        ui: { control: 'slider', label: 'decay time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      sustain: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        default: 100,
        description: 'Master sustain level',
        ui: { control: 'slider', label: 'sustain level' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      release: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 5000,
        openAbove: true, // the slider's end; any longer time can be written
        step: 10,
        default: 500,
        description: 'Master release time',
        ui: { control: 'slider', label: 'release time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      filter: {
        type: AttributeType.COMPONENT_REF,
        acceptsComponents: ['lowpass', 'highpass', 'bandpass', 'notch'],
        list: true,
        description: 'Master filters, in the order they are heard: several names on one line (filter warm thin), or one filter line each'
      },
      compressor: {
        type: AttributeType.COMPONENT_REF,
        acceptsComponents: ['compressor'],
        description: 'Master compressor'
      },
      effect: {
        type: AttributeType.COMPONENT_REF,
        acceptsComponents: ['delay', 'reverb', 'distortion', 'pan'],
        list: true,
        description: 'Master effects, in the order they are heard: several names on one line (effect echo room), or one effect line each'
      },
      chord: {
        type: AttributeType.ENUM,
        values: ['none'], // Will be populated from chords.js via initializeChordValues()
        default: 'none',
        description: 'Global chord',
        ui: { control: 'select' },
        allowCustom: true, // Allows custom numeric chord definitions
        validate: chordRule
      },
      key: {
        type: AttributeType.ENUM,
        values: ['none', ...SCALE_NAMES.map(scale => `c ${scale}`)],
        default: undefined, // unset: no key, the number keys play as they always have
        description: 'A key, a note and a scale (key d minor): the number keys 1-7 play the chord on each step of the scale, 8 plays V7',
        ui: { control: 'select' },
        allowCustom: true,
        validate: keyRule
      },
      snap: {
        type: AttributeType.ENUM,
        values: ['off', 'on'],
        default: undefined, // unset: off
        description: 'With a key set, snap on moves notes outside the key to the nearest note in it',
        ui: { control: 'select' }
      },
      voicing: {
        type: AttributeType.ENUM,
        values: ['close', 'open', 'drop2', 'spread'],
        default: 'close',
        description: 'How chord tones are spaced',
        ui: { control: 'select' }
      },
      leading: {
        type: AttributeType.ENUM,
        values: ['off', 'on'],
        default: 'off',
        description: 'Voice leading: each chord picks the inversion that moves least from the last one',
        ui: { control: 'select' }
      },
      register: {
        type: AttributeType.ENUM,
        values: ['none', 'c3', 'c4', 'c5'],
        default: 'none',
        description: 'Note the chord is centred on (e.g. c4), whatever key you play',
        ui: { control: 'select' },
        allowCustom: true,
        validate: registerRule
      },
      bend: {
        type: AttributeType.INTEGER,
        min: 0,
        max: 48, // the slider's end; any larger number can be written
        openAbove: true,
        step: 1,
        default: 2,
        unit: 'semitones',
        description: 'Pitch bend range of a MIDI controller (strip or wheel), in semitones each way; 48 suits MPE, and any number can be written',
        ui: { control: 'slider' },
        noModulation: 'it is the range of the controller\'s wheel; to wire the wheel to something, write "modulation bend" there'
      },
      limiter: {
        type: AttributeType.ENUM,
        values: ['off', 'on'],
        default: 'off',
        description: 'on reduces loud peaks after master volume modulation. Fast peaks can still pass the browser compressor.',
        ui: { control: 'select' }
      },
      balance: {
        type: AttributeType.ENUM,
        values: ['on', 'off'],
        default: 'on',
        description: 'on: bigger chords are turned down (by the square root of their size); off: every note at full level',
        ui: { control: 'select' }
      },
      voices: {
        type: AttributeType.ENUM,
        values: ['poly', 'mono'],
        default: 'poly',
        description: 'poly: every key you hold sounds; mono: one note at a time, the newest key, and played legato the note moves without starting again',
        ui: { control: 'select' }
      },
      glide: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 2000,
        step: 10,
        default: 0,
        description: 'Time a new note takes to slide from the pitch of the last one; 0 jumps straight there',
        ui: { control: 'slider', label: 'glide time' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      velocity: {
        type: AttributeType.ENUM,
        values: ['linear', 'soft', 'hard', 'full'],
        default: 'linear',
        description: 'Velocity curve: linear as played; soft makes light playing louder; hard needs a firmer touch; full plays every note at full velocity',
        ui: { control: 'select' }
      },
      tempo: {
        type: AttributeType.NUMBER,
        min: 40,
        max: 240,
        hardMin: 20,
        hardMax: 400,
        step: 1,
        default: 100,
        unit: 'bpm',
        description: 'Tempo for arpeggios, bass rhythm, and delay times and lfo rates written in bars or beats',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      }
    }
  },

  play: {
    description: 'How a held chord is played: all at once, strummed, or arpeggiated',
    validateName: identifierRule,
    canHaveAttributes: true,
    canContainComponents: false,
    canOverrideVariables: false,
    attributes: {
      mode: {
        type: AttributeType.ENUM,
        values: ['chord', 'strum', 'arp'],
        default: 'chord',
        description: 'chord: all tones at once; strum: one after another; arp: repeating pattern',
        ui: { control: 'select' }
      },
      strum: {
        type: AttributeType.TIME_MS,
        min: 0,
        max: 200,
        step: 1,
        default: 30,
        description: 'Time between strummed tones',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      direction: {
        type: AttributeType.ENUM,
        values: ['up', 'down', 'updown', 'random'],
        default: 'up',
        description: 'Order of strummed or arpeggiated tones',
        ui: { control: 'select' }
      },
      rate: {
        type: AttributeType.NUMBER,
        min: 0.03125,
        max: 1,
        step: 0.03125,
        default: 0.125,
        description: 'Arpeggio step as a fraction of a bar (1/16, 1/8, 1/4...)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      octaves: {
        hardMax: 6,
        type: AttributeType.INTEGER,
        min: 1,
        max: 3,
        step: 1,
        default: 1,
        description: 'Octaves the arpeggio climbs through',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'steps',
        modulationTiming: 'note'
      },
      gate: {
        type: AttributeType.PERCENTAGE,
        min: 5,
        max: 100,
        step: 1,
        default: 80,
        description: 'Arpeggio note length, as a share of the step',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationTiming: 'note'
      },
      sync: {
        type: AttributeType.ENUM,
        values: ['on', 'off'],
        default: undefined, // unset: on
        unset: 'on',
        description: 'on: arpeggio steps fall on the beat of master tempo, shared with the bass and loops, starting on the next step; off: it starts when the key goes down',
        ui: { control: 'select' }
      }
    }
  },

  bass: {
    description: 'Automatic bass line that follows the chord root',
    allowsName: false,
    // Shown with an unknown attribute: the bass's sound is set elsewhere
    attributeHint: 'the bass part is played by oscillators with "part bass"; set its sound there',
    canHaveAttributes: true,
    canContainComponents: false,
    canOverrideVariables: false,
    attributes: {
      mode: {
        type: AttributeType.ENUM,
        values: ['off', 'root', 'fifth', 'walk'],
        default: 'off',
        description: 'root: the chord root; fifth: alternates root and fifth (held: both together); walk: a walking line through the chord, each fourth step a semitone into the root',
        ui: { control: 'select' }
      },
      octave: {
        hardMin: -5,
        hardMax: 2,
        type: AttributeType.INTEGER,
        min: -3,
        max: 0,
        step: 1,
        default: -1,
        description: 'Octaves below the played root',
        ui: { control: 'slider' },
        modulationUnit: 'steps',
        modulationTiming: 'note'
      },
      rhythm: {
        type: AttributeType.NUMBER,
        min: 0,
        max: 1,
        step: 0.03125,
        default: 0,
        description: '0 holds the bass note (a walk then steps in quarters); otherwise a fraction of a bar (1/4, 1/8...)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage',
        modulationTiming: 'note'
      },
      sync: {
        type: AttributeType.ENUM,
        values: ['on', 'off'],
        default: undefined, // unset: on
        unset: 'on',
        description: 'on: bass steps fall on the beat of master tempo, shared with arpeggios and loops; off: the line starts when the key goes down',
        ui: { control: 'select' }
      }
    }
  },

  display: {
    description: 'The live display under the right pane: the colours of Terrain',
    allowsName: false,
    canHaveAttributes: true,
    canContainComponents: false,
    canOverrideVariables: false,
    attributes: {
      front: {
        type: AttributeType.ENUM,
        values: SECTION_COLORS,
        default: undefined, // unset: the theme's accent
        description: 'Colour filling the front slice of Terrain (a palette name or any CSS colour); unset, the theme accent',
        ui: { control: 'select' },
        allowCustom: true,
      },
      slices: {
        type: AttributeType.ENUM,
        values: ['plain', 'colors'],
        default: 'plain',
        description: 'plain: every slice in ink; colors: each slice takes the next palette colour and keeps it as it moves back; or name the colours in order',
        ui: { control: 'select' },
        allowCustom: true,
        validate: sliceColorsRule,
      },
    }
  },

  note: {
    description: 'One note, such as c4; without an octave (note c) it sets the chord of every C',
    requiresName: true,
    validateName: (name) => (NOTE_NAME.test(name) ? null : 'a note name in lower case with sharps, like c, f# or c4'),
    canHaveAttributes: true,
    canContainComponents: true,
    canOverrideVariables: true,
    attributes: {
      // `first` on its own line: this section wins over the others that
      // reach the same note (engine.js reachOrder)
      first: FIRST_ATTRIBUTE,
      chord: {
        type: AttributeType.ENUM,
        values: ['none'], // Populated from chords.js via initializeChordValues()
        default: 'none',
        description: 'Chord played for this note (overrides the master chord)',
        ui: { control: 'select' },
        allowCustom: true,
        validate: chordRule
      },
      key: {
        type: AttributeType.ENUM,
        values: ['none', ...SCALE_NAMES.map(scale => `c ${scale}`)],
        default: undefined, // unset: no key, the number keys play as they always have
        description: 'Key while this note is held, a note and a scale (key g major)',
        ui: { control: 'select' },
        allowCustom: true,
        validate: keyRule
      }
    }
  },

  cc: {
    description: 'MIDI CC mapping — the named controller drives a variable',
    requiresName: true,
    validateName: integerIn(0, 127),
    canHaveAttributes: true,
    canContainComponents: false,
    canOverrideVariables: false,
    attributes: {
      controls: {
        type: AttributeType.VARIABLE_REF,
        description: "Variable this CC controls (uses the variable's [min, max] range)",
        canReference: [AttributeType.VARIABLE_REF]
      }
      // chord and mode: a controller button as a chord key (below)
    }
  },

  key: {
    description: 'A computer key: held, it changes the notes you play (a chord, a play mode, pitch or volume)',
    requiresName: true,
    // A computer key, or a MIDI keyboard's key by its note (key c1), so a
    // low octave of the controller can hold the chords
    validateName: (name) => (PLAYING_KEYS.includes(name) || MIDI_KEY_NAME.test(name)
      ? null
      : 'a key of the playing keyboard: z-/, a-;, q-p or 1-0 (lower case), or a MIDI key by its note, like c1'),
    canHaveAttributes: true,
    canContainComponents: true,
    canOverrideVariables: true,
    attributes: {
      // `first` on its own line: this section wins over the others that
      // reach the same note (engine.js reachOrder)
      first: FIRST_ATTRIBUTE,
      chord: {
        type: AttributeType.ENUM,
        values: ['none'], // Populated from chords.js via initializeChordValues()
        default: undefined, // no template line: a new key isn't a chord key
        description: 'Chord played while this key is held (a chord key plays no note itself)',
        ui: { control: 'select' },
        allowCustom: true,
        validate: chordRule
      },
      key: {
        type: AttributeType.ENUM,
        values: ['none', ...SCALE_NAMES.map(scale => `c ${scale}`)],
        default: undefined, // unset: no key, the number keys play as they always have
        description: 'Key while this is held, a note and a scale (key g major): the number keys play its chords',
        ui: { control: 'select' },
        allowCustom: true,
        validate: keyRule
      },
      mode: {
        type: AttributeType.ENUM,
        values: ['chord', 'strum', 'arp'],
        default: undefined,
        description: 'Play mode while this key is held (overrides the play section)',
        ui: { control: 'select' }
      },
      pitch: {
        type: AttributeType.INTEGER,
        min: -1200,
        max: 1200,
        hardMin: -4800,
        hardMax: 4800,
        step: 1,
        default: 0,
        unit: 'cents',
        description: 'Pitch offset applied when key is held',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'cents'
      },
      volume: {
        type: AttributeType.PERCENTAGE,
        min: 0,
        max: 100,
        step: 1,
        // No template line: a new key plays its notes at their own level
        // (elements inherit unless set expressly); unset, it is 100
        default: undefined,
        unset: 100,
        unit: '%',
        description: 'Volume of the notes played while this key is held (100 unless set)',
        ui: { control: 'slider' },
        canReference: [AttributeType.VARIABLE_REF],
        modulationUnit: 'percentage'
      },
      // A tap that changes the document (Nick, Dec 22): the variable's
      // line is rewritten, so the text always shows what's playing
      cycles: {
        type: AttributeType.VARIABLE_REF,
        description: 'Each tap moves the variable to its next choice, wrapping round (variable pattern = up [up, updown, down])',
        canReference: [AttributeType.VARIABLE_REF],
        needsChoices: true,
      },
      sets: {
        type: AttributeType.VARIABLE_REF,
        description: 'A tap sets the variable to this value, and it stays (sets pattern updown)',
        canReference: [AttributeType.VARIABLE_REF],
        withValue: true,
      }
    }
  }
};

// A controller pad (numbered from 1: MIDI channel 10, notes 36-51, unless its
// drawing in src/controllers/ says otherwise) acts like a held key:
// hold it to pick a chord, play mode or pitch shift for the notes you play
// A named instrument owns its oscillators and can override single stages
// of the master envelope. Output level and tempo stay on master. A loop
// track chooses one with "instrument <name>".
TRIGGER_SCHEMAS.instrument = {
  description: 'Define a sound for one or more tracks',
  requiresName: true,
  canHaveAttributes: true,
  canContainComponents: true,
  canOverrideVariables: true,
  attributes: Object.fromEntries(['attack', 'decay', 'sustain', 'release'].map(name => {
    const attr = TRIGGER_SCHEMAS.master.attributes[name];
    return [name, { ...attr, description: attr.description.replace('Master', 'Instrument') }];
  })),
};

TRIGGER_SCHEMAS.pad = {
  ...TRIGGER_SCHEMAS.key,
  description: 'A MIDI controller pad, numbered from 1: held, it works like a key section',
  validateName: integerIn(1, 64),
  attributes: Object.fromEntries(Object.entries(TRIGGER_SCHEMAS.key.attributes)
    .map(([name, attr]) => [name, { ...attr }])),
};
TRIGGER_SCHEMAS.pad.attributes.chord.description = 'Chord played while this pad is held';

// A controller button that sends a CC (127 pressed, 0 let go) can be a
// chord key too: `cc 20` with `chord minor`
for (const name of ['chord', 'mode', 'cycles', 'sets']) {
  TRIGGER_SCHEMAS.cc.attributes[name] = { ...TRIGGER_SCHEMAS.key.attributes[name] };
}
TRIGGER_SCHEMAS.cc.attributes.chord.description = 'Chord played while this button is held (it sends the CC at 64 or more)';
TRIGGER_SCHEMAS.cc.attributes.mode.description = 'Play mode while this button is held';
TRIGGER_SCHEMAS.cc.description = 'MIDI CC: a knob drives a variable (controls), or a button holds a chord (chord, mode)';

// Every section can set its colour (src/ui/section-colors.js): it marks the
// section's heading, panel card and keys. Unset, one is picked for it.
for (const schema of [...Object.values(COMPONENT_SCHEMAS), ...Object.values(TRIGGER_SCHEMAS)]) {
  schema.attributes = schema.attributes || {};
  schema.attributes.color = {
    type: AttributeType.ENUM,
    values: SECTION_COLORS,
    default: undefined, // no template line; New commands add the next free colour
    description: 'Colour of this section in the editor, panel and keyboard (a palette name or any CSS colour)',
    ui: { control: 'swatches' },
    allowCustom: true,
  };
}

/**
 * ============================================================================
 * MODULATION: one rule for every number
 * ============================================================================
 *
 * Every attribute that is a number takes a `modulation` line, unless its
 * schema says why it can't (`noModulation`). What can modulate: an lfo,
 * envelope or noise by name, or one of the built-in sources below.
 *
 * How a modulation's depth reads (`modulationUnit`):
 *  - 'absolute'   depth in the attribute's own units (cents, points of a %)
 *  - 'cents'      the same, for pitch
 *  - 'percentage' depth is a % of the attribute's value
 *  - 'frequency'  the same, for a filter cutoff
 *  - 'steps'      depth 100 is one whole step (an octave)
 * When it is read (`modulationTiming`):
 *  - 'live'  an AudioParam: it moves while the note sounds
 *  - 'note'  read as each note (or arpeggio / bass step) starts
 *
 * Built-in sources have no depth of their own; they count as depth 100:
 *  - velocity  how hard the key was struck, 0 to 1
 *  - key       the note's position: octaves from middle C (c4 0, c5 1, c3 -1)
 *  - bend      the controller's pitch wheel or strip, -1 to 1
 *  - pressure  aftertouch, 0 to 1: channel pressure plus the key's own
 */
const MODULATOR_TYPES = ['lfo', 'envelope', 'noise'];
const BUILT_IN_SOURCES = {
  velocity: 'how hard the key was struck, 0 to 1',
  key: 'which note it is: octaves from middle C (c4 is 0, c5 is 1)',
  bend: 'the pitch wheel or strip of a controller, -1 to 1',
  pressure: 'aftertouch: how hard a held key is pressed down, 0 to 1 (the channel\'s, plus the key\'s own)',
};
const MODULATION_SOURCES = [...MODULATOR_TYPES, ...Object.keys(BUILT_IN_SOURCES)];
const NUMERIC_TYPES = new Set([
  AttributeType.NUMBER, AttributeType.INTEGER, AttributeType.PERCENTAGE,
  AttributeType.TIME_MS, AttributeType.TIME_SEC, AttributeType.FREQUENCY,
]);

for (const schema of [...Object.values(COMPONENT_SCHEMAS), ...Object.values(TRIGGER_SCHEMAS)]) {
  for (const attr of Object.values(schema.attributes || {})) {
    if (!NUMERIC_TYPES.has(attr.type) || attr.noModulation) continue;
    attr.acceptsModulation = MODULATION_SOURCES;
    attr.modulationUnit = attr.modulationUnit || 'absolute';
    attr.modulationTiming = attr.modulationTiming || 'live';
  }
}

/**
 * A variable takes a modulation line too: it acts as if it were written
 * under every attribute that uses the variable (each in its own unit)
 */
const VARIABLE_MODULATION = {
  acceptsModulation: MODULATION_SOURCES,
  modulationUnit: 'each use',
  modulationTiming: 'each use',
};

/** One line on how an attribute takes modulation, for help and the reference */
function modulationHelp(attr) {
  if (!attr) return '';
  if (attr.noModulation) return `can't be modulated: ${attr.noModulation}`;
  if (!attr.acceptsModulation) return '';
  const unitWord = attr.unit && attr.unit !== '%' ? attr.unit : (attr.type === AttributeType.TIME_MS ? 'ms' : 'points');
  const depth = {
    absolute: `depth in ${unitWord}`,
    cents: 'depth in cents',
    percentage: 'depth is a % of the value',
    frequency: 'depth is a % of the frequency',
    steps: 'depth 100 is one whole step',
  }[attr.modulationUnit] || '';
  const timing = attr.modulationTiming === 'note' ? 'read as each note starts' : 'moves while the note sounds';
  return [attr.modulationNote, depth, timing].filter(Boolean).join('; ');
}

/**
 * The range a number may be written in. min and max are where the panel's
 * slider runs; hardMin and hardMax (when set) let the text go much further,
 * and openAbove leaves the top open.
 */
function textRange(attr) {
  const min = typeof attr?.hardMin === 'number' ? attr.hardMin
    : typeof attr?.min === 'number' ? attr.min : -Infinity;
  const max = attr?.openAbove ? Infinity
    : typeof attr?.hardMax === 'number' ? attr.hardMax
      : typeof attr?.max === 'number' ? attr.max : Infinity;
  return { min, max };
}

/**
 * Helper functions for schema access
 */
const SchemaUtils = {
  /**
   * Get component schema by type name
   */
  getComponentSchema(typeName) {
    return Object.hasOwn(COMPONENT_SCHEMAS, typeName) ? COMPONENT_SCHEMAS[typeName] : null;
  },

  /**
   * Get trigger schema by type name
   */
  getTriggerSchema(typeName) {
    return Object.hasOwn(TRIGGER_SCHEMAS, typeName) ? TRIGGER_SCHEMAS[typeName] : null;
  },

  /**
   * Get attribute schema for a component type
   */
  getAttributeSchema(componentType, attributeName) {
    const schema = this.getComponentSchema(componentType);
    return schema && Object.hasOwn(schema.attributes, attributeName) ? schema.attributes[attributeName] : null;
  },

  /**
   * Get attribute schema for a trigger type
   */
  getTriggerAttributeSchema(triggerType, attributeName) {
    const schema = this.getTriggerSchema(triggerType);
    return schema?.attributes && Object.hasOwn(schema.attributes, attributeName) ? schema.attributes[attributeName] : null;
  },

  /**
   * Check if a component type exists
   */
  isValidComponentType(typeName) {
    return COMPONENT_SCHEMAS.hasOwnProperty(typeName);
  },

  /**
   * Check if a trigger type exists
   */
  isValidTriggerType(typeName) {
    return TRIGGER_SCHEMAS.hasOwnProperty(typeName);
  },

  /**
   * Get all component type names
   */
  getAllComponentTypes() {
    return Object.keys(COMPONENT_SCHEMAS);
  },

  /**
   * Get all trigger type names
   */
  getAllTriggerTypes() {
    return Object.keys(TRIGGER_SCHEMAS);
  },

  /**
   * Check if an attribute can accept a component reference
   */
  canAttributeAcceptComponent(componentType, attributeName, modulatorType) {
    const attrSchema = this.getAttributeSchema(componentType, attributeName);
    if (!attrSchema) return false;

    if (attrSchema.type === AttributeType.COMPONENT_REF) {
      return attrSchema.acceptsComponents?.includes(modulatorType) || false;
    }

    if (attrSchema.acceptsModulation) {
      return attrSchema.acceptsModulation.includes(modulatorType);
    }

    return false;
  },

  /**
   * Check if an attribute can reference a variable
   */
  canAttributeReferenceVariable(componentType, attributeName) {
    const attrSchema = this.getAttributeSchema(componentType, attributeName);
    if (!attrSchema) return false;
    return attrSchema.canReference?.includes(AttributeType.VARIABLE_REF) || false;
  }
};

/**
 * Initialize chord values from chords.js
 * Call this after chords.js is loaded
 */
function initializeChordValues() {
  if (typeof CHORD_DEFINITIONS === 'undefined') {
    console.error('Cannot initialize chord values: CHORD_DEFINITIONS not loaded');
    return;
  }

  const chordNames = ['none', ...CHORD_DEFINITIONS.map(c => c.name)];
  TRIGGER_SCHEMAS.master.attributes.chord.values = chordNames;
  TRIGGER_SCHEMAS.note.attributes.chord.values = chordNames;
  TRIGGER_SCHEMAS.key.attributes.chord.values = chordNames;
  TRIGGER_SCHEMAS.pad.attributes.chord.values = chordNames;
  TRIGGER_SCHEMAS.cc.attributes.chord.values = chordNames;

}

export {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, initializeChordValues,
  SECTION_COLORS, IDENTIFIER, identifierRule,
  MODULATOR_TYPES, BUILT_IN_SOURCES, MODULATION_SOURCES, VARIABLE_MODULATION, modulationHelp, textRange,
};
