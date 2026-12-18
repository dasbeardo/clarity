import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createH1, isH1Ready, prepareH1 } from '../src/engine/h1/index.js';
import { fakeContext, fakeParam } from './helpers/fake-audio.js';

const bytes = readFileSync(new URL('../src/engine/h1/voices.wasm', import.meta.url));
const module = new WebAssembly.Module(bytes);
const script = readFileSync(new URL('../src/engine/h1/processor.js', import.meta.url), 'utf8');
const kalimba = [62, 25, 57, 7];
const aurora = [56, 37, 30, 43];

// Run the shipped worklet and real DSP against an explicit sample clock.
function voice(model, sampleRate, options = {}) {
  let Processor;
  const postMessage = vi.fn();
  const clock = {
    sampleRate, currentFrame: 0,
    AudioWorkletProcessor: class { port = { postMessage }; },
    registerProcessor: (_, klass) => { Processor = klass; },
  };
  runInNewContext(script, clock);
  const gate = {
    values: model === 'kalimba' ? kalimba : aurora,
    release: Infinity, silence: Infinity, stop: Infinity, ...options,
  };
  const node = new Processor({ processorOptions: {
    module, model, seed: 0, start: 0, midi: 60, velocity: 1, ...gate,
  } });
  return {
    postMessage,
    update(change) { node.port.onmessage({ data: Object.assign(gate, change) }); },
    render(n, cents = 0) {
      const left = new Float32Array(n), right = new Float32Array(n);
      this.running = node.process([], [[left, right]], { detune: [cents] });
      clock.currentFrame += n;
      return left;
    },
  };
}

function peak(buffer) {
  return buffer.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
}

describe('h1 dry voices', () => {
  // Reference samples from h1 144e131's left USB stem, MIDI C4 at 127.
  // Skip the 32-frame limiter lookahead and remaining 14 startup frames.
  // h1 scales its signed 16-bit stem by 29491. Clarity mixes float output.
  it.each([
    ['kalimba', 44100, [4446, -5427, -6123, -334, 4017, 3028, 1888, -4296, -1524, 2133]],
    ['kalimba', 48000, [4933, -6803, -1733, 3047, -1184, 5547, 5507, 4935, 2095, -377]],
    ['aurora', 44100, [-62, -41, 760, -891, -3665, -6924, -4601, -3197, 1148, 1519]],
    ['aurora', 48000, [-53, -78, 382, 326, -1272, -9982, -3237, 2, 3986, -5810]],
  ])('matches the original %s renderer at %i Hz', (model, hz, expected) => {
    const audio = voice(model, hz).render(32768);
    [67, 119, 479, 753, 1923, 4449, 8834, 15640, 30123, 32767].forEach((frame, i) => {
      expect(Math.abs(Math.round(audio[frame] * 29491) - expected[i])).toBeLessThanOrEqual(1);
    });
  });

  it.each(['kalimba', 'aurora'])('changes %s while held, preserving the other copy', model => {
    const a = voice(model, 48000);
    const b = voice(model, 48000);
    expect(a.render(512)).toEqual(b.render(512));
    a.update({ values: [0, ...(model === 'kalimba' ? kalimba : aurora).slice(1)] });
    const swept = a.render(8192);
    const original = b.render(8192);
    expect(peak(swept.map((v, i) => v - original[i]))).toBeGreaterThan(0.01);
    a.update({ stop: 8801 });
    expect(peak(a.render(128).subarray(97))).toBe(0);
    expect(a.running).toBe(false);
    expect(a.postMessage).toHaveBeenCalledWith('ended');
    expect(peak(b.render(128))).toBeGreaterThan(0.01);
  });

  it.each(['kalimba', 'aurora'])('sounds a same-frame tap on %s without extending a timed score gate', model => {
    const live = voice(model, 48000, { release: 0, live: true });
    expect(peak(live.render(2048))).toBeGreaterThan(0.001);
    const booked = voice(model, 48000, { release: 0 });
    expect(peak(booked.render(2048))).toBe(0);
  });

  it('starts on the requested frame, replacing a scheduled gate and ending after the tail', () => {
    const a = voice('kalimba', 48000, { start: 39, release: 64, silence: 96, stop: 128 });
    a.update({ release: 700, silence: 1010, stop: 1070 });
    const block = a.render(1024);
    expect(peak(block.subarray(0, 39))).toBe(0);
    expect(peak(block.subarray(700, 900))).toBeGreaterThan(0.01);
    expect(peak(block.subarray(1010))).toBe(0);
    expect(a.running).toBe(true);
    expect(peak(a.render(128))).toBe(0);
    expect(a.running).toBe(false);
  });

  it('sustains the 16-bar Horizon note at 100 BPM without losing the pad', () => {
    const a = voice('aurora', 48000, { midi: 67 });
    for (let i = 0; i < 1800; i++) a.render(1024);
    expect(peak(a.render(128))).toBeGreaterThan(0.01);
  });
});

describe('loading and scheduling', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shares one installation, preserves a first tap and drops canceled notes', async () => {
    const ctx = fakeContext();
    const addModule = vi.fn();
    ctx.audioWorklet = { addModule };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes })));
    const nodes = [];
    vi.stubGlobal('AudioWorkletNode', class {
      constructor(_, name, options) {
        this.initial = options.processorOptions;
        this.parameters = new Map([['detune', fakeParam()]]);
        this.port = { postMessage: vi.fn(), close: vi.fn() };
        this.connect = this.disconnect = vi.fn();
        nodes.push(this);
      }
    });

    const values = { model: 'kalimba', values: kalimba, midi: 60 };
    const first = createH1(ctx, values);
    const expired = createH1(ctx, values);
    expired.release(0.07);
    expired.stop(2.57);
    ctx.currentTime = 0.01;
    first.release(ctx.currentTime);
    first.stop(2.51);
    const canceled = createH1(ctx, { ...values, when: 1 });
    canceled.stop(1);
    expect(isH1Ready(ctx)).toBe(false);
    ctx.currentTime = 0.13;
    await prepareH1(ctx);
    expect(isH1Ready(ctx)).toBe(true);
    expect(addModule).toHaveBeenCalledTimes(1);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].initial.live).toBe(true);
    expect(nodes[0].initial.release).toBeGreaterThan(ctx.currentTime * ctx.sampleRate);

    const next = createH1(ctx, values);
    expect(next.output).toBe(nodes[1]);
    next.release(1);
    next.stop(3.55);
    next.release(0.5, 0.2);
    next.stop(0.75);
    expect(next.output.port.postMessage).toHaveBeenLastCalledWith({
      live: false, release: 24000, silence: 33600, stop: 36000, values: kalimba,
    });
    next.onended = vi.fn();
    next.output.port.onmessage({ data: 'ended' });
    expect(next.onended).toHaveBeenCalledOnce();
    expect(next.output.port.close).toHaveBeenCalledOnce();
  });

  it('isolates node construction failures from the rest of the engine', async () => {
    const ctx = fakeContext();
    ctx.audioWorklet = { addModule: vi.fn() };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes })));
    vi.stubGlobal('AudioWorkletNode', class {
      constructor() { throw new Error('Could not construct node'); }
    });
    await prepareH1(ctx);
    const onError = vi.fn();
    const source = createH1(ctx, { model: 'aurora', values: aurora, midi: 67, onError });
    source.output.connect(ctx.destination);
    source.onended = vi.fn();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledOnce();
    expect(source.onended).toHaveBeenCalledOnce();
  });

  it('reports missing AudioWorklet without fetching assets', async () => {
    const ctx = fakeContext();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(prepareH1(ctx)).rejects.toThrow(/AudioWorklet/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
