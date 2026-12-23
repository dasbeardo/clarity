// A quick screen tap can start and finish within one audio quantum.
// Give that strike a short gate on the audio clock, even when the first
// gesture must unlock audio. Eagerly clear the input so it can retrigger.
export function tapRelease(readyAt, now, wasLocked) {
  return Math.max(now, readyAt + (wasLocked ? 0.350 : 0.030));
}
