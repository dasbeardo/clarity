/**
 * The synth engine (?engine=synth): notes become commands to one
 * 'hotmix-synth' node instead of a graph of browser nodes per note.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { Voice } from '../src/engine/voice.js';
import { SynthVoice } from '../src/engine/synth-voice.js';
import { buildPatch } from '../src/engine/synth-patch.js';
import { octavesToQ } from '../src/engine/band.js';
import { encodePatch, SYNTH_MAX_PATCHES } from '../src/engine/dsp/patch-format.js';
import { _markLoaded, _setChosen, usesSynth, usesNewEngine } from '../src/engine/dsp/next.js';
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

function setup(doc, { engine = 'synth', loaded = true } = {}) {
  _setChosen(engine);
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  if (loaded) _markLoaded(ctx);
  const audio = new AudioEngine(ctx, store);
  audio.setTransport(manualTransport(ctx));
  audio.applySnapshot();
  const reparse = (text) => {
    const result = parser.parse(text);
    audio.applySnapshot();
    return result;
  };
  return { ctx, engine: audio, store, result, reparse };
}

const synthNodes = (ctx) => ctx.nodesOf('worklet:hotmix-synth');
/** Every command posted to the synth so far (flushing what's queued) */
function commands(engine) {
  const host = engine._synthHost;
  if (!host) return [];
  host.flush();
  return host.node.port.messages.flat();
}
const ofKind = (engine, kind) => commands(engine).filter(c => c[0] === kind);
const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);
const end = (engine, ...ids) => engine._synthHost._receive({ ended: ids });

const SIMPLE = lines('oscillator tone', '  wave sawtooth', '  volume 80', 'master', '  release 300');

describe('The synth engine', () => {
  it('is the default; new and classic stay as choices', async () => {
    const next = await import('../src/engine/dsp/next.js');
    expect(next.ENGINES).toEqual(['new', 'classic', 'synth']);
    expect(next.DEFAULT_ENGINE).toBe('synth');
  });

  it('plays a note in one synth node, with no browser oscillators', () => {
    const { ctx, engine } = setup(SIMPLE);
    expect(usesSynth(ctx)).toBe(true);
    expect(usesNewEngine(ctx)).toBe(true);
    const handle = engine.noteOn(60, { velocity: 100 });
    expect(synthNodes(ctx)).toHaveLength(1);
    expect(ctx.nodesOf('oscillator')).toHaveLength(0);
    const [voice] = voicesOf(engine, handle);
    expect(voice).toBeInstanceOf(SynthVoice);
    const [patch] = ofKind(engine, 'patch');
    expect(patch[1]).toBe(0);
    expect(patch[2]).toBeInstanceOf(Float32Array);
    const [on] = ofKind(engine, 'on');
    // ['on', id, slot, freq, gain, velocity, midi, frame, overrides]
    expect(on[2]).toBe(0);
    expect(on[3]).toBeCloseTo(261.63, 1);
    expect(on[4]).toBeCloseTo(100 / 127);
    expect(on[5]).toBe(100);
    expect(on[6]).toBeCloseTo(60);
    expect(on[8]).toBeInstanceOf(Float32Array);
    // A second note reuses the node and the patch
    engine.noteOn(64);
    expect(synthNodes(ctx)).toHaveLength(1);
    expect(ofKind(engine, 'patch')).toHaveLength(1);
    expect(ofKind(engine, 'on')).toHaveLength(2);
  });

  it('connects its node to the engine bus, so master effects still apply', () => {
    const { ctx, engine } = setup(SIMPLE);
    engine.noteOn(60);
    expect(synthNodes(ctx)[0].connections).toContain(engine.busIn);
    expect(synthNodes(ctx)[0].options.outputChannelCount).toEqual([2]);
  });

  it('times are frames on the context clock', () => {
    const { ctx, engine } = setup(SIMPLE);
    ctx.currentTime = 1;
    const handle = engine.noteOn(60, { when: 1.5 });
    const [on] = ofKind(engine, 'on');
    expect(on[7]).toBe(1.5 * 48000);
    engine.noteOff(handle, { when: 2 });
    const [off] = ofKind(engine, 'off');
    expect(off[2]).toBe(2 * 48000);
  });

  it('classic and new are untouched: no synth node, browser voices', () => {
    for (const choice of ['classic', 'new']) {
      const { ctx, engine } = setup(SIMPLE, { engine: choice });
      const handle = engine.noteOn(60);
      expect(synthNodes(ctx)).toHaveLength(0);
      expect(engine._synthHost).toBeUndefined();
      expect(voicesOf(engine, handle)[0]).toBeInstanceOf(Voice);
      expect(ctx.nodesOf('oscillator').length).toBeGreaterThan(0);
    }
  });

  it('waits for the worklet: before it loads, notes are browser voices', () => {
    const { ctx, engine } = setup(SIMPLE, { loaded: false });
    const handle = engine.noteOn(60);
    expect(synthNodes(ctx)).toHaveLength(0);
    expect(voicesOf(engine, handle)[0]).toBeInstanceOf(Voice);
  });

  it('reaps a note when the synth says it has ended', () => {
    const { engine } = setup(SIMPLE);
    const handle = engine.noteOn(60);
    const [voice] = voicesOf(engine, handle);
    engine.noteOff(handle);
    expect(engine.voices.size).toBe(1);
    expect(voice.endTime).toBeCloseTo(0.3 + 0.05);
    end(engine, voice.synthId);
    expect(engine.voices.size).toBe(0);
    // A late or unknown id does nothing
    end(engine, voice.synthId, 999);
    expect(engine.voices.size).toBe(0);
  });

  it('passes a held key’s poly pressure to later arpeggio strikes until reset', () => {
    const { engine } = setup(lines(
      'oscillator tone', '  volume 80', '    modulation pressure * -1',
      'master', '  tempo 120', 'play', '  mode arp', '  sync off', '  rate 1/8',
    ));
    engine.noteOn(60);
    engine.setPressure(0.7, 60);
    engine.transport.fireNext();
    const strikes = () => commands(engine).filter(c => c[0] === 'on' || c[0] === 'notePressure');
    const [first, second] = ofKind(engine, 'on');
    expect(second[7]).toBe(12000);
    expect(strikes()).toEqual([
      first, ['notePressure', first[1], 0.7], second, ['notePressure', second[1], 0.7],
    ]);
    engine.setPressure(0, 60);
    engine.transport.fireNext();
    expect(strikes().at(-1)[0]).toBe('on');
    expect(ofKind(engine, 'on')).toHaveLength(3);
  });

  it('a release can be shortened (arp tails)', () => {
    const { engine } = setup(SIMPLE);
    const handle = engine.noteOn(60);
    const [voice] = voicesOf(engine, handle);
    engine.voiceOff(voice.id, { when: 0.5, maxRelease: 0.1 });
    const [off] = ofKind(engine, 'off');
    expect(off[3]).toBe(0.1);
    expect(voice.endTime).toBeCloseTo(0.5 + 0.1 + 0.05);
  });

  it('steals with the synth\'s fade, and keeps the engine\'s voice count', () => {
    const doc = SIMPLE;
    const { engine, store } = setup(doc);
    const small = new AudioEngine(engine.audioContext, store, { maxVoices: 2 });
    small.setTransport(manualTransport(engine.audioContext));
    small.applySnapshot();
    const a = small.voiceOn('c4', 261.6);
    small.voiceOn('e4', 329.6);
    const first = small.voices.get(a);
    small.voiceOn('g4', 392);
    expect(small.voices.size).toBe(2);
    expect(small.voices.has(a)).toBe(false);
    const stops = ofKind(small, 'stop');
    expect(stops).toHaveLength(1);
    expect(stops[0][1]).toBe(first.synthId);
    expect(first.released).toBe(true);
  });

  it('a step that hasn\'t started is taken back and reaped at once', () => {
    const { ctx, engine } = setup(SIMPLE);
    const id = engine.voiceOn('c4', 261.6, { when: 1 });
    const voice = engine.voices.get(id);
    voice.cancel();
    expect(ofKind(engine, 'unschedule')).toContainEqual(['unschedule', voice.synthId, 15]);
    expect(engine.voices.has(id)).toBe(false);
    // Stopping a future note does the same (a loop's pending notes)
    const later = engine.voices.get(engine.voiceOn('d4', 293.7, { when: 2 }));
    later.stop(ctx.currentTime);
    expect(ofKind(engine, 'unschedule')).toContainEqual(['unschedule', later.synthId, 15]);
    expect(engine.voices.has(later.id)).toBe(false);
  });

  it('reaps a cancelled start exactly once, including a cut that races the first render', async () => {
    let Processor;
    vi.stubGlobal('sampleRate', 48000);
    vi.stubGlobal('currentFrame', 48000);
    vi.stubGlobal('AudioWorkletProcessor', class { constructor() { this.port = {}; } });
    vi.stubGlobal('registerProcessor', (name, ctor) => { if (name === 'hotmix-synth') Processor = ctor; });
    try {
      await import('../src/engine/dsp/worklet.js');
      for (const sounding of [false, true]) {
        const { engine, ctx } = setup(SIMPLE);
        const node = new Processor();
        const ended = [];
        const render = () => {
          const left = new Float32Array(128);
          node.process([], [[left, new Float32Array(128)]]);
          globalThis.currentFrame += 128;
          return left.some(x => x !== 0);
        };
        ctx.currentTime = globalThis.currentFrame / ctx.sampleRate;
        const handle = engine.noteOn(60);
        const [voice] = voicesOf(engine, handle);
        const host = engine._synthHost;
        host.node.port.postMessage = data => node.port.onmessage({ data });
        node.port.postMessage = data => {
          ended.push(...data.ended);
          host._receive(data);
        };
        if (sounding) {
          host.flush();
          expect(render()).toBe(true);
          ctx.currentTime = globalThis.currentFrame / ctx.sampleRate;
        }
        // The cut was scheduled before this note. The page clock has
        // already reached it while the worklet may still have it queued.
        engine.allOff({ when: voice.startTime - 0.001 });
        host.flush();
        if (sounding) expect(host.notes.has(voice.synthId)).toBe(true);
        expect(render()).toBe(sounding);
        for (let i = 0; i < 4; i++) render();
        expect(ended).toEqual([voice.synthId]);
        expect(engine.voices.size).toBe(0);
        expect(host.notes.size).toBe(0);
        expect(host.slots.get(voice.slotKey).live).toBe(0);
        host.dispose();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('brings a booked release forward, and can take that back', () => {
    const { engine } = setup(SIMPLE);
    const voice = engine.voices.get(engine.voiceOn('c4', 261.6));
    voice.release(4);
    const undo = voice.bookEarlierRelease(2);
    expect(voice.releaseAt).toBe(2);
    let sent = commands(engine).filter(c => c[1] === voice.synthId && c[0] !== 'on');
    expect(sent.slice(-2)).toEqual([['unschedule', voice.synthId, 2], ['off', voice.synthId, 96000, Infinity]]);
    undo();
    expect(voice.releaseAt).toBe(4);
    sent = commands(engine).filter(c => c[1] === voice.synthId);
    expect(sent.slice(-2)).toEqual([['unschedule', voice.synthId, 2], ['off', voice.synthId, 192000, Infinity]]);
  });

  it('keeps key-based spread on the strike when a mono glide is followed by an edit', () => {
    const doc = lines('master', '  voices mono', 'oscillator lead', '  volume 60',
      '  unison 2', '  spread 0', '    modulation key');
    const { engine, reparse } = setup(doc);
    engine.noteOn(60);
    engine.noteOn(72);
    expect(ofKind(engine, 'on')).toHaveLength(1);
    expect(ofKind(engine, 'glide').at(-1)[2]).toBeCloseTo(523.25, 1);
    reparse(doc.replace('volume 60', 'volume 70'));
    const later = engine.voiceOn('c4', 440 * 2 ** (-9 / 12), { when: 0.2 });
    engine.voices.get(later).cancel();
    const patches = ofKind(engine, 'patch').map(c => c[2]);
    // The edit changes volume, then the cancelled C4 leaves the slot alone.
    expect(patches.map(p => [p[11], p[13]])).toEqual([[60, 0], [70, 0]]);
  });

  it('glides in, and glides a held note on', () => {
    const { engine } = setup(SIMPLE);
    const voice = engine.voices.get(engine.voiceOn('c4', 200, { glide: { from: 0.5, time: 0.1 } }));
    const [on] = ofKind(engine, 'on');
    expect(on[3]).toBe(100);
    expect(ofKind(engine, 'glide')[0]).toEqual(['glide', voice.synthId, 200, 0, 0.1]);
    voice.glideTo(300, 1, 0.05);
    expect(ofKind(engine, 'glide')[1]).toEqual(['glide', voice.synthId, 300, 48000, 0.05]);
    expect(voice.frequency).toBe(300);
  });

  it('carries the latest wheel and channel pressure into the first synth note', () => {
    const { ctx, engine } = setup(SIMPLE);
    engine.setBend(0.7);
    engine.setBend(-0.25);
    engine.setPressure(0.6);
    expect(synthNodes(ctx)).toHaveLength(0);
    engine.noteOn(60);
    engine.noteOn(64);
    const sent = commands(engine);
    expect(sent.slice(0, 2)).toEqual([['bend', -0.25], ['pressure', 0.6]]);
    expect(sent.filter(c => c[0] === 'on')).toHaveLength(2);
    expect(ofKind(engine, 'bend')).toHaveLength(1);
    expect(ofKind(engine, 'pressure')).toHaveLength(1);
  });

  it('forwards the bend wheel and aftertouch', () => {
    const { engine } = setup(SIMPLE);
    const handle = engine.noteOn(60);
    engine.setBend(0.5);
    engine.setPressure(0.25);
    engine.setPressure(0.75, 60);
    const [voice] = voicesOf(engine, handle);
    expect(ofKind(engine, 'bend')).toEqual([['bend', 0.5]]);
    expect(ofKind(engine, 'pressure')).toEqual([['pressure', 0.25]]);
    expect(ofKind(engine, 'notePressure')).toEqual([['notePressure', voice.synthId, 0.75]]);
  });

  it('retains the edited sound until a removed instrument returns', () => {
    const doc = volume => lines('instrument lead', '  oscillator body', '    volume ' + volume);
    const { engine, reparse } = setup(doc(50));
    engine.noteOn(60, { instrument: 'lead' });
    reparse(doc(90));
    reparse('oscillator other');
    reparse(doc(65));
    expect(ofKind(engine, 'patch').map(c => c[2][8 + 3])).toEqual([50, 90, 65]);
    expect(ofKind(engine, 'on')).toHaveLength(1);
  });

  it('sends a changed patch again on an edit, so held notes glide; an unchanged one not', () => {
    const doc = (v) => lines('oscillator tone', '  wave sawtooth', `  volume ${v}`);
    const { engine, reparse } = setup(doc(80));
    engine.noteOn(60);
    expect(ofKind(engine, 'patch')).toHaveLength(1);
    reparse(doc(80));
    expect(ofKind(engine, 'patch')).toHaveLength(1);
    reparse(doc(40));
    const patches = ofKind(engine, 'patch');
    expect(patches).toHaveLength(2);
    expect(patches[1][1]).toBe(patches[0][1]);
    // volume is the oscillator's 4th field, after the header of 8
    expect(patches[1][2][8 + 3]).toBe(40);
  });

  it('keeps a live instrument edit while the old notes finish their cycle', () => {
    const doc = (volume, note) => lines(
      'instrument lead', '  oscillator body', '    volume ' + volume,
      'loop test', '  track keys', '    instrument lead', '    step 1/8',
      '    note c4 for 2', '    note ' + note + ' for 2',
    );
    const { ctx, result, engine, reparse } = setup(doc(50, 'd4'));
    engine.setTransport(new Transport(ctx));
    const player = new TrackPlayer(engine);
    player.start(result.loop, 120);
    ctx.currentTime = 0.1;
    player.queue(reparse(doc(80, 'g4')).loop, 120);
    player.queue(reparse(doc(90, 'g4')).loop, 120);
    const levels = () => ofKind(engine, 'patch').map(c => c[2][8 + 3]);
    expect(levels()).toEqual([50, 80, 90]);
    for (const t of [0.45, 0.95, 1.45]) {
      ctx.currentTime = t;
      engine.transport._tick();
    }
    expect(ofKind(engine, 'on').map(c => c[6])).toEqual([60, 62, 60, 67]);
    expect(levels()).toEqual([50, 80, 90]);
  });

  it('each sound gets its own slot: parts, plays, key sections and instruments', () => {
    const doc = lines(
      'oscillator lead', '  wave sawtooth', '  part chord',
      'oscillator low', '  wave sine', '  part bass',
      'bass', '  mode root',
      'key 1', '  chord minor', '  pitch 12',
      'instrument bright', '  oscillator bell', '    wave triangle',
    );
    const { engine } = setup(doc);
    engine.noteOn(60);
    engine.noteOn(62, { keyScope: 'key_1' });
    engine.noteOn(64, { instrument: 'bright' });
    const slots = new Set(ofKind(engine, 'on').map(c => c[2]));
    // chord and bass, for the plain note, the key and the instrument
    expect([...engine._synthHost.slots.keys()]).toEqual([
      '|chord|', '|bass|', 'key_1|chord|', 'key_1|bass|', 'instrument_bright|chord|', 'instrument_bright|bass|',
    ]);
    expect(slots.size).toBe(6);
    expect(ofKind(engine, 'patch')).toHaveLength(6);
    for (const v of engine.voices.values()) expect(v).toBeInstanceOf(SynthVoice);
  });

  it('keeps each key modifier on a named instrument, even when booking the next note', () => {
    const doc = volume => lines('instrument lead', '  oscillator bell', '    volume ' + volume,
      'key f', '  pitch 200', '  volume 50', 'key g', '  pitch -100');
    const { engine, result, reparse } = setup(doc(80));
    expect(result.errors).toEqual([]);
    const play = (midi, keyScope, when) => {
      const handle = engine.noteOn(midi, { instrument: 'lead', keyScope, when });
      const [voice] = voicesOf(engine, handle);
      expect(voice).toBeInstanceOf(SynthVoice);
      return voice.slot;
    };
    const f = play(60, 'key_f');
    const plain = play(65, null, 0.09);
    const g = play(67, 'key_g');
    expect(new Set([f, plain, g]).size).toBe(3);
    expect(play(72, 'key_f')).toBe(f);

    // Pitch and volume are part of this sound's patch. An intentional
    // edit should still reach every held variation of the instrument.
    const levels = () => ofKind(engine, 'patch').map(([, slot, data]) => [slot, data[10], data[11]]);
    expect(levels()).toEqual([[f, 200, 40], [plain, 0, 80], [g, -100, 80]]);
    reparse(doc(60));
    expect(levels().slice(3)).toEqual([[f, 200, 30], [plain, 0, 60], [g, -100, 60]]);
  });

  it('a slot no note uses is given to a new sound when all are taken', () => {
    const { engine } = setup(SIMPLE);
    const host = (engine.noteOn(60), engine._synthHost);
    host.free = [];
    // Every slot taken, one idle: it is reused
    const [entry] = host.slots.values();
    entry.live = 0;
    const voice = host.makeVoice({ ...entry.note, keyScope: 'key_x' }, { id: 'x', store: entry.note.store });
    expect(voice).not.toBeNull();
    expect(voice.slot).toBe(entry.slot);
    // None free, none idle: the note plays on browser nodes
    expect(host.makeVoice({ ...entry.note, keyScope: 'key_y' }, { id: 'y' })).toBeNull();
  });

  it('a note carries its own note-time values: octave, envelope and unison', () => {
    const doc = lines('oscillator tone', '  wave sawtooth', '  octave 1', '  unison 3', '  attack 40',
      'oscillator sub', '  wave sine', '  octave -1', 'master', '  release 200');
    const { engine } = setup(doc);
    engine.noteOn(60);
    const [on] = ofKind(engine, 'on');
    const o = on[8];
    // octave, attack, decay, sustain, release, unison per oscillator
    expect([o[0], o[1], o[4], o[5]].map(x => +x.toFixed(3))).toEqual([1, 0.04, 0.2, 3]);
    expect([o[6], o[11]]).toEqual([-1, 1]);
  });

  it('notes the synth can\'t play yet stay on browser nodes', () => {
    const cases = {
      'effects in a key section': [lines('oscillator a', '  wave sine', 'key q', '  delay echo', '    time 300'), { keyScope: 'key_q' }],
      'effects in a note section': [lines('oscillator a', '  wave sine', 'note c4', '  reverb room'), {}],
    };
    for (const [name, [doc, opts]] of Object.entries(cases)) {
      const { engine, result } = setup(doc);
      expect(result.errors, name).toEqual([]);
      const handle = engine.noteOn(60, opts);
      expect(voicesOf(engine, handle)[0], name).toBeInstanceOf(Voice);
    }
  });

  it('an oscillator filter that isn\'t a filter: the editor drops it, and the patch builder refuses it', () => {
    const { engine, store, result } = setup(lines('oscillator a', '  wave sine', '  filter grit', 'distortion grit'));
    expect(result.errors).toHaveLength(1);
    // Dropped by the parser, so both engines play the plain oscillator
    expect(voicesOf(engine, engine.noteOn(60))[0]).toBeInstanceOf(SynthVoice);
    // Were it there, the synth would leave the note to voice.js
    const components = engine._componentsForNote('note_c4', null).components;
    store.getComponent('a').attributes.filter = { value: 'grit', modulation: null };
    expect(buildPatch({ store, components, scopeKey: 'note_c4', env: { velocity: 127, midi: 60 } })).toBeNull();
  });

  it.each([
    ['spread', lines('  unison 2', '  spread 0')],
    ['width', lines('  unison 2', '  width 0')],
    ['modulator attack', lines('  volume 40', '    modulation shape * -1', 'envelope shape', '  attack 50')],
  ])('booking and cancelling a harder strike leaves the held %s alone', (_, attrs) => {
    const { engine, result } = setup(lines('oscillator body', attrs, '    modulation velocity'));
    expect(result.errors).toEqual([]);
    const play = (midi, velocity, when) => {
      const [v] = voicesOf(engine, engine.noteOn(midi, { velocity, when }));
      expect(v).toBeInstanceOf(SynthVoice);
      return v;
    };
    const held = play(69, 28);
    const later = play(76, 127, 0.09);
    expect(later.slot).not.toBe(held.slot);
    later.cancel();
    expect(play(72, 28).slot).toBe(held.slot);
    expect(ofKind(engine, 'patch').map(c => c[1])).toEqual([held.slot, later.slot]);
  });

  it('retains the inputs to a variable under modulation across live edits, even when clamped', () => {
    const doc = base => lines('variable space = ' + base + ' [0, 100]', '  modulation velocity',
      'oscillator tone', '  unison 2', '  spread space');
    const { engine, result, reparse } = setup(doc(100));
    expect(result.errors).toEqual([]);
    engine.noteOn(60, { velocity: 28 });
    engine.noteOn(64, { velocity: 100 });
    const spreads = () => ofKind(engine, 'patch').map(c => c[2][13]);
    expect(spreads()).toEqual([100, 100]);
    reparse(doc(0));
    expect(spreads().slice(2).map(Math.round)).toEqual([22, 79]);
  });

  it('splits only for inputs that affect patch values outside the note overrides', () => {
    const slots = attrs => {
      const { engine, result } = setup(lines('oscillator body', '  unison 2', ...attrs));
      expect(result.errors).toEqual([]);
      engine.noteOn(60, { velocity: 28 });
      engine.noteOn(60, { velocity: 127 });
      engine.noteOn(72, { velocity: 127 });
      return ofKind(engine, 'on').map(c => c[2]);
    };
    expect(slots(['  attack 40', '    modulation velocity'])).toEqual([0, 0, 0]);
    expect(slots(['  volume 40', '    modulation velocity'])).toEqual([0, 0, 0]);
    expect(slots(['  width 0', '    modulation key'])).toEqual([0, 0, 1]);
    expect(slots(['  spread 0', '    modulation random', 'noise random'])).toEqual([0, 1, 2]);
  });

  it('keeps one-copy oscillators on the synth even with modulated spread and width', () => {
    const doc = lines('oscillator tone', '  unison 1', '  width 10', '    modulation pressure',
      '  spread 0', '    modulation key');
    const { engine, reparse, result } = setup(doc);
    expect(result.errors).toEqual([]);
    const play = midi => voicesOf(engine, engine.noteOn(midi))[0];
    const held = Array.from({ length: SYNTH_MAX_PATCHES + 4 }, (_, i) => play(40 + i));
    expect(held.every(v => v instanceof SynthVoice && v.slot === held[0].slot)).toBe(true);
    // The next attacks after an edit can hear the stereo placement.
    reparse(doc.replace('unison 1', 'unison 2'));
    expect(new Set([held[0].slot, play(80).slot, play(81).slot]).size).toBe(3);
  });

  it('keeps all active strike variants intact when slots are full and reuses a freed slot', () => {
    const { engine } = setup(lines('oscillator body', '  unison 2', '  width 0', '    modulation velocity'));
    const play = velocity => engine.voices.get(engine.voiceOn('a4', 440, { velocity }));
    const busy = Array.from({ length: SYNTH_MAX_PATCHES }, (_, i) => play(i + 1));
    expect(new Set(busy.map(v => v.slot)).size).toBe(SYNTH_MAX_PATCHES);
    expect(play(127)).toBeInstanceOf(Voice);
    expect(ofKind(engine, 'patch')).toHaveLength(SYNTH_MAX_PATCHES);
    end(engine, busy[0].synthId);
    expect(play(127).slot).toBe(busy[0].slot);
  });

  it('the patch builder reads oscillators, filters and routes from the document', () => {
    const doc = lines(
      'oscillator tone', '  wave square', '  detune 7', '  filter soft',
      '  pitch 0', '    modulation vib',
      'lowpass soft', '  frequency 900', '  resonance 3', '    modulation sweep',
      'lfo vib', '  rate 5', '  depth 10',
      'envelope sweep', '  attack 100', '  depth 50',
    );
    const { engine, store } = setup(doc);
    const components = engine._componentsForNote('note_c4', null).components;
    const built = buildPatch({ store, components, scopeKey: 'note_c4', env: { velocity: 127, midi: 60 } });
    const { patch } = built;
    expect(patch.oscillators[0]).toMatchObject({ wave: 'square', detune: 7, filter: { mode: 'lowpass', cutoff: 900, resonance: 3 } });
    expect(patch.modulators.map(m => m.kind)).toEqual(['envelope', 'lfo']);
    expect(patch.routes).toContainEqual(expect.objectContaining({ target: { oscillator: 0, param: 'resonance' } }));
    expect(patch.routes).toContainEqual(expect.objectContaining({ target: { oscillator: 0, param: 'detune' }, unit: 'cents' }));
    expect(() => encodePatch(patch)).not.toThrow();
  });

  it('a band written as low and high reaches the synth as its centre and Q', () => {
    const { engine, store } = setup(lines('oscillator tone', '  wave sawtooth', '  filter voice',
      'bandpass voice', '  low 250', '  high 1000'));
    const components = engine._componentsForNote('note_c4', null).components;
    const { patch } = buildPatch({ store, components, scopeKey: 'note_c4', env: { velocity: 127, midi: 60 } });
    expect(patch.oscillators[0].filter.mode).toBe('bandpass');
    expect(patch.oscillators[0].filter.cutoff).toBeCloseTo(500, 6);
    expect(patch.oscillators[0].filter.resonance).toBeCloseTo(octavesToQ(2), 6);
  });
});

describe('A held pad on the synth engine', () => {
  it('sends the sounding notes a new patch while held, and the old one when let go', () => {
    const doc = lines('variable vib_depth = 0 [0, 60]', 'oscillator a', '  wave sine', '  pitch 0', '    modulation vib',
      'lfo vib', '  rate 5', '  depth vib_depth', 'pad 1', '  variable vib_depth = 40');
    const { engine, store } = setup(doc);
    engine.noteOn(60);
    const sent = () => ofKind(engine, 'patch').length;
    const before = sent();
    store.setHeldScopes(['pad_1']);
    engine.applySnapshot();
    expect(sent()).toBe(before + 1);
    store.setHeldScopes([]);
    engine.applySnapshot();
    expect(sent()).toBe(before + 2);
  });
});
