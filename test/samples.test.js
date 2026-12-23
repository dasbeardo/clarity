/**
 * Samples (CL-42): a sound file dropped on the page plays as an
 * instrument. The recording is kept in the browser and named in the text
 * by a fingerprint; pitch is playback speed, as on tape.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { buildPatch } from '../src/engine/synth-patch.js';
import { encodePatch } from '../src/engine/dsp/patch-format.js';
import { Synth } from '../src/engine/dsp/kernel.js';
import { _markLoaded, _setChosen } from '../src/engine/dsp/next.js';
import {
  parseFileValue, fileValue, sampleNameFor, sampleBlock, fingerprint, findSample, sliceOf,
  addDecoded, clearDecoded, missingSamples, usesSamples, isAudioFile, SAMPLE_ROOT_HZ,
} from '../src/engine/samples.js';
import { fakeContext, manualTransport, installFakeWorklet } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };
const lines = (...l) => l.join('\n');
const SR = 48000;

/** A sine recording at `hz`, `seconds` long */
const sine = (hz, seconds, rate = SR) => Float32Array.from({ length: Math.round(seconds * rate) },
  (_, i) => Math.sin(2 * Math.PI * hz * i / rate));

/** Rising zero crossings per second */
function pitchOf(x) {
  const ups = [];
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1] <= 0 && x[i] > 0) ups.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  }
  return (ups.length - 1) / ((ups[ups.length - 1] - ups[0]) / SR);
}

function parse(doc) {
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  return { store, result: parser.parse(doc) };
}

const BELL = lines('sample bell', '  file bell.wav #3f9a2c1e', '  root c3', '  start 100', '  end 600', '  repeat on', '  volume 70');

beforeEach(() => clearDecoded());

describe('The file line', () => {
  it('reads a name and a fingerprint, or a name alone', () => {
    expect(parseFileValue('bell.wav #3f9a2c1e')).toEqual({ name: 'bell.wav', id: '3f9a2c1e' });
    expect(parseFileValue('My Bell 2.wav #ABCDEF12')).toEqual({ name: 'My Bell 2.wav', id: 'abcdef12' });
    expect(parseFileValue('bell.wav')).toEqual({ name: 'bell.wav', id: null });
    expect(fileValue('bell.wav', '3f9a2c1e')).toBe('bell.wav #3f9a2c1e');
  });

  it('a fingerprint is the same for the same bytes and differs for others', async () => {
    const a = await fingerprint(new Uint8Array([1, 2, 3]));
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(await fingerprint(new Uint8Array([1, 2, 3]))).toBe(a);
    expect(await fingerprint(new Uint8Array([1, 2, 4]))).not.toBe(a);
  });

  it('finds a recording by fingerprint, else by name', () => {
    addDecoded('3f9a2c1e', 'bell.wav', sine(300, 0.1));
    expect(findSample('bell.wav #3f9a2c1e')?.id).toBe('3f9a2c1e');
    expect(findSample('anything.wav #3f9a2c1e')?.id).toBe('3f9a2c1e'); // renamed, same sound
    expect(findSample('bell.wav')?.id).toBe('3f9a2c1e');
    expect(findSample('bell.wav #00000000')).toBeNull();
  });

  it('says which sounds a document names that this browser hasn\'t got', () => {
    const doc = lines(BELL, '', 'sample gong', '  file gong.aif #11223344', '', 'oscillator tone', '  file nothing');
    expect(usesSamples(doc)).toBe(true);
    expect(missingSamples(doc)).toEqual(['bell.wav #3f9a2c1e', 'gong.aif #11223344']);
    addDecoded('3f9a2c1e', 'bell.wav', sine(300, 0.1));
    expect(missingSamples(doc)).toEqual(['gong.aif #11223344']);
    expect(usesSamples('oscillator tone\n  wave sine')).toBe(false);
  });

  it('knows a sound file from an instrument file', () => {
    expect(isAudioFile({ name: 'bell.wav', type: '' })).toBe(true);
    expect(isAudioFile({ name: 'x', type: 'audio/mpeg' })).toBe(true);
    expect(isAudioFile({ name: 'song.mix', type: 'text/plain' })).toBe(false);
  });
});

describe('A dropped file becomes a sample block', () => {
  it('named from the file, unique, and parsing clean', () => {
    expect(sampleNameFor('Bell Hit 2.wav')).toBe('bell_hit_2');
    expect(sampleNameFor('808.wav')).toBe('s_808');
    expect(sampleNameFor('bell.wav', n => n === 'bell')).toBe('bell_2');
    const { result, store } = parse(sampleBlock('bell', 'bell.wav', '3f9a2c1e').join('\n'));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(store.getComponent('bell').type).toBe('sample');
  });
});

describe('The language', () => {
  it('a sample sounds with the oscillators, and takes their lines', () => {
    const { result, store } = parse(lines(BELL, '  octave 1', '  attack 5', '  unison 2'));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(Object.keys(store.components.global.oscillators)).toEqual(['bell']);
  });

  it('a root must be a note', () => {
    const { result } = parse(lines('sample bell', '  file bell.wav', '  root high'));
    expect(result.errors[0].message).toMatch(/a note such as c4/);
  });
});

describe('The synth engine', () => {
  let uninstall;
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    uninstall = installFakeWorklet();
  });
  afterEach(() => {
    uninstall();
    _setChosen('new');
  });

  it('builds the cut, the repeat and the root (as cents) into the patch', () => {
    const { store } = parse(BELL);
    const built = buildPatch({ store, components: store.components.global, scopeKey: null });
    const [osc] = built.patch.oscillators;
    expect(osc.sample).toEqual({ file: 'bell.wav #3f9a2c1e', start: 100, end: 600, loop: true });
    expect(osc.detune).toBe(1200); // root c3: an octave up from c4 plays it as recorded
    const data = encodePatch({ ...built.patch, oscillators: [{ ...osc, sample: { ...osc.sample, slot: 5 } }] });
    expect([data[8 + 14], data[8 + 15]]).toEqual([6, 3]);
    // A wave oscillator: no sample flag, and field 14 is its pulse duty
    const wave = encodePatch({ oscillators: [{ wave: 'sine' }] });
    expect([wave[8 + 14], wave[8 + 15]]).toEqual([50, 0]);
  });

  it('loads the recording into a sample slot once, before the patch that plays it', () => {
    _setChosen('synth');
    const store = new InstanceStore();
    const parser = new Parser(SCHEMAS, store);
    parser.parse(BELL);
    const ctx = fakeContext();
    _markLoaded(ctx);
    const engine = new AudioEngine(ctx, store);
    engine.setTransport(manualTransport(ctx));
    engine.applySnapshot();
    addDecoded('3f9a2c1e', 'bell.wav', sine(300, 1));
    engine.noteOn(60, { velocity: 100 });
    engine.noteOn(62, { velocity: 100 });
    const host = engine._synthHost;
    host.flush();
    const sent = host.node.port.messages.flat();
    const samples = sent.filter(c => c[0] === 'sample');
    expect(samples).toHaveLength(1);
    const [, slot, data, rate] = samples[0];
    expect(rate).toBe(SR);
    expect(data.length).toBe(SR / 2); // 100 ms to 600 ms
    expect(sent.findIndex(c => c[0] === 'sample')).toBeLessThan(sent.findIndex(c => c[0] === 'patch'));
    const patch = sent.find(c => c[0] === 'patch')[2];
    expect(patch[8 + 14]).toBe(slot + 1);
  });

  it('a sound this browser hasn\'t got is a sample with no slot (silent), not a sine', () => {
    const { store } = parse(BELL);
    const built = buildPatch({ store, components: store.components.global, scopeKey: null });
    expect(built.patch.oscillators[0].sample).toBeTruthy();
    const data = encodePatch(built.patch);
    expect([data[8 + 14], data[8 + 15]]).toEqual([0, 3]);
  });
});

describe('The Rust synth plays it', () => {
  it('at its recorded pitch on the root, and faster an octave up', () => {
    const play = (freq) => {
      const synth = new Synth(SR, 1);
      synth.setSample(0, sine(300, 1, 44100), 44100);
      synth.setPatch({
        oscillators: [{ wave: 'sine', volume: 100, envelope: { attack: 0, decay: 0, sustain: 1, release: 0.01 }, sample: { slot: 0, loop: false } }],
      });
      synth.noteOn(1, freq);
      const l = new Float32Array(SR / 2);
      const r = new Float32Array(SR / 2);
      synth.render(l, r);
      synth.free();
      return l;
    };
    expect(pitchOf(play(SAMPLE_ROOT_HZ).subarray(1000, 20000))).toBeCloseTo(300, 0);
    expect(pitchOf(play(SAMPLE_ROOT_HZ * 2).subarray(1000, 20000))).toBeCloseTo(600, 0);
  });

  it('cuts where start and end say', () => {
    const entry = addDecoded('aa', 'x.wav', Float32Array.from({ length: SR }, (_, i) => i));
    const part = sliceOf(entry, 250, 500);
    expect(part.length).toBe(SR / 4);
    expect(part[0]).toBe(SR / 4);
    expect(sliceOf(entry, 0, 0).length).toBe(SR); // end 0: to the end
    expect(sliceOf(entry, 900, 99999).length).toBe(SR / 10);
  });
});

describe('The classic engine', () => {
  let uninstall;
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    uninstall = installFakeWorklet();
  });
  afterEach(() => {
    uninstall();
    _setChosen('new');
  });

  it('plays the recording from a buffer, its speed the pitch, held in a silent tail once played', () => {
    _setChosen('classic');
    const store = new InstanceStore();
    new Parser(SCHEMAS, store).parse(lines('sample bell', '  file bell.wav #3f9a2c1e', '  root c4'));
    const ctx = fakeContext();
    const engine = new AudioEngine(ctx, store);
    engine.setTransport(manualTransport(ctx));
    engine.applySnapshot();
    addDecoded('3f9a2c1e', 'bell.wav', sine(300, 0.5));
    engine.noteOn(72, { velocity: 100 }); // c5
    const [source] = ctx.nodesOf('buffer').filter(n => n.buffer && n.buffer.length > 1000);
    expect(source).toBeTruthy();
    expect(ctx.nodesOf('oscillator')).toHaveLength(0);
    expect(source.playbackRate.value).toBeCloseTo(2, 5);
    expect(source.loop).toBe(true);
    expect(source.loopStart).toBeCloseTo(0.5, 5); // played once, then the tail
    expect(source.buffer.length).toBe(SR / 2 + 128);
  });
});
