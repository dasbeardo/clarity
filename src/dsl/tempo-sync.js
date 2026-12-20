/**
 * Values that follow master tempo: a delay time or an lfo rate written as
 * a length in bars or beats (`time 1/8 bar`, `rate 1 beat`, `time 1/8d
 * bar` dotted, `1/8t bar` a triplet). A plain number keeps meaning what it
 * always meant (milliseconds, Hz); the word `bar` or `beat` is what asks
 * for the tempo. A beat is a quarter of a bar.
 *
 * The parser stores one as { type: 'expression', value: '1/8 bar', sync:
 * { bars, as } }; the engine (src/engine/resolve.js) and the panel turn it
 * into a number at the tempo of the moment, so a tempo change moves it.
 */

const SYNCED = /^(\d+(?:\.\d+)?|\.\d+)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*([dt])?\s+(bars?|beats?)$/;

/** The length in bars a synced value names, or null if it isn't one */
export function parseSynced(text) {
  const match = SYNCED.exec(String(text).replace(/\s+#.*$/, '').trim());
  if (!match) return null;
  const [, top, bottom, kind, unit] = match;
  let length = parseFloat(top) / (bottom === undefined ? 1 : parseFloat(bottom));
  if (!Number.isFinite(length) || length <= 0) return null;
  if (kind === 'd') length *= 1.5;
  if (kind === 't') length *= 2 / 3;
  return unit.startsWith('beat') ? length / 4 : length;
}

/**
 * The number a synced value plays at `tempo` (bpm): for 'ms' the length
 * in milliseconds, for 'hz' one cycle per length
 */
export function syncedNumber(sync, tempo) {
  const seconds = sync.bars * 240 / Math.max(1, tempo);
  return sync.as === 'hz' ? 1 / seconds : seconds * 1000;
}
