import { describe, it, expect } from 'vitest';
import { Synth, encodePatch, kernel } from '../src/engine/dsp/kernel.js';
import { EnvelopeTracker, scheduleADS } from '../src/engine/envelopes.js';
import { deltaFor } from '../src/engine/modulation.js';
import { fakeParam } from './helpers/fake-audio.js';

const SR = 48000;
const SQUARE = 1 / 1.179; // the square's level, matched to the browser's

function render(synth, n) {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  synth.render(l, r);
  return { l, r };
}

const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Rising zero crossings per second */
function pitch(x) {
  const ups = [];
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1] <= 0 && x[i] > 0) ups.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  }
  return (ups.length - 1) / ((ups.at(-1) - ups[0]) / SR);
}

const square = (extra = {}) => ({
  wave: 'square', volume: 100,
  envelope: { attack: 0.1, decay: 0.2, sustain: 0.4, release: 0.1 },
  ...extra,
});

describe('the Rust synth', () => {
  it('draws the envelope the JS engine schedules', () => {
    const synth = new Synth(SR);
    const osc = square();
    synth.setPatch({ oscillators: [osc] });
    synth.noteOn(1, 100, { frame: 0 });
    const { l } = render(synth, SR * 0.5);
    // The JS engine's envelope for the same note, as envelopes.js tracks it
    const tracker = new EnvelopeTracker(fakeParam(0));
    scheduleADS(tracker, { ...osc.envelope, peak: 1 }, 0);
    for (const t of [0.05, 0.1, 0.2, 0.3, 0.45]) {
      const i = Math.round(t * SR);
      // the square's level over a cycle (100 Hz = 480 samples) around t
      const level = peak(l.subarray(i - 240, i + 240)) / SQUARE;
      expect(level).toBeCloseTo(tracker.valueAt(t), 1);
    }
  });

  it('a released note rings for its release, ends, and says so', () => {
    const synth = new Synth(SR);
    synth.setPatch({ oscillators: [square()] });
    synth.noteOn(42, 100, { frame: 0 });
    render(synth, SR * 0.5);
    synth.noteOff(42);
    render(synth, SR * 0.05);
    expect(synth.active).toBe(1);
    expect(synth.takeEnded()).toEqual([]);
    render(synth, SR * 0.06);
    expect(synth.active).toBe(0);
    expect(synth.takeEnded()).toEqual([42]);
  });

  it('reaps a note after one of its oscillators is removed, leaving other slots alone', () => {
    const synth = new Synth(SR);
    const pair = { oscillators: [square(), square()] };
    synth.setPatch(pair, 0);
    synth.setPatch(pair, 1);
    synth.noteOn(1, 100, { slot: 0 });
    synth.noteOn(2, 100, { slot: 1 });
    render(synth, 19200);
    synth.setPatch({ oscillators: [square()] }, 0);
    synth.noteOff(1);
    const { l } = render(synth, 6000);
    expect(synth.takeEnded()).toEqual([1]);
    expect(synth.active).toBe(1);
    expect(peak(l.subarray(5000))).toBeCloseTo(2 * 0.4 * SQUARE, 2);
    synth.noteOff(2);
    render(synth, 6000);
    expect(synth.takeEnded()).toEqual([2]);
    expect(synth.active).toBe(0);
    synth.free();
  });

  it('moves controls by the same units as the JS engine', () => {
    // An lfo (square, so it holds still for half a cycle) of depth 30 on
    // detune, in cents, amount 2: up 60 cents
    const synth = new Synth(SR);
    synth.setPatch({
      oscillators: [{ wave: 'sine', envelope: { sustain: 1 } }],
      modulators: [{ kind: 'lfo', wave: 'square', rate: 1, depth: 30 }],
      routes: [{ source: 0, target: { oscillator: 0, param: 'detune' }, unit: 'cents', amount: 2 }],
    });
    synth.noteOn(1, 440, { frame: 0 });
    const { l } = render(synth, SR / 2);
    const cents = deltaFor('cents', 30 * 2, 0);
    expect(pitch(l.subarray(4800, 19200))).toBeCloseTo(440 * 2 ** (cents / 1200), 0);

    // velocity (depth 100) on volume, as a percentage of 1, amount 0.5:
    // a velocity-127 note at 1.5 times the level
    const tremolo = new Synth(SR);
    tremolo.setPatch({
      oscillators: [{ wave: 'sine', envelope: { sustain: 1 } }],
      modulators: [{ kind: 'velocity' }],
      routes: [{ source: 0, target: { oscillator: 0, param: 'volume' }, unit: 'percentage', amount: 0.5 }],
    });
    tremolo.noteOn(1, 440, { velocity: 127, frame: 0 });
    const t = render(tremolo, 9600).l;
    expect(peak(t.subarray(4800))).toBeCloseTo(1 + deltaFor('percentage', 100 * 0.5, 1), 2);
  });

  it('applies poly pressure received before a scheduled strike from its first control step', () => {
    const synth = new Synth(SR, 37);
    synth.setPatch({
      oscillators: [{ wave: 'sine', volume: 100 }],
      modulators: [{ kind: 'pressure' }],
      routes: [{ source: 0, target: { oscillator: 0, param: 'volume' }, unit: 'percentage', amount: -1 }],
    });
    synth.noteOn(42, 440, { frame: 257 });
    synth.setNotePressure(42, 0.6);
    const { l } = render(synth, 4800);
    expect(peak(l.subarray(0, 257))).toBe(0);
    expect(peak(l.subarray(2400))).toBeCloseTo(0.4, 3);
    synth.free();
  });

  it('spreads unison copies as voice.js does: cents apart, panned across', () => {
    const synth = new Synth(SR);
    synth.setPatch({ oscillators: [{ wave: 'sine', unison: 2, spread: 100, width: 100, envelope: { sustain: 1 } }] });
    synth.noteOn(1, 440, { frame: 0 });
    const { l, r } = render(synth, SR / 2);
    // voice.js: each copy at place x spread / 2 cents, place -1 for the lowest
    expect(pitch(l.subarray(4800))).toBeCloseTo(440 * 2 ** (-50 / 1200), 0);
    expect(pitch(r.subarray(4800))).toBeCloseTo(440 * 2 ** (50 / 1200), 0);
  });

  it('a filter route in frequency units doubles the cutoff at velocity 127', () => {
    const base = { wave: 'sawtooth', envelope: { sustain: 1 } };
    const a = new Synth(SR);
    a.setPatch({
      oscillators: [{ ...base, filter: { mode: 'lowpass', cutoff: 600 } }],
      modulators: [{ kind: 'velocity' }],
      routes: [{ source: 0, target: { oscillator: 0, param: 'cutoff' }, unit: 'frequency', amount: 1 }],
    });
    a.noteOn(1, 110, { velocity: 127, frame: 0 });
    const b = new Synth(SR);
    b.setPatch({ oscillators: [{ ...base, filter: { mode: 'lowpass', cutoff: 1200 } }] });
    b.noteOn(1, 110, { velocity: 127, frame: 0 });
    const la = render(a, 9600).l;
    const lb = render(b, 9600).l;
    for (let i = 4800; i < 9600; i += 7) expect(la[i]).toBeCloseTo(lb[i], 3);
  });

  it('plays many notes at once and steals none below its pool', () => {
    const synth = new Synth(SR);
    synth.setPatch({ oscillators: [square({ envelope: { attack: 0.01, decay: 0.01, sustain: 0.5, release: 0.01 } })] });
    for (let id = 0; id < 32; id++) synth.noteOn(id, 100 + id * 7, { gain: 0.02, frame: id * 10 });
    render(synth, 4800);
    expect(synth.active).toBe(32);
    expect(synth.takeEnded()).toEqual([]);
    for (let id = 0; id < 32; id++) synth.noteOff(id);
    render(synth, 4800);
    expect(synth.active).toBe(0);
    expect(synth.takeEnded().sort((x, y) => x - y)).toEqual([...Array(32).keys()]);
  });

  it('refuses a patch it cannot read', () => {
    const synth = new Synth(SR);
    expect(() => synth.setPatch({ oscillators: [], modulators: [{ kind: 'wobble' }] })).toThrow();
    expect(() => synth.setPatch({ oscillators: [square()], routes: [{ source: 3, target: { oscillator: 0, param: 'detune' } }] })).toThrow();
    expect(encodePatch({ oscillators: [square()] }).length).toBe(8 + 16);
  });

  it('gives its memory back', () => {
    const cycle = () => {
      const s = new Synth(SR);
      s.setPatch({ oscillators: [square()] });
      s.noteOn(1, 100, { frame: 0 });
      render(s, 256);
      s.free();
    };
    for (let i = 0; i < 5; i++) cycle();
    const before = kernel().memory.buffer.byteLength;
    for (let i = 0; i < 200; i++) cycle();
    expect(kernel().memory.buffer.byteLength).toBe(before);
  });
});
