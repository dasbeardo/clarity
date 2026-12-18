// Playback and recording share one screen wake lock. A denied request or
// an OS release must never interrupt audio or start an automatic retry loop.
export function createPerformanceScreen(wakeLock, warn) {
  const active = new Set();
  let current = null;

  async function release(lock) {
    try { await lock.release(); } catch { /* already released by the browser */ }
  }

  async function acquire(attempt) {
    try {
      const lock = await wakeLock?.request('screen');
      // Stop, switching tabs or a second take can beat a pending request.
      if (attempt !== current) {
        if (lock && !lock.released) await release(lock);
        return;
      }
      if (!lock || lock.released) return warn(true);
      attempt.lock = lock;
      lock.addEventListener('release', () => {
        if (attempt === current) warn(true);
      }, { once: true });
    } catch {
      if (attempt === current) warn(true);
    }
  }

  function set(source, running) {
    if (running) {
      active.add(source);
      if (current) return;
      current = {};
      acquire(current);
    } else if (active.delete(source) && !active.size) {
      const lock = current?.lock;
      current = null;
      warn(false);
      if (lock && !lock.released) release(lock);
    }
  }

  return {
    playing: running => set('play', running),
    recording: running => set('record', running),
  };
}
