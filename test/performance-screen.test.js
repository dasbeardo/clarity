import { describe, it, expect, vi } from 'vitest';
import { createPerformanceScreen } from '../src/ui/performance-screen.js';

function sentinel() {
  const lock = Object.assign(new EventTarget(), { released: false });
  lock.release = vi.fn(async () => {
    lock.released = true;
    lock.dispatchEvent(new Event('release'));
  });
  return lock;
}

function setup() {
  const request = vi.fn(async () => sentinel());
  const warn = vi.fn();
  const screen = createPerformanceScreen({ request }, warn);
  return { ...screen, request, warn };
}

describe('Keeping the screen awake', () => {
  it.each(['playing', 'recording'])('keeps one lock when %s ends before the other activity', async first => {
    const screen = setup();
    const last = first === 'playing' ? 'recording' : 'playing';
    screen.playing(true);
    screen.recording(true);
    const lock = await screen.request.mock.results[0].value;
    expect(screen.request).toHaveBeenCalledExactlyOnceWith('screen');
    screen[first](false);
    expect(lock.released).toBe(false);
    screen[last](false);
    expect(lock.release).toHaveBeenCalledOnce();
    expect(screen.warn).not.toHaveBeenCalledWith(true);
  });

  it('releases a late grant without warning or disturbing the next song', async () => {
    const { request, playing, warn } = setup();
    const old = Promise.withResolvers();
    request.mockReturnValueOnce(old.promise);
    playing(true);
    playing(false);
    playing(true);
    const next = await request.mock.results[1].value;
    const stale = sentinel();
    old.resolve(stale);
    await old.promise;
    expect(stale.released).toBe(true);
    expect(next.released).toBe(false);
    expect(warn).not.toHaveBeenCalledWith(true);
    playing(false);
    expect(next.released).toBe(true);
  });

  it('warns only for the current session and retries on the next deliberate start', async () => {
    const { request, recording, playing, warn } = setup();
    request.mockRejectedValueOnce(new Error('denied'));
    recording(true);
    await Promise.resolve();
    expect(warn).toHaveBeenLastCalledWith(true);
    playing(true);
    recording(false);
    expect(request).toHaveBeenCalledOnce();
    playing(false);
    expect(warn).toHaveBeenLastCalledWith(false);
    playing(true);
    const lock = await request.mock.results[1].value;
    await lock.release(); // operating system revocation
    expect(warn).toHaveBeenLastCalledWith(true);
    playing(false);
    expect(request).toHaveBeenCalledTimes(2);
    expect(lock.release).toHaveBeenCalledOnce();
  });

  it('tolerates missing support and a denial arriving after Stop', async () => {
    const { request, playing, warn } = setup();
    request.mockRejectedValueOnce(new Error('hidden'));
    playing(true);
    playing(false);
    await Promise.resolve();
    expect(warn).not.toHaveBeenCalledWith(true);
    const screen = createPerformanceScreen(undefined, warn);
    screen.playing(true);
    await Promise.resolve();
    expect(warn).toHaveBeenLastCalledWith(true);
    screen.playing(false);
    expect(warn).toHaveBeenLastCalledWith(false);
  });
});
