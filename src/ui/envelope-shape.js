/**
 * The shape an envelope makes, drawn in a card's cell: up over the attack,
 * down to the sustain level over the decay, held while the key is down,
 * then down to nothing over the release.
 *
 * Time runs on one scale across the cell, at least 1.5 s wide, so a longer
 * attack draws a longer slope instead of rescaling the others; the held
 * part keeps a fixed share of the width (it lasts as long as the key).
 * Dragging it changes the envelope (Nick, Dec 21): see envelopeHandle.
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
 * What a drag on the drawing changes, from where it started: the peak
 * moves the attack, the corner after the decay moves the decay (across)
 * and the sustain (up and down), the held part the sustain, and the end
 * of the tail the release. Returns the handle nearest (x, y) in a w × h
 * box, or null when the press is far from every one.
 */
export function envelopeHandle(values, x, y, w, h) {
  const pts = envelopePoints(values, w, h);
  const near = [
    ['attack', pts[1]],
    ['decay', pts[2]],
    ['release', pts[4]],
  ].map(([name, [px, py]]) => [name, Math.hypot(px - x, (py - y) * 0.6)]);
  near.sort((a, b) => a[1] - b[1]);
  if (near[0][1] <= w * 0.08) return near[0][0];
  // On the held part, between the decay corner and key-up
  if (x > pts[2][0] && x < pts[3][0] && Math.abs(y - pts[2][1]) <= h * 0.3) return 'sustain';
  return near[0][1] <= w * 0.2 ? near[0][0] : null;
}

/**
 * The values a drag gives: `start` the values when it began, (dx, y) the
 * pointer's move across and where it is now, in the same w × h box.
 * Time keeps the scale the drag started on, so the slope follows the
 * pointer even as the drawing rescales.
 */
export function envelopeDrag(handle, start, dx, y, w, h) {
  const a = Math.max(0, start.attack ?? 0), d = Math.max(0, start.decay ?? 0), r = Math.max(0, start.release ?? 0);
  const perMs = (w * (1 - HOLD)) / Math.max(MIN_SPAN, a + d + r);
  const ms = dx / perMs;
  const level = Math.round(Math.max(0, Math.min(100, (1 - y / h) * 100)));
  if (handle === 'attack') return { attack: Math.max(0, Math.round(a + ms)) };
  if (handle === 'decay') return { decay: Math.max(0, Math.round(d + ms)), sustain: level };
  if (handle === 'sustain') return { sustain: level };
  if (handle === 'release') return { release: Math.max(0, Math.round(r + ms)) };
  return {};
}

/**
 * A cell drawing the shape: { element, update(values) }. `values` as for
 * envelopePoints; a stage left undefined is drawn as 0 (sustain as 100).
 * With onDrag(stage, value), dragging the drawing changes the stages.
 */
export function envelopeShape(label = 'shape', { onDrag } = {}) {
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

  let current = {};
  if (onDrag) {
    cell.classList.add('envelope-draggable');
    svg.style.touchAction = 'none';
    // Pointer position in the drawing's own units
    const local = (e) => {
      const r = svg.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * (W + 4) - 2, ((e.clientY - r.top) / r.height) * (H + 4) - 2];
    };
    let drag = null;
    svg.addEventListener('pointerdown', (e) => {
      const [x, y] = local(e);
      const handle = envelopeHandle(current, x, y, W, H);
      if (!handle) return;
      e.preventDefault();
      try { svg.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      drag = { handle, start: { ...current }, x };
      cell.classList.add('is-dragging');
      cell.dataset.handle = handle;
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) {
        const [x, y] = local(e);
        const handle = envelopeHandle(current, x, y, W, H);
        svg.style.cursor = !handle ? '' : handle === 'sustain' ? 'ns-resize' : handle === 'decay' ? 'move' : 'ew-resize';
        return;
      }
      const [x, y] = local(e);
      const next = envelopeDrag(drag.handle, drag.start, x - drag.x, y, W, H);
      for (const [stage, value] of Object.entries(next)) {
        if (current[stage] !== value) onDrag(stage, value);
      }
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      cell.classList.remove('is-dragging');
      delete cell.dataset.handle;
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  }

  function update(values) {
    current = { ...values };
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
