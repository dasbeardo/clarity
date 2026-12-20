/**
 * A bandpass or notch can be written two ways: `low` and `high` (where
 * the band starts and ends), or `frequency` (its centre) with `width` in
 * octaves. Older documents give `resonance` (Q) instead of width. Each
 * comes down to one centre and one Q for the filter.
 *
 * A Q of 1, the default when nothing says how wide, is about 1.4 octaves.
 */

export const BAND_TYPES = new Set(['bandpass', 'notch']);

/** Q for a band this many octaves wide (from its edges at half power) */
export function octavesToQ(octaves) {
  const n = Math.max(0.05, octaves);
  const r = 2 ** n;
  return Math.sqrt(r) / (r - 1);
}

/**
 * @param {string} type - the filter's kind
 * @param {(attr: string) => boolean} has - is this line written?
 * @param {(attr: string) => number} num - its value now
 * @returns {{ frequency: number, q: number, from: 'edges' | 'width' | 'resonance' }}
 */
export function bandOf(type, has, num) {
  if (BAND_TYPES.has(type) && has('low') && has('high')) {
    let low = num('low'), high = num('high');
    if (high < low) [low, high] = [high, low];
    high = Math.max(high, low * 1.01); // edges written as one point still make a (thin) band
    return { frequency: Math.sqrt(low * high), q: octavesToQ(Math.log2(high / low)), from: 'edges' };
  }
  const frequency = num('frequency');
  if (BAND_TYPES.has(type) && has('width')) return { frequency, q: octavesToQ(num('width')), from: 'width' };
  return { frequency, q: num('resonance'), from: 'resonance' };
}
