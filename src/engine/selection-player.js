import { LoopPlayer } from './loop-player.js';

// Compile the written cycle, including the chords before the selection for
// master voice leading. A single finite song span admits just this passage.
// The audio clock owns every gate. Paint can be late without a second attack.
export function createSelectionPlayer(engine, prepareVoice) {
  const player = new LoopPlayer(engine);
  const clock = engine.audioContext;
  let pending = null, end = 0;

  function stop() {
    pending = null;
    player.stop();
  }

  async function start({ track, offset, steps }, tempo) {
    stop();
    const patch = engine.instrumentFor(track.instrument);
    const voice = patch?.store.getInstrumentVoice(patch.scopeKey);
    if (voice) {
      engine._resumeIfNeeded(); // Stay inside the gesture before any download.
      const request = pending = {};
      let ready;
      try { ready = await prepareVoice(voice.model); } catch { ready = false; }
      if (pending !== request) return;
      pending = null;
      if (!ready) return false;
    }
    const seconds = 240 / tempo * track.step;
    const now = clock.currentTime;
    end = now + steps * seconds;
    player.start(track, tempo, now - offset * seconds, [{ start: now, end }]);
    return true;
  }

  function tick() {
    if (!player.running) return null;
    const now = clock.currentTime;
    if (now + 1e-9 < end) return player.position(now).event;
    player.stop({ letRing: true });
    return null;
  }

  return { start, stop, tick, get active() { return !!pending || player.running; } };
}
