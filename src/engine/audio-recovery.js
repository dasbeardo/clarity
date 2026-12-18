// One recovery path for all notes sharing the context. A user gesture may
// supersede an earlier resume that the browser has left pending indefinitely.
export function createAudioRecovery(ctx, { onBlocked, onReady } = {}) {
  let hasRun = ctx.state === 'running';
  let blocked = false, disposed = false;
  let attempt = null;
  const needsResume = () => ctx.state === 'suspended' || ctx.state === 'interrupted';

  function clearAttempt() {
    if (attempt) clearTimeout(attempt.timer);
    attempt = null;
  }

  function showRetry() {
    if (blocked) return;
    blocked = true;
    onBlocked?.();
  }

  function sync() {
    if (ctx.state === 'closed') return dispose();
    if (ctx.state === 'running') {
      hasRun = true;
      clearAttempt();
      if (!blocked) return;
      blocked = false;
      onReady?.();
    } else if (hasRun && needsResume()) {
      // Safari can interrupt an already running performance between notes.
      showRetry();
    }
  }

  function resume() {
    if (disposed) return;
    if (!needsResume()) return sync();
    if (attempt) return;
    const current = {};
    attempt = current;
    const check = () => {
      if (current !== attempt) return;
      clearTimeout(current.timer);
      // A fulfilled promise alone doesn't guarantee that audio is running.
      if (needsResume()) showRetry();
      else sync();
    };
    current.timer = setTimeout(check, 500);
    try {
      ctx.resume().then(check, check);
    } catch {
      check();
    }
  }

  function retry() {
    clearAttempt();
    resume();
  }

  function dispose() {
    disposed = true;
    clearAttempt();
    ctx.removeEventListener?.('statechange', sync);
  }

  ctx.addEventListener?.('statechange', sync);
  return { resume, retry, dispose };
}
