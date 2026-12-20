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

// How fast Q changes per octave of width, here
function dQdN(octaves) {
  const h = 1e-3;
  return (octavesToQ(octaves + h) - octavesToQ(octaves - h)) / (2 * h);
}

/**
 * Where a modulation written under one of a band's lines goes: the
 * filter has a centre and a Q, so a modulation of low, high or width
 * moves those by as much as the band they describe moves, around where
 * it is now (as every modulation moves its line). Each route: the param
 * ('frequency' or 'resonance'), the unit it moves in, and how much of the
 * modulation it takes. An empty list: this line moves nothing.
 */
export function bandRoutes(type, has, num, attr) {
  if (attr === 'frequency') return [{ param: 'frequency', unit: 'frequency', factor: 1 }];
  if (attr === 'resonance') return [{ param: 'resonance', unit: 'percentage', factor: 1 }];
  if (!BAND_TYPES.has(type)) return [];
  const band = bandOf(type, has, num);
  if ((attr === 'low' || attr === 'high') && band.from === 'edges') {
    // An edge moved by x% moves the centre (between the edges, on a log
    // scale) by half that, and the width by x%/ln 2 octaves
    let low = num('low'), high = num('high');
    if (high < low) [low, high] = [high, low];
    const octaves = Math.log2(Math.max(high, low * 1.01) / low);
    const perOctave = dQdN(octaves) / band.q / Math.LN2; // Q's share per % of an edge
    const sign = (attr === 'high') === (num('high') >= num('low')) ? 1 : -1; // the upper edge widens as it rises
    return [
      { param: 'frequency', unit: 'frequency', factor: 0.5 },
      { param: 'resonance', unit: 'percentage', factor: sign * perOctave },
    ];
  }
  if (attr === 'width' && band.from === 'width') {
    const octaves = Math.max(0.05, num('width'));
    return [{ param: 'resonance', unit: 'percentage', factor: dQdN(octaves) * octaves / band.q }];
  }
  return [];
}
