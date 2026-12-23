/**
 * The phone's lock screen and Control Centre media control. A playing
 * AudioContext gets one whether we ask or not; untended it says "app"
 * with a blank square and a pause button that does nothing.
 *
 * So: while something sounds, the control says HOT MIX, the instrument's
 * name and the logo, and pause stops the sound. When nothing sounds and
 * the page goes out of sight (the phone locks, another app opens), the
 * audio is suspended so the control goes away; it resumes on return (and
 * the engine resumes it itself on the next note).
 */

const ARTWORK = [{ src: './apple-touch-icon.png', sizes: '180x180', type: 'image/png' }];

/**
 * What the control should show. Pure, for the tests.
 * @param {object} o
 * @param {boolean} o.sounding - a note or loop is heard now
 * @param {string|null} o.name - the instrument's name, if it has one
 * @returns {{ metadata: object|null, playbackState: 'playing'|'none' }}
 */
export function mediaState({ sounding, name }) {
  if (!sounding) return { metadata: null, playbackState: 'none' };
  return {
    metadata: { title: name || 'HOT MIX', artist: 'HOT MIX', album: name ? 'HOT MIX' : '', artwork: ARTWORK },
    playbackState: 'playing',
  };
}

/**
 * @param {object} o
 * @param {() => AudioContext|null} o.getContext
 * @param {() => boolean} o.isSounding
 * @param {() => string|null} o.getName
 * @param {() => void} o.stop - silences everything
 * @returns {{ update(): void }} call update() when what's sounding changes
 */
export function setupMediaSession({ getContext, isSounding, getName, stop }) {
  const session = typeof navigator !== 'undefined' ? navigator.mediaSession : null;
  let last = null;

  const apply = () => {
    if (!session) return;
    const state = mediaState({ sounding: isSounding(), name: getName() });
    const key = JSON.stringify([state.playbackState, state.metadata?.title]);
    if (key === last) return;
    last = key;
    try {
      session.metadata = state.metadata && typeof MediaMetadata === 'function' ? new MediaMetadata(state.metadata) : null;
      session.playbackState = state.playbackState;
    } catch { /* an older browser without MediaMetadata */ }
  };

  const pause = () => {
    stop();
    getContext()?.suspend?.().catch(() => {});
    apply();
  };
  if (session) {
    for (const [action, handler] of [['pause', pause], ['stop', pause], ['play', () => getContext()?.resume?.().catch(() => {})]]) {
      try { session.setActionHandler(action, handler); } catch { /* not supported here */ }
    }
    // No track list: the skip buttons stay off
    for (const action of ['previoustrack', 'nexttrack', 'seekbackward', 'seekforward']) {
      try { session.setActionHandler(action, null); } catch { /* not supported here */ }
    }
  }

  document.addEventListener('visibilitychange', () => {
    const ctx = getContext();
    if (!ctx) return;
    if (document.hidden) {
      // Out of sight with nothing playing: let go of the media control
      if (!isSounding() && ctx.state === 'running') ctx.suspend().catch(() => {});
    } else if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    apply();
  });

  return { update: apply };
}
