import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { envelopeOf, balanceGain } from '../src/engine/voice.js';
import { PRESETS } from '../src/presets.js';
import { fakeContext, manualTransport } from './helpers/fake-audio.js';

initializeChordValues();

const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function setup(doc, opts = {}) {
  const store = new InstanceStore();
  const parser = new Parser(SCHEMAS, store);
  const result = parser.parse(doc);
  const ctx = fakeContext();
  const engine = new AudioEngine(ctx, store, opts);
  const transport = manualTransport(ctx);
  engine.setTransport(transport);
  // Re-parse in place, as the app does on every edit
  const reparse = (text) => {
    const r = parser.parse(text);
    engine.applySnapshot();
    return r;
  };
  return { store, ctx, engine, transport, result, reparse };
}

const lines = (...l) => l.join('\n');
const voicesOf = (engine, handle) => handle.voices.map(v => engine.voices.get(v.voiceId)).filter(Boolean);

// ---------------------------------------------------------------------------
// CL-20: an oscillator inherits master's envelope unless it writes its own
// ---------------------------------------------------------------------------

describe('Envelopes: master unless the oscillator sets its own', () => {
  const doc = lines(
    'oscillator plain',
    '  wave sine',
    'oscillator shaped',
    '  wave sine',
    '  attack 300',
    '  release 1200',
    'master',
    '  attack 10',
    '  decay 50',
    '  sustain 80',
    '  release 700',
  );

  it('parses with no errors or warnings', () => {
    const { result } = setup(doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('an oscillator with no envelope lines takes every stage from master', () => {
    const { store } = setup(doc);
    const env = envelopeOf(store, store.getComponent('plain'), null);
    expect(env).toEqual({ attack: 0.01, decay: 0.05, sustain: 0.8, release: 0.7 });
  });

  it('an oscillator that writes a stage uses its own for that stage only', () => {
    const { store } = setup(doc);
    const env = envelopeOf(store, store.getComponent('shaped'), null);
    expect(env).toEqual({ attack: 0.3, decay: 0.05, sustain: 0.8, release: 1.2 });
  });

  it('with no master lines either, the master schema defaults apply', () => {
    const { store } = setup('oscillator a\n  wave sine');
    expect(envelopeOf(store, store.getComponent('a'), null)).toEqual({ attack: 0.1, decay: 0.1, sustain: 1, release: 0.5 });
  });

  it('master attack 10 makes the note reach full level in 10 ms (no hidden 100 ms)', () => {
    const { engine } = setup(doc);
    const handle = engine.noteOn(60);
    const [voice] = voicesOf(engine, handle);
    const plain = voice.oscillators[0].tracker;
    expect(plain.valueAt(0.01)).toBeCloseTo(1);
    expect(plain.valueAt(0.5)).toBeCloseTo(0.8);
    // Only one envelope: the voice stage is velocity x balance, no ramp
    expect(voice.voiceGain.gain.events).toEqual([]);
    expect(voice.voiceGain.gain.value).toBeCloseTo(1);
  });

  it('release lasts as long as the longest oscillator release', () => {
    const { engine } = setup(doc);
    const handle = engine.noteOn(60);
    const [voice] = voicesOf(engine, handle);
    const end = voice.release(1);
    expect(end).toBeCloseTo(1 + 1.2 + 0.05);
    expect(voice.oscillators[0].tracker.valueAt(1.7)).toBeCloseTo(0);
    expect(voice.oscillators[1].tracker.valueAt(1.7)).toBeGreaterThan(0);
  });

  it('new oscillators get no envelope template lines (they inherit)', () => {
    for (const stage of ['attack', 'sustain', 'release']) {
      expect(COMPONENT_SCHEMAS.oscillator.attributes[stage].default).toBeUndefined();
      expect(COMPONENT_SCHEMAS.oscillator.attributes[stage].inherits).toBe('master');
    }
  });
});

// ---------------------------------------------------------------------------
// CL-19: loudness — balance, limiter, voice stealing
// ---------------------------------------------------------------------------

describe('Loudness', () => {
  const chordDoc = (extra = []) => lines('oscillator a', '  wave sine', 'master', '  chord major', ...extra);

  it('balance is on by default: a three-note chord plays each note at 1/sqrt(3)', () => {
    const { engine } = setup(chordDoc());
    const handle = engine.noteOn(60);
    const voices = voicesOf(engine, handle);
    expect(voices).toHaveLength(3);
    for (const v of voices) expect(v.voiceGain.gain.value).toBeCloseTo(1 / Math.sqrt(3));
  });

  it('balance off gives the raw sum', () => {
    const { engine } = setup(chordDoc(['  balance off']));
    const handle = engine.noteOn(60);
    for (const v of voicesOf(engine, handle)) expect(v.voiceGain.gain.value).toBeCloseTo(1);
  });

  it('switching balance while a chord is held glides the held notes', () => {
    const { engine, reparse } = setup(chordDoc());
    const handle = engine.noteOn(60);
    reparse(chordDoc(['  balance off']));
    for (const v of voicesOf(engine, handle)) expect(v.voiceGain.gain.lastTarget).toBeCloseTo(1);
  });

  it('a single note is untouched by balance', () => {
    const { store } = setup('master\n  volume 80');
    expect(balanceGain(store, 1)).toBe(1);
    expect(balanceGain(store, 4)).toBeCloseTo(0.5);
  });

  it('limiter is off unless written; limiter on puts one before the output', () => {
    const off = setup(chordDoc());
    expect(off.engine.busProcessors).toHaveLength(0);
    const on = setup(chordDoc(['  limiter on']));
    expect(on.engine.busProcessors).toHaveLength(1);
    expect(on.engine.busProcessors[0].processor.signature).toBe('limiter');
    expect(on.ctx.nodesOf('compressor')).toHaveLength(1);
  });

  it('the voice cap is 64', () => {
    const { engine } = setup('oscillator a\n  wave sine');
    expect(engine.maxVoices).toBe(64);
  });

  it('released voices are stolen before held ones', () => {
    const { engine, ctx } = setup('oscillator a\n  wave sine', { maxVoices: 2 });
    const held = engine.noteOn(60);
    const released = engine.noteOn(62);
    released.off();
    ctx.currentTime = 0.1;
    engine.noteOn(64);
    expect(engine.voices.has(held.voices[0].voiceId)).toBe(true);
    expect(engine.voices.has(released.voices[0].voiceId)).toBe(false);
  });

  it('with nothing released, the oldest held voice is stolen, with a fade', () => {
    const { engine, ctx } = setup('oscillator a\n  wave sine', { maxVoices: 2 });
    const first = engine.noteOn(60);
    ctx.currentTime = 0.05;
    const second = engine.noteOn(62);
    const victim = engine.voices.get(first.voices[0].voiceId);
    ctx.currentTime = 0.1;
    engine.noteOn(64);
    expect(engine.voices.has(first.voices[0].voiceId)).toBe(false);
    expect(engine.voices.has(second.voices[0].voiceId)).toBe(true);
    expect(victim.outGain.gain.events.some(([k, v]) => k === 'ramp' && v === 0)).toBe(true);
  });

  it('a stolen released voice actually fades (not left ringing)', () => {
    const { engine, ctx } = setup('oscillator a\n  wave sine', { maxVoices: 1 });
    const first = engine.noteOn(60);
    const voice = engine.voices.get(first.voices[0].voiceId);
    first.off();
    ctx.currentTime = 0.1;
    engine.noteOn(62);
    expect(voice.outGain.gain.events.some(([k, v]) => k === 'ramp' && v === 0)).toBe(true);
    expect(voice.oscillators[0].osc.stops.at(-1)).toBeLessThan(0.2);
  });

  it('arp tails shorten when voices run short', () => {
    const doc = lines('oscillator a', '  wave sine', '  release 2000', 'master', '  chord major', '  tempo 120',
      'play', '  mode arp', '  rate 1/8');
    const { engine } = setup(doc, { maxVoices: 4 });
    // Fill three of four voices with held notes (3 >= 0.75 x 4)
    engine.voiceOn('c4', 261, {});
    engine.voiceOn('c4', 261, {});
    engine.voiceOn('c4', 261, {});
    const handle = engine.noteOn(60);
    const voice = engine.voices.get(handle.voices[0].voiceId);
    // step = 1/8 of a 2 s bar = 0.25 s; gate 80% -> released at 0.2, release capped at the step
    expect(voice.endTime).toBeCloseTo(0.2 + 0.25 + 0.05);
  });
});

// ---------------------------------------------------------------------------
// CL-1: notes that stick or keep playing
// ---------------------------------------------------------------------------

describe('Notes that stick', () => {
  const arpWithBass = lines(
    'oscillator lead', '  wave sine', '  plays chord',
    'oscillator low', '  wave sine', '  plays bass',
    'master', '  chord major', '  tempo 120',
    'play', '  mode arp', '  rate 1/16',
    'bass', '  mode root',
  );

  it('an arpeggio held past 16 steps never forgets its held bass note', () => {
    const { engine, ctx, transport } = setup(arpWithBass);
    const handle = engine.noteOn(60);
    const bassId = handle.voices.find(v => engine.voices.get(v.voiceId)?.part === 'bass').voiceId;
    for (let i = 0; i < 40; i++) {
      const e = transport.queue[0];
      ctx.currentTime = e.when - 0.05;
      transport.fireNext();
    }
    expect(handle.voices.some(v => v.voiceId === bassId)).toBe(true);
    expect(handle.voices.length).toBeLessThanOrEqual(17);
    handle.off();
    expect(engine.voices.get(bassId).released).toBe(true);
  });

  it('an arp step scheduled ahead is cancelled at key-up, not played', () => {
    const { engine, ctx, transport } = setup(arpWithBass);
    const handle = engine.noteOn(60);
    ctx.currentTime = transport.queue[0].when - 0.08; // inside the lookahead
    transport.fireNext();
    const future = handle.voices.map(v => engine.voices.get(v.voiceId)).find(v => v && v.startTime > ctx.currentTime);
    expect(future).toBeTruthy();
    handle.off();
    expect(future.released).toBe(true);
    expect(future.outGain.gain.events).toContainEqual(['set', 0, ctx.currentTime]);
    expect(future.oscillators[0].osc.stops.at(-1)).toBeCloseTo(future.startTime);
  });

  it('a step already in the past is skipped, keeping the pattern phase', () => {
    const { engine, ctx, transport } = setup(arpWithBass);
    engine.noteOn(60);
    const step = 0.125; // 1/16 of a 2 s bar
    // A background tab: the timer fires 1 s late
    ctx.currentTime = 1.0;
    const before = engine.voices.size;
    transport.fireNext();
    const started = [...engine.voices.values()].slice(before);
    expect(started).toHaveLength(1);
    expect(started[0].startTime).toBeGreaterThanOrEqual(1.0 - 0.005);
    expect((started[0].startTime / step) % 1).toBeCloseTo(0);
  });

  it('a near-zero arp rate is floored at 30 ms a step', () => {
    const doc = arpWithBass.replace('rate 1/16', 'rate 0.0001');
    const { engine, transport } = setup(doc);
    engine.noteOn(60);
    expect(transport.queue[0].when).toBeGreaterThanOrEqual(0.03 - 1e-9);
  });

  it('a near-zero bass rhythm is floored at 30 ms a step', () => {
    const doc = lines('oscillator low', '  wave sine', '  plays bass', 'bass', '  mode root', '  rhythm 0.0001');
    const { engine, transport } = setup(doc);
    engine.noteOn(60);
    expect(transport.queue[0].when).toBeGreaterThanOrEqual(0.03 - 1e-9);
  });
});

// ---------------------------------------------------------------------------
// CL-6: effects and filters
// ---------------------------------------------------------------------------

describe('Effects and filters', () => {
  const base = lines('oscillator a', '  wave sine', 'lowpass f', '  frequency 800', 'delay d', '  time 300');

  it('adding a master filter keeps held notes connected (permanent bus input)', () => {
    const { engine, reparse } = setup(lines(base, 'master', '  volume 80'));
    const busIn = engine.busIn;
    const handle = engine.noteOn(60);
    const voice = voicesOf(engine, handle)[0];
    expect(reparse(lines(base, 'master', '  volume 80', '  filter f')).errors).toEqual([]);
    expect(engine.busIn).toBe(busIn);
    expect(voice.outGain.connections).toContain(busIn);
    expect(engine.busProcessors.map(p => p.name)).toEqual(['f']);
  });

  it('removing an effect crossfades and tears the old chain down', () => {
    vi.useFakeTimers();
    try {
      const { engine, reparse } = setup(lines(base, 'master', '  effect d'));
      const old = engine.busProcessors[0].processor;
      reparse(lines(base, 'master', '  volume 80'));
      expect(engine.busProcessors).toHaveLength(0);
      expect(old.input.disconnected).toBe(false); // still fading out
      vi.advanceTimersByTime(200);
      expect(old.input.disconnected).toBe(true);
      expect(engine.busIn.connections).not.toContain(old.input);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a filter type edit takes effect (lowpass -> highpass)', () => {
    const { engine, reparse, ctx } = setup(lines(base, 'master', '  filter f'));
    expect(reparse(lines(base.replace('lowpass f', 'highpass f'), 'master', '  filter f'))).toBeTruthy();
    const filters = ctx.nodesOf('biquad');
    expect(filters.at(-1).type).toBe('highpass');
    expect(engine.busProcessors[0].processor.input).toBe(filters.at(-1));
  });

  it('a reverb decay edit regenerates the impulse response in place', () => {
    const doc = (decay) => lines('oscillator a', '  wave sine', 'reverb r', `  decay ${decay}`, 'master', '  effect r');
    const { engine, reparse, ctx } = setup(doc(1500));
    const proc = engine.busProcessors[0].processor;
    reparse(doc(6000));
    expect(engine.busProcessors[0].processor).toBe(proc); // no rebuild
    const convolvers = ctx.nodesOf('convolver');
    expect(convolvers).toHaveLength(2);
    expect(convolvers[1].buffer.length).toBe(6 * ctx.sampleRate);
  });

  it('a distortion amount edit regenerates the curve in place', () => {
    const doc = (amount) => lines('oscillator a', '  wave sine', 'distortion x', `  amount ${amount}`, 'master', '  effect x');
    const { reparse, ctx } = setup(doc(10));
    reparse(doc(80));
    expect(ctx.nodesOf('waveshaper')).toHaveLength(2);
  });

  it('filters start at the schema default: a bare highpass passes everything', () => {
    const doc = lines('oscillator a', '  wave sine', 'highpass h', '  resonance 1', 'bandpass b', '  resonance 1',
      'master', '  filter h');
    const { ctx, engine } = setup(doc);
    expect(ctx.nodesOf('biquad')[0].frequency.value).toBe(20);
    expect(COMPONENT_SCHEMAS.bandpass.attributes.frequency.default).toBe(2000);
    expect(engine.busProcessors[0].processor.input.type).toBe('highpass');
  });

  it('a delay inside a key section rings out after the note ends', () => {
    const doc = lines('oscillator a', '  wave sine', 'master', '  release 100',
      'key q', '  delay echo', '    time 500', '    feedback 50');
    const { engine, result } = setup(doc);
    expect(result.errors).toEqual([]);
    const handle = engine.noteOn(60, { keyScope: 'key_q' });
    const voice = voicesOf(engine, handle)[0];
    // The delay sits after the voice gain
    const delayProc = voice._procs[0];
    expect(voice.voiceGain.connections).toContain(delayProc.input);
    expect(delayProc.output.connections).toContain(voice.outGain);
    const end = voice.release(1);
    // 50% feedback: 10 repeats to -60 dB, 0.5 s apart
    expect(end).toBeCloseTo(1 + 0.1 + 0.5 * 11 + 0.05);
  });

  it('noise modulation starts each voice at a random point in its loop', () => {
    const doc = lines('oscillator a', '  wave sine', '  pitch 0', '    modulation drift', 'noise drift', '  rate 1');
    const { engine, ctx } = setup(doc);
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    engine.noteOn(60);
    spy.mockRestore();
    const [src] = ctx.nodesOf('buffer');
    expect(src.starts[0][1]).toBeCloseTo(src.buffer.duration * 0.5);
  });

  it('the noise loop is seamless', async () => {
    const { getSharedNoiseBuffer } = await import('../src/engine/noise.js');
    const ctx = fakeContext({ sampleRate: 8000 });
    const data = getSharedNoiseBuffer(ctx).getChannelData(0);
    expect(Math.abs(data[data.length - 1] - data[0])).toBeLessThan(0.01);
  });

  it('tremolo scales the enveloped level through its own gain stage', () => {
    const doc = lines('oscillator a', '  wave sine', '  volume 50', '    modulation trem', 'lfo trem', '  depth 20');
    const { engine, ctx } = setup(doc);
    const handle = engine.noteOn(60);
    const voice = voicesOf(engine, handle)[0];
    const envParam = voice.oscillators[0].tracker.param;
    const depthGain = ctx.nodesOf('gain').find(g => g.connections.some(c => c && c.name === 'gain' && c !== envParam));
    const target = depthGain.connections[0];
    expect(target).not.toBe(envParam);
    // ... and that stage comes after the envelope
    const envNode = ctx.nodesOf('gain').find(g => g.gain === envParam);
    const trem = envNode.connections[0];
    expect(trem.gain).toBe(target);
    expect(target.value).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// CL-7: held notes follow typed numbers
// ---------------------------------------------------------------------------

describe('Held notes follow typed numbers', () => {
  const doc = (volume, rate) => lines(
    'oscillator a', '  wave sine', `  volume ${volume}`, '  pitch 0', '    modulation vib',
    'lfo vib', `  rate ${rate}`, '  depth 10',
  );

  it('volume 40 -> 80 moves a held note', () => {
    const { engine, reparse } = setup(doc(40, 5));
    const handle = engine.noteOn(60);
    const voice = voicesOf(engine, handle)[0];
    const level = voice._liveOscs[0].levelGain.gain;
    expect(level.value).toBeCloseTo(0.4);
    reparse(doc(80, 5));
    expect(level.events.at(-1)).toEqual(['target', 0.8, 0, 0.02]);
  });

  it('an LFO rate 5 -> 9 moves a held note', () => {
    const { engine, reparse, ctx } = setup(doc(40, 5));
    engine.noteOn(60);
    const lfo = ctx.nodesOf('oscillator')[1];
    expect(lfo.frequency.value).toBe(5);
    reparse(doc(40, 9));
    expect(lfo.frequency.events.at(-1)[1]).toBe(9);
  });

  it('a held key section\'s typed pitch moves held notes', () => {
    const d = (p) => lines('oscillator a', '  wave sine', 'key f', `  pitch ${p}`);
    const { engine, reparse } = setup(d(100));
    const handle = engine.noteOn(60, { keyScope: 'key_f' });
    const osc = voicesOf(engine, handle)[0]._liveOscs[0].osc;
    expect(osc.detune.value).toBe(100);
    reparse(d(200));
    expect(osc.detune.lastTarget).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// CL-21: filter sweeps
// ---------------------------------------------------------------------------

describe('Filter sweeps', () => {
  it('modulation on the master filter cutoff drives the filter', () => {
    const doc = lines('oscillator a', '  wave sine', 'lfo breath', '  rate 0.2', '  depth 40',
      'lowpass haze', '  frequency 1400', '    modulation breath', 'master', '  filter haze');
    const { engine, ctx, result } = setup(doc);
    expect(result.errors).toEqual([]);
    const filter = engine.busProcessors[0].processor.input;
    const depth = ctx.nodesOf('gain').find(g => g.connections.includes(filter.frequency));
    expect(depth).toBeTruthy();
    expect(depth.gain.value).toBeCloseTo(0.4 * 1400); // 40% of the cutoff
    const lfo = ctx.nodesOf('oscillator').find(o => o.connections.includes(depth));
    expect(lfo.frequency.value).toBeCloseTo(0.2);
    expect(lfo.starts).toHaveLength(1);
  });

  it('changing the cutoff keeps the sweep proportional', () => {
    const doc = (f) => lines('oscillator a', '  wave sine', 'lfo breath', '  depth 40',
      'lowpass haze', `  frequency ${f}`, '    modulation breath', 'master', '  filter haze');
    const { engine, ctx, reparse } = setup(doc(1000));
    const filter = engine.busProcessors[0].processor.input;
    reparse(doc(2000));
    expect(engine.busProcessors[0].processor.input).toBe(filter);
    const depth = ctx.nodesOf('gain').find(g => g.connections.includes(filter.frequency));
    expect(depth.gain.lastTarget).toBeCloseTo(800);
  });

  it('adding a modulation line rewires the master filter', () => {
    const plain = lines('oscillator a', '  wave sine', 'lfo breath', '  depth 40',
      'lowpass haze', '  frequency 1000', 'master', '  filter haze');
    const { engine, reparse } = setup(plain);
    const changed = plain.replace('  frequency 1000', '  frequency 1000\n    modulation breath');
    reparse(changed);
    expect(engine.busProcessors[0].processor.modulators).toHaveLength(1);
  });

  it('a filter under an oscillator gives every note its own, swept by an envelope', () => {
    const doc = lines(
      'oscillator a', '  wave sawtooth', '  filter warm',
      'lowpass warm', '  frequency 400', '    modulation sweep',
      'envelope sweep', '  attack 5', '  decay 300', '  sustain 20', '  depth 300',
      'master', '  chord major',
    );
    const { engine, ctx, result } = setup(doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(engine.busProcessors).toHaveLength(0);
    const handle = engine.noteOn(60);
    const filters = ctx.nodesOf('biquad');
    expect(filters).toHaveLength(3); // one per chord note
    expect(filters[0].frequency.value).toBe(400);
    const voice = voicesOf(engine, handle)[0];
    const osc = voice.oscillators[0].osc;
    expect(osc.connections).toContain(filters[0]);
    // The envelope shape starts at the note and is released with it
    const shapes = ctx.nodesOf('constant').filter(n => n !== engine.bendSource && n !== engine.bendPosition && n !== engine.pressureNode);
    expect(shapes).toHaveLength(3);
    expect(shapes[0].starts[0][0]).toBe(0);
    voice.release(1);
    expect(shapes[0].offset.events.some(([k, v, t]) => k === 'ramp' && v === 0 && t > 1)).toBe(true);
  });

  it('master envelope lines take modulation, read as each note starts', () => {
    for (const stage of ['attack', 'decay', 'sustain', 'release']) {
      expect(TRIGGER_SCHEMAS.master.attributes[stage].acceptsModulation).toBeTruthy();
      expect(TRIGGER_SCHEMAS.master.attributes[stage].modulationTiming).toBe('note');
    }
    expect(TRIGGER_SCHEMAS.master.attributes.volume.modulationTiming).toBe('live');
  });

  it('limits master tremolo peaks and removes the right input on a swap', () => {
    vi.useFakeTimers();
    try {
      const doc = lines('oscillator a', 'lfo wob', '  rate 2', '  depth 100',
        'master', '  volume 80', '    modulation wob', '  limiter on');
      const { engine, reparse } = setup(doc);
      const { tremolo } = engine._chain;
      const limiter = engine.busProcessors[0].processor;
      expect(engine.busIn.connections).toContain(tremolo);
      expect(tremolo.connections).toContain(limiter.input);
      expect(limiter.output.connections).toContain(engine._chain.out);
      reparse('oscillator a');
      vi.advanceTimersByTime(500);
      expect(engine.busIn.connections).toEqual([engine._chain.out]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('modulation on master volume is a tremolo on the output', () => {
    const doc = lines('oscillator a', '  wave sine', 'lfo wob', '  rate 4', '  depth 30',
      'master', '  volume 80', '    modulation wob');
    const { engine } = setup(doc);
    expect(engine._chain.tremolo).toBeTruthy();
    expect(engine._chain.modulators).toHaveLength(1);
  });
});

describe('Starters', () => {
  for (const preset of PRESETS) {
    it(`"${preset.name}" builds and plays a chord on the engine`, () => {
      const { engine, result } = setup(preset.doc);
      expect(result.errors).toEqual([]);
      const handle = engine.noteOn(60, { keyScope: null });
      expect(handle.voices.length).toBeGreaterThan(0);
      handle.off();
    });
  }

  it('Drift stays inside the schema ranges', () => {
    const drift = PRESETS.find(p => p.name === 'Drift');
    const store = new InstanceStore();
    new Parser(SCHEMAS, store).parse(drift.doc);
    const depth = store.getComponent('breath').attributes.depth.value;
    expect(depth).toBeLessThanOrEqual(COMPONENT_SCHEMAS.lfo.attributes.depth.max);
    expect(store.getTriggerAttribute('master', 'release')).toBeLessThanOrEqual(TRIGGER_SCHEMAS.master.attributes.release.max);
  });
});

describe('Master references', () => {
  it('a master filter declared after master still applies', () => {
    const doc = lines('oscillator a', '  wave sine', 'master', '  filter tone', 'lowpass tone', '  frequency 900');
    const { engine } = setup(doc);
    expect(engine.busProcessors.map(p => p.name)).toEqual(['tone']);
  });
});

describe('Emergency silence', () => {
  it('cuts the tail, cancels future strums and leaves the same output ready for a new chord', () => {
    const { engine, ctx, result } = setup(lines(
      'master', '  chord major', '  release 3000', '  effect echo',
      'oscillator keytone', '  wave sine', 'delay echo', '  time 300', '  feedback 60',
      'play', '  mode strum', '  strum 100'));
    expect(result.errors).toEqual([]);
    const output = engine.masterGain;
    const bus = engine.busIn;
    const echo = engine.busProcessors[0].processor;
    const held = engine.noteOn(60);
    const [first, ...future] = voicesOf(engine, held);
    expect(future).toHaveLength(2);
    engine.setBend(1);
    ctx.currentTime = 0.01;
    engine.panic();
    expect(first.endTime).toBeLessThan(0.03);
    for (const voice of future) expect(voice.outGain.gain.lastTarget).toBe(0);
    expect(engine.bendSource.offset.lastTarget).toBe(0);
    expect(engine.voices.size).toBe(0);
    expect(engine.handles.size).toBe(0);
    expect(engine.masterGain).toBe(output);
    expect(engine.busProcessors[0].processor).not.toBe(echo);
    expect(engine.busIn).not.toBe(bus);
    const fresh = engine.noteOn(60);
    held.off();
    expect(voicesOf(engine, fresh)[0].outGain.connections).toContain(engine.busIn);
    expect(fresh.stopped).toBe(false);
  });

  it('removes repeating arp events, including any scheduled by a previous tick', () => {
    const { engine, transport } = setup(lines(
      'master', '  chord major', 'oscillator tone', 'play', '  mode arp', '  rate 1/8'));
    const held = engine.noteOn(60);
    transport.fireNext();
    expect(transport.queue.length).toBeGreaterThan(0);
    engine.panic();
    expect(held.stopped).toBe(true);
    expect(transport.queue).toHaveLength(0);
    expect(engine.voices.size).toBe(0);
  });
});

describe('Silencing a single controller channel', () => {
  it('withdraws strums and long releases without touching the other player or the loop', () => {
    const { ctx, engine, result } = setup(lines(
      'master', '  chord major', '  release 2000', 'play', '  mode strum', '  strum 80', 'oscillator main',
    ));
    expect(result.errors).toEqual([]);
    const chord = engine.noteOn(60, { source: 'one' });
    const other = engine.noteOn(60, { source: 'two' });
    const loop = engine.voiceOn('e4', 330);
    const bus = engine.busIn;
    ctx.currentTime = 0.01;
    chord.off();
    const notes = voicesOf(engine, chord);
    expect(notes.some(v => v.startTime > ctx.currentTime)).toBe(true);
    engine.cutSource('one');
    expect(notes.every(v => v.endTime < 0.04)).toBe(true);
    expect(voicesOf(engine, other).every(v => !v.released)).toBe(true);
    expect(engine.voices.get(loop).released).toBe(false);
    expect(engine.busIn).toBe(bus);
  });
});
