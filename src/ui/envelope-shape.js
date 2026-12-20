/**
 * The shape an envelope makes, drawn in a card's cell: up over the attack,
 * down to the sustain level over the decay, held while the key is down,
 * then down to nothing over the release.
 *
 * Time runs on one scale across the cell, at least 1.5 s wide, so a longer
 * attack draws a longer slope instead of rescaling the others; the held
 * part keeps a fixed share of the width (it lasts as long as the key).
 */

const HOLD = 0.22;   // the held part's share of the width
const MIN_SPAN = 1500; // ms the other three stages are drawn against, at least

/**
 * The outline's points for { attack, decay, release } in ms and sustain
 * in percent, in a w × h box (y down): [[x, y], ...], from the start of
 * the note to the end of the release.
 */
export function envelopePoints({ attack = 0, decay = 0, sustain = 100, release = 0 }, w, h) {
  const a = Math.max(0, attack), d = Math.max(0, decay), r = Math.max(0, release);
  const s = Math.max(0, Math.min(100, sustain)) / 100;
  const span = Math.max(MIN_SPAN, a + d + r);
  const perMs = (w * (1 - HOLD)) / span;
  const top = 0, floor = h;
  const level = floor - s * (floor - top);
  const x1 = a * perMs;
  const x2 = x1 + d * perMs;
  const x3 = x2 + w * HOLD;
  const x4 = x3 + r * perMs;
  return [[0, floor], [x1, top], [x2, level], [x3, level], [x4, floor]];
}

const SVG = 'http://www.w3.org/2000/svg';

/**
 * A cell drawing the shape: { element, update(values) }. `values` as for
 * envelopePoints; a stage left undefined is drawn as 0 (sustain as 100).
 */
export function envelopeShape(label = 'shape') {
  const W = 240, H = 64;
  const cell = document.createElement('div');
  cell.className = 'slider-container envelope-shape';
  const name = document.createElement('label');
  name.textContent = label;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `-2 -2 ${W + 4} ${H + 4}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const base = document.createElementNS(SVG, 'line');
  base.setAttribute('class', 'envelope-base');
  base.setAttribute('x1', '0'); base.setAttribute('x2', String(W));
  base.setAttribute('y1', String(H)); base.setAttribute('y2', String(H));
  const fill = document.createElementNS(SVG, 'polygon');
  fill.setAttribute('class', 'envelope-fill');
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('class', 'envelope-line');
  // The key-up moment: where the held part ends
  const keyUp = document.createElementNS(SVG, 'line');
  keyUp.setAttribute('class', 'envelope-keyup');
  svg.append(base, fill, line, keyUp);
  cell.append(name, svg);

  function update(values) {
    const pts = envelopePoints(values, W, H);
    const text = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    line.setAttribute('points', text);
    fill.setAttribute('points', text);
    const x = pts[3][0].toFixed(1);
    keyUp.setAttribute('x1', x); keyUp.setAttribute('x2', x);
    keyUp.setAttribute('y1', '0'); keyUp.setAttribute('y2', String(H));
    const { attack = 0, decay = 0, sustain = 100, release = 0 } = values;
    svg.setAttribute('aria-label', `Envelope: attack ${attack} ms, decay ${decay} ms, sustain ${sustain}%, release ${release} ms`);
  }
  return { element: cell, update };
}
