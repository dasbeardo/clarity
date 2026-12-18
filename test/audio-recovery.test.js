import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAudioRecovery } from '../src/engine/audio-recovery.js';

function setup(state = 'suspended') {
  const ctx = Object.assign(new EventTarget(), { state, resume: vi.fn() });
  const change = state => {
    ctx.state = state;
    ctx.dispatchEvent(new Event('statechange'));
  };
  const onBlocked = vi.fn(), onReady = vi.fn();
  const recovery = createAudioRecovery(ctx, { onBlocked, onReady });
  return { ctx, change, onBlocked, onReady, ...recovery };
}

describe('Audio context recovery', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(['suspended', 'interrupted'])('starts quietly from %s with one request for a chord', async state => {
    const { ctx, resume, change, onBlocked, onReady } = setup(state);
    change(state);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.resume).not.toHaveBeenCalled();
    ctx.resume.mockResolvedValue();
    for (let i = 0; i < 8; i++) resume();
    change('running');
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.resume).toHaveBeenCalledOnce();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });

  it('keeps one recovery action through failures until real audio resumes', async () => {
    const { ctx, resume, retry, onBlocked, onReady } = setup();
    ctx.resume.mockRejectedValueOnce(new Error('gesture required')).mockResolvedValue();
    resume();
    await Promise.resolve();
    expect(onBlocked).toHaveBeenCalledOnce();
    for (let i = 0; i < 16; i++) resume();
    expect(ctx.resume).toHaveBeenCalledOnce();
    retry();
    await Promise.resolve();
    expect(onReady).not.toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledOnce();
    retry();
    ctx.state = 'running';
    await Promise.resolve();
    expect(onReady).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets a fresh gesture supersede a hung request and ignores stale failures', async () => {
    const { ctx, resume, retry, change, onBlocked, onReady } = setup();
    let fail;
    ctx.resume.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockReturnValue(new Promise(() => {}));
    resume();
    await vi.advanceTimersByTimeAsync(300);
    retry();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    fail(new Error('old request'));
    await vi.advanceTimersByTimeAsync(300);
    expect(onBlocked).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onBlocked).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    retry();
    expect(ctx.resume).toHaveBeenCalledTimes(3);
    change('running');
    expect(onReady).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports interruptions between notes and follows automatic recovery', () => {
    const { ctx, change, onBlocked, onReady } = setup('running');
    change('interrupted');
    change('suspended');
    expect(onBlocked).toHaveBeenCalledOnce();
    change('running');
    change('running');
    expect(onReady).toHaveBeenCalledOnce();
    change('suspended');
    expect(onBlocked).toHaveBeenCalledTimes(2);
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it('drops pending callbacks when the audio context closes', async () => {
    const { ctx, resume, retry, change, onBlocked, onReady } = setup();
    ctx.resume.mockRejectedValue(new Error('closing'));
    resume();
    change('closed');
    retry();
    await Promise.resolve();
    expect(ctx.resume).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });
});
