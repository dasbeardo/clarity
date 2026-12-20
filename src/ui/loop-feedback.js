// The ruler follows the written loop even when Tape is trying a cycle of
// another length. A borrowed event can light a key, but its line number
// belongs to a temporary document. Only the written take owns source marks.
export function loopFeedback(written, trial, silent) {
  const event = silent ? null : trial ? trial.event : written;
  return { event, line: trial ? null : event?.line ?? null };
}
