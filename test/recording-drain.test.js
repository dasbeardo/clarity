import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPcmCapture } from '../src/recording.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Run the actual tap with a deliberately busy page. The renderer has
// posted blocks, but the page sees them only when deliver() is called.
async function setup() {
  let processor;
  let worklet;
  const messages = [];
  const ctx = {
    sampleRate: 48000,
    audioWorklet: {
      async addModule(url) {
        const source = await (await fetch(url)).text();
        class Tap {
          port = { postMessage: block => messages.push(block) };
        }
        const register = (_, Processor) => { processor = new Processor(); };
        runInNewContext(source, { AudioWorkletProcessor: Tap, registerProcessor: register });
      },
    },
  };
  vi.stubGlobal('AudioWorkletNode', class {
    constructor() { worklet = this; }
    port = { postMessage: data => processor.port.onmessage({ data }) };
  });
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const tap = await startPcmCapture(ctx, source);
  expect(source.connect).toHaveBeenCalledWith(worklet);
  return {
    tap, source, worklet,
    render: v => processor.process([[Float32Array.of(v), Float32Array.of(-v)]]),
    deliver: () => { while (messages.length) worklet.port.onmessage?.({ data: messages.shift() }); },
  };
}

describe('WAV capture at stop', () => {
  it('waits for queued samples and stops accepting frames at the acknowledgement', async () => {
    const { tap, source, render, deliver } = await setup();
    render(0.25);
    deliver();
    render(0.5);
    const saved = tap.stop();
    expect(render(1)).toBe(false);
    deliver();
    const { channels, sampleRate } = await saved;
    expect(sampleRate).toBe(48000);
    expect([...channels[0]]).toEqual([0.25, 0.5]);
    expect([...channels[1]]).toEqual([-0.25, -0.5]);
    expect(source.disconnect).toHaveBeenCalledOnce();
  });

  it('allows the compressed save to proceed when the audio thread is suspended', async () => {
    const { tap, source } = await setup();
    vi.useFakeTimers();
    const saved = tap.stop();
    vi.runAllTimers();
    expect(await saved).toBeNull();
    expect(source.disconnect).toHaveBeenCalledOnce();
  });

  it('rejects a partial WAV when the tap fails before stop', async () => {
    const { tap, source, worklet, render, deliver } = await setup();
    render(0.5);
    deliver();
    worklet.onprocessorerror();
    expect(await tap.stop()).toBeNull();
    expect(source.disconnect).toHaveBeenCalledOnce();
  });

  it('does not wait for audio or copy PCM when the user chose compressed', async () => {
    const { tap, source, render, deliver } = await setup();
    render(1);
    deliver();
    expect(await tap.stop({ discard: true })).toBeNull();
    expect(source.disconnect).toHaveBeenCalledOnce();
  });
});
