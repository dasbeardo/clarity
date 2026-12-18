import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeContext } from './helpers/fake-audio.js';

const bytes = readFileSync(new URL('../src/engine/h1/voices.wasm', import.meta.url));

function context() {
  const ctx = fakeContext();
  ctx.audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
  return ctx;
}

describe('h1 loading after an interruption', () => {
  let h1, fetchAsset;

  beforeEach(async () => {
    vi.resetModules();
    h1 = await import('../src/engine/h1/index.js');
    fetchAsset = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => bytes });
    vi.stubGlobal('fetch', fetchAsset);
    vi.stubGlobal('AudioWorkletNode', class {});
  });

  afterEach(() => vi.unstubAllGlobals());

  it('waits for an explicit retry, even when more notes arrive', async () => {
    const ctx = context();
    fetchAsset.mockResolvedValueOnce({ ok: false });
    await expect(h1.prepareH1(ctx)).rejects.toThrow(/load/);

    const onError = vi.fn();
    await Promise.all([60, 64, 67].map(midi => new Promise(resolve => {
      const note = h1.createH1(ctx, { model: 'kalimba', values: [62, 25, 57, 7], midi, onError });
      note.onended = resolve;
    })));
    expect(onError).toHaveBeenCalledTimes(3);
    expect(fetchAsset).toHaveBeenCalledOnce();
    expect(h1.isH1Ready(ctx)).toBe(false);

    const retry = h1.prepareH1(ctx);
    expect(h1.prepareH1(ctx)).toBe(retry);
    await retry;
    expect(h1.isH1Ready(ctx)).toBe(true);
    expect(fetchAsset).toHaveBeenCalledTimes(2);
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledOnce();
  });

  it('retries worklet registration without downloading the same binary twice', async () => {
    const ctx = context();
    ctx.audioWorklet.addModule.mockRejectedValueOnce(new Error('worklet unavailable'));
    await expect(h1.prepareH1(ctx)).rejects.toThrow('worklet unavailable');
    await h1.prepareH1(ctx);
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(2);
    expect(fetchAsset).toHaveBeenCalledOnce();
  });

  it('discards a corrupt binary and shares its replacement across contexts', async () => {
    fetchAsset.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
    const a = context();
    const b = context();
    await expect(h1.prepareH1(a)).rejects.toThrow();
    const [first, second] = await Promise.all([h1.prepareH1(a), h1.prepareH1(b)]);
    expect(first).toBe(second);
    expect(fetchAsset).toHaveBeenCalledTimes(2);
    for (const ctx of [a, b]) expect(ctx.audioWorklet.addModule).toHaveBeenCalledOnce();
  });
});
