/**
 * Player features (CL-29 items 3-7) and loose ends (CL-44): glide and mono,
 * unison, tempo-synced delay and lfo, the velocity curve and aftertouch,
 * oscillator decay, `note c` components, clamped variables, and master
 * envelopes that follow the playing. Run on both engines where the
 * processors matter.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine, midiToFrequency } from '../src/engine/engine.js';
import { sourceValue } from '../src/engine/modulation.js';
import { resolveNumeric } from '../src/engine/resolve.js';
import { parseSynced } from '../src/dsl/tempo-sync.js';
import { shownAttributes } from '../src/ui/panel-layout.js';
import { _markLoaded, _setChosen } from '../src/engine/dsp/next.js';
import { fakeContext, manualTransport, installFakeWorklet } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };
const lines = (...l) => l.join('\n');

let uninstall;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  uninstall = installFakeWorklet();
});
afterEach(() => {
  uninstall();
  _setChosen('new');
});

function setup(doc, { engine = 'classic' } = {}) {
  _setChosen(engine);
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  if (engine === 'new') _markLoaded(ctx);
  const audio = new AudioEngine(ctx, store);
  const transport = manualTransport(ctx);
  audio.setTransport(transport);
  audio.applySnapshot();
  const reparse = (text) => {
    const r = parser.parse(text);
    audio.applySnapshot();
    return r;
  };
  return { ctx, engine: audio, store, result, transport, reparse };
}

const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);
const clean = (result) => {
  expect(result.errors).toEqual([]);
  expect(result.warnings).toEqual([]);
};
const ENGINES = ['classic', 'new'];

// ---------------------------------------------------------------------------
// CL-29.3 Glide, and one note at a time
// ---------------------------------------------------------------------------

describe('glide', () => {
  it('a new note slides in from the pitch of the last one', () => {
    const { engine, result } = setup(lines('oscillator a', '  wave sine', 'master', '  glide 200'));
    clean(result);
    engine.noteOn(60).off();
    const handle = engine.noteOn(72);
    const osc = voicesOf(engine, handle)[0].oscillators[0].osc;
    const events = osc.frequency.events;
    expect(events[0][0]).toBe('set');
    expect(events[0][1]).toBeCloseTo(midiToFrequency(60), 3);
    expect(events[1][0]).toBe('exp');
    expect(events[1][1]).toBeCloseTo(midiToFrequency(72), 3);
    expect(events[1][2]).toBeCloseTo(0.2, 6);
  });

  it('without glide every note starts at its own pitch', () => {
    const { engine } = setup(lines('oscillator a', '  wave sine'));
    engine.noteOn(60).off();
    const handle = engine.noteOn(72);
    const osc = voicesOf(engine, handle)[0].oscillators[0].osc;
    expect(osc.frequency.events).toEqual([]);
    expect(osc.frequency.value).toBeCloseTo(midiToFrequency(72), 3);
  });
});

describe('voices mono', () => {
  const doc = lines('oscillator a', '  wave sine', 'master', '  voices mono', '  glide 100');

  it('parses clean', () => clean(setup(doc).result));

  it('legato: the sounding voice moves to the new key without starting again', () => {
    const { engine } = setup(doc);
    const first = engine.noteOn(60);
    const voice = voicesOf(engine, first)[0];
    const second = engine.noteOn(64);
    expect(engine.voices.size).toBe(1);
    expect(voicesOf(engine, second)[0]).toBe(voice);
    expect(voice.frequency).toBeCloseTo(midiToFrequency(64), 6);
    const exp = voice.oscillators[0].osc.frequency.events.filter(e => e[0] === 'exp').at(-1);
    expect(exp[1]).toBeCloseTo(midiToFrequency(64), 3);
    expect(engine.heldChordLabels()).toEqual(['e4']);

    // Let go of the newer key: back to the one still held
    second.off();
    expect(voice.released).toBe(false);
    expect(voice.frequency).toBeCloseTo(midiToFrequency(60), 6);
    // And let go of that: silence
    first.off();
    expect(voice.released).toBe(true);
  });

  it('letting go of a key that is not sounding changes nothing', () => {
    const { engine } = setup(doc);
    const first = engine.noteOn(60);
    const second = engine.noteOn(64);
    const voice = voicesOf(engine, second)[0];
    first.off();
    expect(voice.released).toBe(false);
    expect(voice.frequency).toBeCloseTo(midiToFrequency(64), 6);
    second.off();
    expect(voice.released).toBe(true);
  });

  it('an arpeggio starts the note afresh, cutting the last one short', () => {
    const { engine } = setup(lines(doc, 'play', '  mode arp'));
    const first = engine.noteOn(60);
    const before = voicesOf(engine, first)[0];
    engine.noteOn(64);
    expect(before.released).toBe(true);
    expect(before.endTime).toBeLessThan(0.1);
  });

  it('poly is the default: every key sounds', () => {
    const { engine } = setup(lines('oscillator a', '  wave sine'));
    engine.noteOn(60);
    engine.noteOn(64);
    expect(engine.voices.size).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// CL-29.4 Unison
// ---------------------------------------------------------------------------

describe('unison', () => {
  for (const which of ENGINES) {
    it(`unison 3, spread 20: three copies 20 cents wide, across the stereo field (${which})`, () => {
      const { engine, ctx, result } = setup(lines('oscillator a', '  wave sawtooth', '  unison 3', '  spread 20'), { engine: which });
      clean(result);
      const handle = engine.noteOn(60);
      const voice = voicesOf(engine, handle)[0];
      const { copies } = voice.oscillators[0];
      expect(copies).toHaveLength(3);
      const detunes = copies.map(c => c.osc.detune.value - copies[1].osc.detune.value);
      expect(detunes[0]).toBeCloseTo(-10, 6);
      expect(detunes[2]).toBeCloseTo(10, 6);
      expect(copies.map(c => c.pan.pan.value)).toEqual([-1, 0, 1]);
      expect(ctx.nodesOf('oscillator')).toHaveLength(3);
      voice.release(1);
      for (const { osc } of copies) expect(osc.stops.length).toBe(1);
    });
  }

  it('a pitch modulation moves every copy', () => {
    const { engine } = setup(lines('oscillator a', '  unison 2', '  pitch 0', '    modulation vib', 'lfo vib', '  depth 10'));
    const voice = voicesOf(engine, engine.noteOn(60))[0];
    const { copies, detuneBus } = voice.oscillators[0];
    for (const { osc } of copies) expect(detuneBus.connections).toContain(osc.detune);
  });

  it('width 0 keeps the copies in the centre; one copy is the plain oscillator', () => {
    const { engine } = setup(lines('oscillator a', '  unison 4', '  width 0', 'oscillator b'));
    const voices = voicesOf(engine, engine.noteOn(60));
    const pans = voices.flatMap(v => v.oscillators.flatMap(o => o.copies.map(c => c.pan?.pan.value)));
    expect(pans.filter(p => p !== undefined).every(p => p === 0)).toBe(true);
    const plain = voices.flatMap(v => v.oscillators).find(o => o.copies.length === 1);
    expect(plain.copies[0].pan).toBeUndefined();
  });

  it('unset, it is not shown on the oscillator card', () => {
    const shown = shownAttributes({ wave: 'sine' }, COMPONENT_SCHEMAS.oscillator.attributes);
    expect(shown).not.toContain('unison');
    expect(shown).not.toContain('spread');
    expect(shown).toContain('attack');
  });
});

// ---------------------------------------------------------------------------
// CL-29.5 Delay time and lfo rate in bars or beats
// ---------------------------------------------------------------------------

describe('tempo-synced values', () => {
  it('reads bars, beats, dotted and triplet lengths', () => {
    expect(parseSynced('1/8 bar')).toBe(0.125);
    expect(parseSynced('2 bars')).toBe(2);
    expect(parseSynced('1 beat')).toBe(0.25);
    expect(parseSynced('1/4d bar')).toBeCloseTo(0.375, 9);
    expect(parseSynced('1/8t bar')).toBeCloseTo(1 / 12, 9);
    expect(parseSynced('1/8')).toBe(null);
    expect(parseSynced('300')).toBe(null);
  });

  for (const which of ENGINES) {
    it(`delay time 1/8 bar follows master tempo (${which})`, () => {
      const doc = lines('oscillator a', 'delay echo', '  time 1/8 bar', 'master', '  tempo 120', '  effect echo');
      const { engine, store, ctx, result, reparse } = setup(doc, { engine: which });
      clean(result);
      expect(resolveNumeric(store, store.getComponent('echo').attributes.time, null)).toBeCloseTo(250, 6);
      const delay = ctx.nodesOf('delay')[0];
      expect(delay.delayTime.value).toBeCloseTo(0.25, 6);
      reparse(doc.replace('tempo 120', 'tempo 60'));
      expect(delay.delayTime.lastTarget).toBeCloseTo(0.5, 6);
      expect(engine.busProcessors).toHaveLength(1);
    });
  }

  it('an lfo rate of 1 beat is one cycle a beat', () => {
    const doc = lines('oscillator a', '  pitch 0', '    modulation vib', 'lfo vib', '  rate 1 beat', 'master', '  tempo 90');
    const { engine, store, ctx, result } = setup(doc);
    clean(result);
    engine.noteOn(60);
    const lfo = ctx.nodesOf('oscillator').find(o => o.frequency.value < 20);
    expect(lfo.frequency.value).toBeCloseTo(1.5, 6);
    // Read as each note starts too: a quarter of the way through a cycle
    const v = sourceValue(store, 'vib', null, { origin: 0, at: 1 / 6 });
    expect(v).toBeCloseTo(10, 6);
  });

  it('plain numbers keep meaning what they did', () => {
    const { store, result } = setup(lines('lfo slow', '  rate 1/8', 'delay echo', '  time 300'));
    expect(result.errors).toEqual([]);
    expect(resolveNumeric(store, store.getComponent('slow').attributes.rate, null)).toBe(0.125);
    expect(resolveNumeric(store, store.getComponent('echo').attributes.time, null)).toBe(300);
  });

  it('a long length stays inside the delay\'s range', () => {
    // (2 bars at 100 bpm is 4.8 s, inside the 10 s a delay can hold)
    const { store } = setup(lines('delay echo', '  time 2 bars'));
    expect(resolveNumeric(store, store.getComponent('echo').attributes.time, null)).toBe(4800);
    const long = setup(lines('delay echo', '  time 8 bars'));
    expect(resolveNumeric(long.store, long.store.getComponent('echo').attributes.time, null)).toBe(10000);
  });

  it('elsewhere, bars are not a number', () => {
    const { result } = setup(lines('oscillator a', '  volume 1 bar'));
    expect(result.errors.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// CL-29.6 Velocity curve and aftertouch
// ---------------------------------------------------------------------------

describe('velocity curve', () => {
  const levelOf = (curve, velocity) => {
    const doc = lines('oscillator a', 'master', `  velocity ${curve}`, '  balance off');
    const { engine } = setup(doc);
    return voicesOf(engine, engine.noteOn(60, { velocity }))[0].voiceGain.gain.value;
  };
  it('linear by default; soft louder, hard quieter, full always full', () => {
    expect(levelOf('linear', 64)).toBeCloseTo(64 / 127, 6);
    expect(levelOf('soft', 64)).toBeCloseTo(Math.sqrt(64 / 127), 6);
    expect(levelOf('hard', 64)).toBeCloseTo((64 / 127) ** 2, 6);
    expect(levelOf('full', 20)).toBe(1);
  });
});

describe('aftertouch: modulation pressure', () => {
  const doc = lines('oscillator a', '  wave sawtooth', '  filter tone', 'lowpass tone', '  frequency 500',
    '    modulation pressure * 2');

  it('parses clean and feeds the channel pressure into each note', () => {
    const { engine, ctx, result } = setup(doc);
    clean(result);
    const handle = engine.noteOn(60);
    expect(engine.pressureNode.connections.length).toBe(1);
    const filter = ctx.nodesOf('biquad')[0];
    // pressure 1 x depth 100 x 2 = 200% of 500 Hz
    engine.setPressure(1);
    expect(engine.pressureNode.offset.lastTarget).toBe(1);
    const sum = engine.pressureNode.connections[0];
    const depth = sum.connections[0];
    expect(depth.gain.value).toBeCloseTo(1000, 6);
    expect(depth.connections).toContain(filter.frequency);
    // A key's own pressure only moves its notes
    expect(handle.pressureNode).toBeTruthy();
    engine.setPressure(0.5, 60);
    expect(handle.pressureNode.offset.lastTarget).toBe(0.5);
    engine.setPressure(0.9, 61);
    expect(handle.pressure).toBe(0.5);
  });

  it('read as a note starts, it is 0 to 1 at depth 100', () => {
    const { store } = setup(doc);
    expect(sourceValue(store, 'pressure', null, { pressure: 0.25 })).toBe(25);
  });
});

// ---------------------------------------------------------------------------
// CL-29.7 Oscillator decay (already built; checked here on both engines)
// ---------------------------------------------------------------------------

describe('an oscillator decays to its sustain', () => {
  for (const which of ENGINES) {
    it(`its own decay, else master's (${which})`, () => {
      const doc = lines('oscillator a', '  decay 400', '  sustain 30', 'oscillator b', 'master', '  attack 10', '  decay 50');
      const { engine } = setup(doc, { engine: which });
      const voices = voicesOf(engine, engine.noteOn(60));
      const [own, inherited] = voices[0].oscillators.map(o => o.tracker.points);
      expect(own.at(-1).t).toBeCloseTo(0.41, 6);
      expect(own.at(-1).v).toBeCloseTo(0.3, 6);
      expect(inherited.at(-1).t).toBeCloseTo(0.06, 6);
    });
  }
});

// ---------------------------------------------------------------------------
// CL-44 loose ends
// ---------------------------------------------------------------------------

describe('note c takes components and variables, like note c4', () => {
  const doc = lines(
    'variable level = 50',
    'oscillator a',
    '  volume level',
    'note c',
    '  chord minor',
    '  variable level = 20',
    '  oscillator low',
    '    octave -1',
  );

  it('every C sounds the section\'s oscillator and its variable', () => {
    const { engine, result } = setup(doc);
    clean(result);
    const handle = engine.noteOn(72); // c5
    const voice = voicesOf(engine, handle)[0];
    expect(voice.oscillators).toHaveLength(2);
    expect(voice._liveOscs[0].levelGain.gain.value).toBeCloseTo(0.2, 6);
    expect(handle.notes).toHaveLength(3);
  });

  it('other notes don\'t', () => {
    const { engine } = setup(doc);
    const voice = voicesOf(engine, engine.noteOn(74))[0];
    expect(voice.oscillators).toHaveLength(1);
    expect(voice._liveOscs[0].levelGain.gain.value).toBeCloseTo(0.5, 6);
  });

  it('note c4 wins over note c where both set a variable', () => {
    const { engine } = setup(lines(doc, 'note c4', '  variable level = 80'));
    expect(voicesOf(engine, engine.noteOn(60))[0]._liveOscs[0].levelGain.gain.value).toBeCloseTo(0.8, 6);
    expect(voicesOf(engine, engine.noteOn(72))[0]._liveOscs[0].levelGain.gain.value).toBeCloseTo(0.2, 6);
  });
});

describe('a variable past an attribute\'s range is kept inside while playing', () => {
  it('volume loud, with loud = 500, plays at 100', () => {
    const { engine, store, result } = setup(lines('variable loud = 500', 'oscillator a', '  volume loud'));
    expect(result.warnings.length).toBe(1);
    expect(resolveNumeric(store, store.getComponent('a').attributes.volume, null)).toBe(100);
    expect(voicesOf(engine, engine.noteOn(60))[0]._liveOscs[0].levelGain.gain.value).toBe(1);
  });

  it('expressions too, at both ends', () => {
    const { store } = setup(lines('variable v = 300', 'lowpass f', '  frequency v * 100', '  resonance 0 - v'));
    const attrs = store.getComponent('f').attributes;
    expect(resolveNumeric(store, attrs.frequency, null)).toBe(20000);
    expect(resolveNumeric(store, attrs.resonance, null)).toBe(0.0001);
  });
});

describe('an envelope on master follows the playing', () => {
  const doc = lines(
    'oscillator a',
    'lowpass haze', '  frequency 400', '    modulation sweep',
    'envelope sweep', '  attack 10', '  decay 200', '  sustain 0', '  depth 300', '  release 100',
    'master', '  filter haze',
  );
  const shapeOf = (engine) => engine.busProcessors[0].processor.modulators[0].tracker;

  for (const which of ENGINES) {
    it(`waits at rest, starts with a note after silence, and not on a legato one (${which})`, () => {
      const { engine, ctx, result } = setup(doc, { engine: which });
      clean(result);
      const tracker = shapeOf(engine);
      expect(tracker.points).toEqual([{ t: 0, v: 0 }]);

      ctx.currentTime = 1;
      const first = engine.noteOn(60);
      expect(tracker.valueAt(1.01)).toBeCloseTo(1, 6); // attack peak
      expect(tracker.valueAt(1.3)).toBeCloseTo(0, 6);  // decayed to sustain 0

      ctx.currentTime = 1.5;
      const second = engine.noteOn(64); // legato: no new sweep
      expect(tracker.valueAt(1.6)).toBeCloseTo(0, 6);
      first.off();
      second.off();

      ctx.currentTime = 3;
      engine.noteOn(67); // after silence: a new sweep
      expect(tracker.valueAt(3.01)).toBeCloseTo(1, 6);
    });
  }

  it('releases when the last note does', () => {
    const { engine, ctx } = setup(doc.replace('sustain 0', 'sustain 50'));
    const tracker = shapeOf(engine);
    ctx.currentTime = 1;
    const a = engine.noteOn(60);
    const b = engine.noteOn(64);
    a.off({ when: 2 });
    expect(tracker.valueAt(2.05)).toBeCloseTo(0.5, 6);
    b.off({ when: 2.5 });
    expect(tracker.valueAt(2.55)).toBeCloseTo(0.25, 6);
    expect(tracker.valueAt(2.7)).toBe(0);
  });

  it('an arpeggio sweeps each step', () => {
    const { engine, ctx, transport } = setup(lines(doc, 'play', '  mode arp', '  gate 50'));
    const tracker = shapeOf(engine);
    ctx.currentTime = 1;
    engine.noteOn(60);
    const next = transport.queue[0].when;
    transport.fireNext();
    expect(tracker.valueAt(next + 0.01)).toBeCloseTo(1, 6);
  });
});
