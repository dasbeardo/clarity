import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Limiter } from '../src/engine/dsp/kernel.js';

const SR = 48000;

function noise(n, seed = 7) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = (seed / 2147483647) * 2 - 1;
  }
  return out;
}

describe('the limiter', () => {
  const CEILING = Math.pow(10, -1 / 20);
  // The whole of a signal through the limiter, with its tail
  const limit = (left, right, rate = SR, ceiling = CEILING) => {
    const limiter = new Limiter(rate);
    const n = left.length + limiter.latency;
    const pad = a => { const b = new Float32Array(n); b.set(a); return b; };
    const out = [new Float32Array(n), new Float32Array(n)];
    limiter.process(pad(left), right ? pad(right) : null, out[0], out[1], ceiling);
    const { latency } = limiter;
    limiter.free();
    return { out, latency };
  };
  const peakOf = a => a.reduce((p, v) => Math.max(p, Math.abs(v)), 0);

  it.each([8000, 44100, 48000, 96000, 192000])('looks 5 ms ahead at %i Hz', rate => {
    const limiter = new Limiter(rate);
    expect(limiter.latency).toBe(Math.round(rate * 0.005));
    limiter.free();
  });

  it('passes anything under the ceiling exactly, late by its lookahead', () => {
    const x = noise(4800).map(v => v * 0.89);
    const { out, latency } = limit(x, x.map(v => -v));
    for (let i = 0; i < x.length; i++) {
      expect(out[0][i + latency]).toBe(x[i]);
      expect(out[1][i + latency]).toBe(-x[i]);
    }
    expect(peakOf(out[0].subarray(0, latency))).toBe(0);
  });

  it('preserves stereo timing and gain across irregular render calls', () => {
    const left = noise(4105).map(x => x * 2.2);
    const right = noise(4105, 89).map(x => x * 4);
    const ref = limit(left, right);
    const limiter = new Limiter(SR);
    const a = new Float32Array(left.length);
    const b = new Float32Array(right.length);
    for (let pos = 0, i = 0; pos < left.length; i++) {
      const end = pos + [1, 127, 66, 331, 512][i % 5];
      limiter.process(left.subarray(pos, end), right.subarray(pos, end),
        a.subarray(pos, end), b.subarray(pos, end), CEILING);
      pos = end;
    }
    expect(a).toEqual(ref.out[0].subarray(0, a.length));
    expect(b).toEqual(ref.out[1].subarray(0, b.length));
    expect(() => limiter.process(a, b.subarray(1), a, b, CEILING)).toThrow(RangeError);
    limiter.free();
  });

  it('lets no sample over the ceiling, whatever it is given', () => {
    const n = 48000;
    const loud = noise(n, 11).map((v, i) => v * (i % 4800 < 2400 ? 12 : 0.3)); // bursts 21 dB over
    const clicks = new Float32Array(n);
    for (let i = 0; i < n; i += 997) clicks[i] = i % 2 ? 40 : -40; // single samples 32 dB over
    const square = Float32Array.from({ length: n }, (_, i) => (Math.floor(i / 437) % 2 ? 3 : -3));
    const bass = Float32Array.from({ length: n }, (_, i) => 4 * Math.sin(2 * Math.PI * 41 * i / SR));
    const bad = Float32Array.from(loud);
    for (let i = 100; i < n; i += 1500) bad[i] = [NaN, Infinity, -Infinity][i % 3];
    for (const signal of [loud, clicks, square, bass, bad]) {
      const { out } = limit(signal, signal.map(v => -v * 0.5));
      expect(out[0].every(Number.isFinite) && out[1].every(Number.isFinite)).toBe(true);
      expect(peakOf(out[0])).toBeLessThanOrEqual(CEILING);
      expect(peakOf(out[1])).toBeLessThanOrEqual(CEILING);
    }
    // and it uses the room it has: a sustained loud note sits at the ceiling
    expect(peakOf(limit(bass, null).out[0])).toBeGreaterThan(CEILING * 0.98);
  });

  it('turns both sides down together, so a loud left does not shift the picture', () => {
    const left = Float32Array.from({ length: 9600 }, (_, i) => 3 * Math.sin(2 * Math.PI * 220 * i / SR));
    const right = left.map(v => v * 0.25);
    const { out } = limit(left, right);
    for (let i = 4800; i < 9600; i += 7) expect(out[1][i]).toBeCloseTo(out[0][i] * 0.25, 5);
  });

  it('comes down in a ramp before a peak, not a step at it', () => {
    const x = new Float32Array(4800).fill(0.5);
    x[2400] = 8;
    const { out, latency } = limit(x, null);
    // the steady part either side of the peak shows the gain alone
    let step = 0;
    for (let i = latency + 1; i < x.length; i++) {
      if (i === 2400 + latency || i === 2401 + latency) continue;
      step = Math.max(step, Math.abs(out[0][i] - out[0][i - 1]));
    }
    expect(step).toBeLessThan(0.5 / latency * 1.01);
    expect(Math.abs(out[0][2400 + latency])).toBeLessThanOrEqual(CEILING);
    // back to where it was within a second
    expect(limit(new Float32Array(48000).fill(0.5).map((v, i) => (i === 100 ? 8 : v)), null).out[0][47999]).toBeCloseTo(0.5, 3);
  });

  it('keeps a low loud note clean: the gain does not follow each cycle', () => {
    // 41 Hz at twice the ceiling: what comes out is still nearly a sine
    const n = 48000;
    const { out, latency } = limit(Float32Array.from({ length: n }, (_, i) => 1.8 * Math.sin(2 * Math.PI * 41 * i / SR)), null);
    const y = out[0].subarray(latency + 24000, latency + 24000 + 23415); // 20 cycles
    const at = hz => {
      let re = 0, im = 0;
      for (let i = 0; i < y.length; i++) { re += y[i] * Math.cos(2 * Math.PI * hz * i / SR); im += y[i] * Math.sin(2 * Math.PI * hz * i / SR); }
      return Math.hypot(re, im);
    };
    const harmonics = Math.hypot(at(82), at(123), at(164), at(205), at(246), at(287));
    expect(20 * Math.log10(harmonics / at(41))).toBeLessThan(-30);
  });
});

describe('the limiter as the audio thread runs it', () => {
  const registered = {};

  beforeAll(async () => {
    vi.stubGlobal('sampleRate', SR);
    vi.stubGlobal('AudioWorkletProcessor', class {
      constructor() { this.port = { onmessage: null }; }
    });
    vi.stubGlobal('registerProcessor', (name, cls) => { registered[name] = cls; });
    await import('../src/engine/dsp/worklet.js?limiter');
  });

  afterAll(() => vi.unstubAllGlobals());

  const block = (fill) => new Float32Array(128).fill(fill);

  it('drops a failed block silently and recovers without a stale peak', () => {
    const p = new registered['hotmix-limiter']();
    const reports = [];
    p.port.postMessage = msg => reports.push(msg);
    p.limiter.process = () => { throw Error('test failure'); };
    const error = [[block(1), block(1)]];
    expect(p.process([[block(8)]], error)).toBe(true);
    expect(error[0].every(ch => ch.every(x => x === 0))).toBe(true);
    expect(reports).toHaveLength(1);
    const recovered = [[block(0), block(0)]];
    for (let i = 0; i < 3; i++) p.process([[block(0.25)]], recovered);
    expect(recovered[0][0].at(-1)).toBe(0.25);
    p.port.onmessage({ data: { stop: true } });
    expect(p.process([[]], recovered)).toBe(false);
  });

  it('the limiter holds the ceiling in stereo, rests between notes, and ends when told to stop', () => {
    const p = new registered['hotmix-limiter']();
    const ceiling = Math.pow(10, -1 / 20);
    const out = () => [[block(9), block(9)]];
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      const o = out();
      expect(p.process([[block(3)]], o)).toBe(true); // mono in, both sides out
      for (const ch of o[0]) for (const v of ch) peak = Math.max(peak, Math.abs(v));
      if (i > 4) expect(o[0][1]).toEqual(o[0][0]);
    }
    expect(peak).toBeLessThanOrEqual(ceiling);
    expect(peak).toBeGreaterThan(ceiling * 0.98);
    // No input: what it holds comes out, then it rests and leaves the block alone
    const tail = out();
    p.process([[]], tail);
    expect(tail[0][0].some(v => v !== 0)).toBe(true);
    for (let i = 0; i < 48000 * 4 / 128; i++) p.process([[]], out());
    expect(p.active).toBe(false);
    const idle = out();
    expect(p.process([[]], idle)).toBe(true);
    expect(idle[0][0][0]).toBe(9);
    // The next note is limited as the first was
    const next = out();
    for (let i = 0; i < 40; i++) p.process([[block(3)]], next);
    expect(Math.max(...next[0][0])).toBeLessThanOrEqual(ceiling);
    p.port.onmessage({ data: { stop: true } });
    expect(p.process([[]], out())).toBe(false);
  });

  // Sound that went in during the last connected block is still inside the
  // lookahead when the input goes away, and has to come out on time.
  for (const rate of [44100, 48000, 96000]) {
    it(`no input is the same as silence at ${rate} Hz, whatever is still inside`, () => {
      globalThis.sampleRate = rate;
      const run = (gap, level = 0.5) => {
        const p = new registered['hotmix-limiter']();
        const heard = [];
        const feed = (inputs) => {
          const o = [[block(0), block(0)]];
          expect(p.process(inputs, o)).toBe(true);
          heard.push(...o[0][0]);
        };
        const click = block(0);
        click[127] = level;
        feed([[click]]);
        for (let i = 0; i < 10; i++) feed(gap());
        for (let i = 0; i < 4; i++) feed([[block(0)]]);
        // It rested in the gap and still takes the next note on time
        const again = block(0);
        again[0] = 0.25;
        feed([[again]]);
        for (let i = 0; i < 10; i++) feed(gap());
        const latency = p.limiter.latency;
        p.port.onmessage({ data: { stop: true } });
        p.process([[]], [[block(0), block(0)]]);
        return { heard, latency };
      };
      try {
        const silence = run(() => [[block(0)]]);
        const nothing = run(() => [[]]);
        expect(nothing.latency).toBe(Math.round(rate * 0.005));
        const at = nothing.heard.findIndex(v => v !== 0);
        expect(at).toBe(127 + nothing.latency);
        expect(nothing.heard[at]).toBeCloseTo(0.5, 6);
        expect(nothing.heard[15 * 128 + nothing.latency]).toBeCloseTo(0.25, 6);
        expect(nothing.heard).toEqual(silence.heard);
        // The same when the limiter was working as the input went away
        const loud = run(() => [[]], 3);
        expect(loud.heard.findIndex(v => v !== 0)).toBe(127 + loud.latency);
        expect(loud.latency).toBe(nothing.latency);
        expect(loud.heard).toEqual(run(() => [[block(0)]], 3).heard);
      } finally {
        globalThis.sampleRate = SR;
      }
    });
  }
});
