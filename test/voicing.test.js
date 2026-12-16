import { describe, it, expect } from 'vitest';
import { resolveChord, voiceChord, orderNotes, noteNameToMidi } from '../src/engine/voicing.js';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { PRESETS } from '../src/presets.js';

initializeChordValues();

const TABLE = { major: [0, 4, 7], minor: [0, 3, 7], major7: [0, 4, 7, 11] };

describe('noteNameToMidi', () => {
  it('parses names with sharps and flats', () => {
    expect(noteNameToMidi('c4')).toBe(60);
    expect(noteNameToMidi('a4')).toBe(69);
    expect(noteNameToMidi('f#3')).toBe(54);
    expect(noteNameToMidi('bb2')).toBe(46);
    expect(noteNameToMidi('none')).toBe(null);
  });
});

describe('resolveChord', () => {
  it('looks up named chords and custom numeric ones', () => {
    expect(resolveChord('minor', TABLE)).toEqual({ intervals: [0, 3, 7], custom: false });
    expect(resolveChord('0 4 7 11', TABLE)).toEqual({ intervals: [0, 4, 7, 11], custom: true });
    expect(resolveChord('none', TABLE)).toEqual({ intervals: [0], custom: false });
    expect(resolveChord('nonsense', TABLE)).toBe(null);
  });
});

describe('voiceChord', () => {
  const c4 = 60;
  it('close is root position', () => {
    expect(voiceChord(c4, [0, 4, 7])).toEqual([60, 64, 67]);
  });
  it('open lifts the second tone an octave', () => {
    expect(voiceChord(c4, [0, 4, 7], { voicing: 'open' })).toEqual([60, 67, 76]);
  });
  it('drop2 lowers the second-highest tone an octave', () => {
    expect(voiceChord(c4, [0, 4, 7, 11], { voicing: 'drop2' })).toEqual([55, 60, 64, 71]);
  });
  it('spread drops the root an octave', () => {
    expect(voiceChord(c4, [0, 4, 7], { voicing: 'spread' })).toEqual([48, 64, 67]);
  });
  it('register moves the chord by octaves toward the target', () => {
    // C major played at c2 lands around c4
    expect(voiceChord(36, [0, 4, 7], { register: 60 })).toEqual([60, 64, 67]);
  });
  it('custom chords are exact: no voicing applies', () => {
    expect(voiceChord(c4, [0, 4, 7], { voicing: 'spread', custom: true })).toEqual([60, 64, 67]);
  });
  it('voice leading picks the smallest movement from the previous chord', () => {
    const cMajor = [60, 64, 67];
    // F major from C major: best is the second inversion C-F-A (60 65 69)
    const f = voiceChord(65, [0, 4, 7], { leading: true, previous: cMajor });
    expect(f).toEqual([60, 65, 69]);
    // G major from C major: B-D-G (59 62 67)
    const g = voiceChord(67, [0, 4, 7], { leading: true, previous: cMajor });
    expect(g).toEqual([59, 62, 67]);
  });
  it('leading keeps a chord in place however far away the root is played', () => {
    const cMajor = [60, 64, 67];
    const g = voiceChord(43, [0, 4, 7], { leading: true, previous: cMajor });
    expect(g).toEqual([59, 62, 67]);
  });
});

describe('orderNotes', () => {
  it('orders up, down, updown across octaves', () => {
    expect(orderNotes([64, 60, 67], 'up')).toEqual([60, 64, 67]);
    expect(orderNotes([60, 64, 67], 'down')).toEqual([67, 64, 60]);
    expect(orderNotes([60, 64, 67], 'updown')).toEqual([60, 64, 67, 64]);
    expect(orderNotes([60, 64], 'up', 2)).toEqual([60, 64, 72, 76]);
  });
});

// ---------------------------------------------------------------------------
// Engine integration with a fake audio graph
// ---------------------------------------------------------------------------

function fakeParam(value = 0) {
  return {
    value,
    setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {},
  };
}
function fakeNode(extra = {}) {
  return {
    connect(target) { this.target = target; },
    disconnect() { this.target = null; },
    ...extra,
  };
}
function fakeContext() {
  return {
    currentTime: 0,
    state: 'running',
    destination: fakeNode(),
    createGain: () => fakeNode({ gain: fakeParam(1) }),
    createOscillator: () => fakeNode({
      type: 'sine', frequency: fakeParam(440), detune: fakeParam(0),
      start() {}, stop() {}, onended: null,
    }),
  };
}

function engineFor(doc) {
  const store = new InstanceStore();
  const parser = new Parser(
    { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils },
    store
  );
  const result = parser.parse(doc);
  const engine = new AudioEngine(fakeContext(), store);
  return { engine, store, result };
}

const scheduled = [];
const fakeTransport = {
  schedule(when, fn) { const e = { when, fn }; scheduled.push(e); return e; },
  cancel(e) { const i = scheduled.indexOf(e); if (i >= 0) scheduled.splice(i, 1); },
};

describe('Engine: chord keys, voicing, play modes, bass', () => {
  const doc = [
    'oscillator lead',
    '  wave sine',
    'oscillator low',
    '  wave sine',
    '  plays bass',
    'master',
    '  chord major',
    '  voicing close',
    '  leading on',
    '  tempo 120',
    'play',
    '  mode arp',
    '  rate 1/8',
    'bass',
    '  mode root',
    '  octave -1',
    'key q',
    '  chord minor7',
    'key w',
    '  mode strum',
  ].join('\n');

  it('parses the new sections with no errors or warnings', () => {
    const { result, store } = engineFor(doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(store.getTriggerAttribute('play', 'mode')).toBe('arp');
    expect(store.getTriggerAttribute('bass', 'mode')).toBe('root');
    expect(store.getTriggerAttribute('key_q', 'chord')).toBe('minor7');
    expect(store.components.triggers.play.type).toBe('play');
  });

  it('keeps a held note connected while inserting and bypassing a master filter', () => {
    const { engine, store } = engineFor('oscillator lead\n  wave sine\nlowpass tone\n  frequency 900');
    const filter = fakeNode({ frequency: fakeParam(), Q: fakeParam() });
    engine.audioContext.createBiquadFilter = () => filter;
    const handle = engine.noteOn(60);
    const { voiceGain } = engine.voices.get(handle.voices[0].voiceId);

    store.setTriggerAttribute('master', 'filter', { type: 'component_ref', value: 'tone' });
    expect(engine.applySnapshot()).toBe(true);
    expect(voiceGain.target.target).toBe(filter);
    expect(filter.target).toBe(engine.masterGain);

    store.setTriggerAttribute('master', 'filter', null);
    expect(engine.applySnapshot()).toBe(true);
    expect(voiceGain.target.target).toBe(engine.masterGain);
    handle.off();
  });

  it('a held chord key overrides the master chord', () => {
    const { engine } = engineFor(doc);
    expect(engine.chordNotes(62, 'key_q').label).toBe('d minor7');
    expect(engine.chordNotes(62).label).toBe('d major');
  });

  it('arp plays one note at a time and stops cleanly', () => {
    scheduled.length = 0;
    const { engine } = engineFor(doc);
    engine.setTransport(fakeTransport);
    const handle = engine.noteOn(60);
    // one arp note + one held bass note
    const parts = [...engine.voices.values()].map(v => v.part).sort();
    expect(parts).toEqual(['bass', 'chord']);
    expect(scheduled.length).toBe(1);
    // step is 1/8 bar at 120 bpm = 0.25 s
    expect(scheduled[0].when).toBeCloseTo(0.25);
    const first = scheduled.shift();
    first.fn(first.when);
    expect(scheduled.length).toBe(1);
    handle.off();
    expect(scheduled.length).toBe(0);
  });

  it.each([
    ['Bass and Chords', PRESETS.find(p => p.name === 'Bass and Chords').doc, 3],
    ['an arpeggio over a sustained bass', doc, 1],
    ['a sustained chord and a named arpeggio', [
      'oscillator pad',
      '  wave sine',
      'oscillator pluck',
      '  play sparkle',
      'master',
      '  chord major',
      'play sparkle',
      '  mode arp',
    ].join('\n'), 3],
  ])('releases every voice after a long hold with %s', (_, text, heldCount) => {
    scheduled.length = 0;
    const { engine, result } = engineFor(text);
    expect(result.errors).toEqual([]);
    engine.setTransport(fakeTransport);
    const handle = engine.noteOn(60);
    const held = [...engine.voices.values()].filter(v => v.endTime === undefined);
    expect(held).toHaveLength(heldCount);

    // Deliver the oscillator end events the fake audio graph lacks.
    function advanceTo(when) {
      engine.audioContext.currentTime = when;
      for (const voice of engine.voices.values()) {
        if (voice.endTime <= when) voice.oscillators[0].osc.onended();
      }
    }

    for (let i = 0; i < 20; i++) {
      const event = scheduled.shift();
      advanceTo(event.when);
      event.fn(event.when);
    }
    for (const voice of held) expect(voice.endTime).toBeUndefined();
    expect(handle.voices.map(v => v.voiceId)).toEqual([...engine.voices.keys()]);
    handle.off();
    expect(scheduled).toHaveLength(0);
    advanceTo(engine.audioContext.currentTime + 2);
    expect(engine.voices.size).toBe(0);
  });

  it('bass-only oscillators sound only in the bass part', () => {
    const { engine } = engineFor(doc);
    engine.setTransport(fakeTransport);
    engine.noteOn(60);
    // lead plays both parts, low plays bass only
    for (const voice of engine.voices.values()) {
      expect(voice.oscillators.length).toBe(voice.part === 'bass' ? 2 : 1);
    }
  });

  it('a key with play strum strums the chord', () => {
    const { engine } = engineFor(doc);
    engine.setTransport(fakeTransport);
    engine.noteOn(60, { keyScope: 'key_w' });
    const starts = [...engine.voices.values()].filter(v => v.part === 'chord').map(v => v.startTime);
    expect(starts.length).toBe(3);
    expect(starts[1] - starts[0]).toBeCloseTo(0.03);
  });
});

describe('voice leading with a register', () => {
  it('does not drift away from the register over a long progression', () => {
    let previous = [60, 64, 67];
    const roots = [65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];
    for (const r of roots) {
      previous = voiceChord(r, [0, 4, 7], { leading: true, previous, register: 60 });
    }
    const centre = previous.reduce((a, b) => a + b) / previous.length;
    expect(Math.abs(centre - 60)).toBeLessThan(7);
  });
});
