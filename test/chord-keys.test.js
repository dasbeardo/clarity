// How chord keys, arpeggios and the bass behave under the fingers (CL-23)
// and their loose ends (CL-32)
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { combineChords, walkStep } from '../src/engine/voicing.js';
import { fakeContext, manualTransport } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function setup(doc) {
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store);
  const transport = manualTransport(ctx);
  engine.setTransport(transport);
  return { store, ctx, engine, transport, result };
}

const lines = (...l) => l.join('\n');
const midiOf = (voice) => Math.round(69 + 12 * Math.log2(voice.frequency / 440));
const live = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId))
  .filter(v => v && !v._hardStopped && !(v.releaseAt <= engine.audioContext.currentTime));

// Fire queued steps up to time `until`, as the transport would
function runUntil(ctx, transport, until) {
  while (transport.queue.length) {
    transport.queue.sort((a, b) => a.when - b.when);
    if (transport.queue[0].when > until) break;
    ctx.currentTime = Math.max(ctx.currentTime, transport.queue[0].when - 0.05);
    transport.fireNext();
  }
}

const BASE = [
  'oscillator lead', '  wave sine', '  plays chord',
  'oscillator low', '  wave sine', '  plays bass',
  'master', '  chord major', '  tempo 120', // a bar is 2 s
];

describe('one shared beat', () => {
  const arp = lines(...BASE, 'play', '  mode arp', '  rate 1/16', 'bass', '  mode root', '  rhythm 1/4');

  it('an arpeggio and a bass line start on their next step of the tempo grid', () => {
    const { engine, ctx, transport } = setup(arp);
    ctx.currentTime = 0.3;
    const handle = engine.noteOn(60);
    expect(live(engine, handle)).toHaveLength(0); // nothing until the grid
    const whens = transport.queue.map(e => e.when).sort((a, b) => a - b);
    expect(whens[0]).toBeCloseTo(0.375); // 1/16 = 0.125 s
    expect(whens[1]).toBeCloseTo(0.5);   // 1/4 = 0.5 s
  });

  it('a press just after a step plays at once and keeps to the grid after', () => {
    const { engine, ctx, transport } = setup(arp);
    ctx.currentTime = 0.26;
    const handle = engine.noteOn(60);
    const first = live(engine, handle).find(v => v.part === 'chord');
    expect(first.startTime).toBeCloseTo(0.26);
    const next = transport.queue.map(e => e.when).sort((a, b) => a - b)[0];
    expect(next).toBeCloseTo(0.375);
  });

  it('two notes pressed apart play their steps together', () => {
    const { engine, ctx, transport } = setup(arp);
    ctx.currentTime = 0.31;
    engine.noteOn(60);
    ctx.currentTime = 0.34;
    engine.noteOn(67);
    const arpSteps = transport.queue.map(e => e.when).filter(w => w < 0.45);
    expect(arpSteps).toHaveLength(2);
    expect(arpSteps[0]).toBeCloseTo(arpSteps[1]);
  });

  it('sync off starts the moment the key goes down', () => {
    const doc = lines(...BASE, 'play', '  mode arp', '  rate 1/16', '  sync off', 'bass', '  mode root', '  rhythm 1/4', '  sync off');
    const { engine, ctx } = setup(doc);
    ctx.currentTime = 0.3;
    const handle = engine.noteOn(60);
    const parts = live(engine, handle).map(v => [v.part, v.startTime]);
    expect(parts).toContainEqual(['chord', 0.3]);
    expect(parts).toContainEqual(['bass', 0.3]);
  });

  it('a tap shorter than the wait still plays the first step', () => {
    const { engine, ctx, transport } = setup(arp);
    ctx.currentTime = 0.3;
    const handle = engine.noteOn(60);
    ctx.currentTime = 0.32;
    handle.off();
    runUntil(ctx, transport, 5);
    const started = [...engine.voices.values()].filter(v => v.part === 'chord');
    expect(started).toHaveLength(1);
    expect(started[0].startTime).toBeCloseTo(0.375);
    expect(transport.queue).toHaveLength(0); // and nothing after it
  });

  it('a loop moves the grid to its downbeat', () => {
    const { engine, ctx, transport } = setup(arp);
    engine.beatOrigin = 0.05;
    ctx.currentTime = 0.3;
    engine.noteOn(60);
    expect(transport.queue.map(e => e.when).sort((a, b) => a - b)[0]).toBeCloseTo(0.425);
  });
});

describe('a tapped strum finishes', () => {
  it('tones not yet started still sound, each as long as the first', () => {
    const doc = lines(...BASE, 'play', '  mode strum', '  strum 50');
    const { engine, ctx } = setup(doc);
    const handle = engine.noteOn(60);
    ctx.currentTime = 0.04;
    handle.off();
    const voices = handle.voices.map(v => engine.voices.get(v.voiceId)).sort((a, b) => a.startTime - b.startTime);
    expect(voices.map(v => v.startTime)).toEqual([0, 0.05, 0.1]);
    for (const v of voices.slice(1)) {
      expect(v.releaseAt - v.startTime).toBeCloseTo(0.04);
    }
  });
});

describe('a chord change under a held note', () => {
  const held = lines(...BASE, 'bass', '  mode root', 'key 1', '  chord minor', 'key 2', '  chord dominant7');

  it('keeps the tones both chords share and the bass; changes only the rest', () => {
    const { engine, ctx } = setup(held);
    const major = engine.noteOn(60);
    const before = new Map(live(engine, major).map(v => [`${v.part}${midiOf(v)}`, v]));
    ctx.currentTime = 0.5;
    const minor = engine.noteOn(60, { keyScope: 'key_1', chordScopes: ['key_1'], from: major });
    const after = live(engine, minor);
    const notes = after.filter(v => v.part === 'chord').map(midiOf).sort();
    expect(notes).toEqual([60, 63, 67]);
    expect(after.find(v => midiOf(v) === 60 && v.part === 'chord')).toBe(before.get('chord60'));
    expect(after.find(v => midiOf(v) === 67)).toBe(before.get('chord67'));
    expect(after.find(v => v.part === 'bass')).toBe(before.get('bass48'));
    expect(before.get('chord64').released).toBe(true);
    expect(engine.handles.has(major.id)).toBe(false);
    minor.off();
    expect(live(engine, minor)).toHaveLength(0);
  });

  it('an arpeggio keeps its place instead of starting again', () => {
    const doc = lines(...BASE, 'play', '  mode arp', '  rate 1/16', 'key 1', '  chord major7');
    const { engine, ctx, transport } = setup(doc);
    const first = engine.noteOn(60);
    runUntil(ctx, transport, 0.25 + 1e-6); // steps 0, 1, 2: c e g
    const played = [...engine.voices.values()].filter(v => v.part === 'chord').map(midiOf);
    expect(played).toEqual([60, 64, 67]);
    ctx.currentTime = 0.3;
    const second = engine.noteOn(60, { keyScope: 'key_1', chordScopes: ['key_1'], from: first });
    runUntil(ctx, transport, 0.375 + 1e-6);
    const all = [...engine.voices.values()].filter(v => v.part === 'chord' && !v._hardStopped);
    const step3 = all.find(v => Math.abs(v.startTime - 0.375) < 1e-6);
    expect(midiOf(step3)).toBe(71); // the fourth step of c major7: b, not c again
    second.off();
  });
});

describe('two chord keys make one chord', () => {
  it('combines a triad with a seventh, whichever is pressed first', () => {
    expect(combineChords([[0, 3, 7], [0, 4, 7, 10]])).toEqual([0, 3, 7, 10]);
    expect(combineChords([[0, 4, 7, 10], [0, 3, 7]])).toEqual([0, 3, 7, 10]);
    expect(combineChords([[0, 3, 6], [0, 4, 7, 10]])).toEqual([0, 3, 6, 10]);
    expect(combineChords([[0, 3, 7], [0, 4, 7, 11]])).toEqual([0, 3, 7, 11]);
    expect(combineChords([[0, 5, 7], [0, 4, 7, 10]])).toEqual([0, 5, 7, 10]);
    // Two triads: the one pressed last, as before
    expect(combineChords([[0, 3, 7], [0, 4, 7]])).toEqual([0, 4, 7]);
  });

  it('minor and dominant7 keys held together play c minor7', () => {
    const doc = lines(...BASE, 'key 1', '  chord minor', 'key 2', '  chord dominant7');
    const { engine } = setup(doc);
    expect(engine._chordSpec('c4', 'key_2', ['key_1', 'key_2'])).toBe('minor7');
    const handle = engine.noteOn(60, { keyScope: 'key_2', chordScopes: ['key_1', 'key_2'] });
    expect(handle.label).toBe('c minor7');
    expect(handle.notes).toEqual([60, 63, 67, 70]);
  });

  it('a held chord key still sets the chord when a plain modifier is pressed after it', () => {
    const doc = lines(...BASE, 'key 1', '  chord minor', 'key 2', '  pitch 12');
    const { engine } = setup(doc);
    expect(engine._chordSpec('c4', 'key_2', ['key_1', 'key_2'])).toBe('minor');
  });
});

describe('walking bass', () => {
  it('walks up the chord and back down, each fourth step a semitone into the root', () => {
    const steps = Array.from({ length: 8 }, (_, i) => walkStep([0, 4, 7], i));
    expect(steps).toEqual([0, 4, 7, 1, 0, -3, -5, -1]);
    expect(Array.from({ length: 8 }, (_, i) => walkStep([0, 3, 7, 10], i))).toEqual([0, 3, 7, 1, 0, -2, -5, -1]);
  });

  it('plays the walk in quarter notes from the held note', () => {
    const doc = lines(...BASE, 'bass', '  mode walk');
    const { engine, ctx, transport } = setup(doc);
    engine.noteOn(60);
    runUntil(ctx, transport, 1.5 + 1e-6);
    const bass = [...engine.voices.values()].filter(v => v.part === 'bass').sort((a, b) => a.startTime - b.startTime);
    expect(bass.map(v => v.startTime)).toEqual([0, 0.5, 1, 1.5]);
    expect(bass.map(midiOf)).toEqual([48, 52, 55, 49]);
  });
});

describe('the language', () => {
  it('reads MIDI chord keys, chord buttons, walk and sync', () => {
    const doc = lines(...BASE,
      'key c1', '  chord minor',
      'key f#1', '  chord dominant7',
      'cc 20', '  chord minor7',
      'play', '  mode arp', '  sync off',
      'bass', '  mode walk', '  sync on');
    const { result, store } = setup(doc);
    expect(result.errors).toEqual([]);
    expect(store.getTriggerAttribute('key_c1', 'chord')).toBe('minor');
    expect(store.getTriggerAttribute('key_f#1', 'chord')).toBe('dominant7');
    expect(store.getTriggerAttribute('cc_20', 'chord')).toBe('minor7');
    expect(store.getTriggerAttribute('play', 'sync')).toBe('off');
    expect(store.getTriggerAttribute('bass', 'mode')).toBe('walk');
  });

  it('still refuses a key that is neither a computer key nor a note', () => {
    const { result } = setup(lines('key c', '  chord minor', 'key h9x', '  chord minor'));
    expect(result.errors.length).toBe(1);
  });

  it('a held bass note is unchanged by sync', () => {
    const { engine, ctx } = setup(lines(...BASE, 'bass', '  mode root'));
    ctx.currentTime = 0.3;
    const handle = engine.noteOn(60);
    expect(live(engine, handle).find(v => v.part === 'bass').startTime).toBeCloseTo(0.3);
  });
});

describe('starters in the help dialog', () => {
  it('lists every starter as a link', async () => {
    const { content } = await import('../src/ui/help.js');
    const { PRESETS } = await import('../src/presets.js');
    const html = content();
    for (let i = 0; i < PRESETS.length; i++) expect(html).toContain(`data-starter="${i}"`);
  });
});

describe('with one note at a time', () => {
  it('a chord key changes the held mono note, and lifting the note silences it', () => {
    const doc = lines(...BASE, 'master', '  voices mono', 'key 1', '  chord minor');
    const { engine, ctx } = setup(doc);
    const first = engine.noteOn(60);
    ctx.currentTime = 0.2;
    const second = engine.noteOn(60, { keyScope: 'key_1', chordScopes: ['key_1'], from: first });
    expect(engine.handles.has(first.id)).toBe(false);
    expect(second.notes).toEqual([60, 63, 67]);
    expect(live(engine, second).map(midiOf).sort()).toEqual([60, 63, 67]);
    ctx.currentTime = 0.4;
    second.off();
    expect(engine.handles.size).toBe(0);
    expect(live(engine, second)).toHaveLength(0);
  });
});
