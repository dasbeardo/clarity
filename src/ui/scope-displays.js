import { mix } from './themes.js';

// Both displays share a 400 × 212 drawing surface. Text scales more
// slowly than the plots so the axes stay legible in the narrow side pane.
function line(ctx, x, y, endX, endY, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function waveform(ctx, wave, y, amplitude, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < wave.length; i++) {
    ctx.lineTo(6 + 388 * i / (wave.length - 1), y - wave[i] * amplitude);
  }
  ctx.stroke();
}

// When the pane is taller than 400 × 212, keep lettering and points
// at their original proportions as the space between rows increases.
const aspect = ctx => ctx.canvas.width * 212 / (ctx.canvas.height * 400);

function label(ctx, str, x, y, color, align = 'left') {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, aspect(ctx));
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

function frequencyAxis(ctx, y, color, pad = 6) {
  for (const hz of [45, 125, 500, 2000, 12000]) {
    const x = pad + (400 - 2 * pad) * Math.log(hz / 45) / Math.log(12000 / 45);
    const text = hz === 12000 ? '12k Hz' : hz === 2000 ? '2k' : String(hz);
    label(ctx, text, x, y, color, hz === 45 ? 'left' : hz === 12000 ? 'right' : 'center');
  }
}

// One slice of terrain: the spectrum `bands` drawn as a ridge at depth u
// (0 at the back, 1 at the front), its paper hiding the slices behind it.
function ridge(ctx, bands, u, stroke, width, fill) {
  const left = 101 - 92 * u;
  const base = 68 + 84 * u;
  const dx = (283 + 57 * u) / (bands.length - 1);
  const height = 63 + 21 * u;
  ctx.beginPath();
  ctx.moveTo(left, base - height * bands[0]);
  for (let j = 1; j < bands.length - 1; j++) {
    const x = left + dx * j;
    ctx.quadraticCurveTo(x, base - height * bands[j],
      x + dx / 2, base - height * (bands[j] + bands[j + 1]) / 2);
  }
  const right = left + dx * (bands.length - 1);
  ctx.lineTo(right, base - height * bands[bands.length - 1]);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.lineTo(right, base + 2);
  ctx.lineTo(left, base + 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

// Draw the farthest slice first. The paper behind each ridge obscures
// older peaks, leaving the newest spectrum and the live waveform in front.
function terrain(ctx, frames, p, tick = 0) {
  if (p.slices?.length) colouredSlices(ctx, frames, p, tick);
  else {
    for (let row = 0; row <= 26; row++) {
      const u = row / 26;
      ridge(ctx, frames[Math.round((1 - u) * 48)].fine, u, p.contours[row],
        row === 26 ? 3.5 : 2.1, row === 26 ? p.ridge : p.paper);
    }
  }
  line(ctx, 6, 181, 394, 181, p.grid);
  waveform(ctx, frames[0].wave, 181, 27, p.ink);
  label(ctx, '−1.6 s', 393, 11, p.label, 'right');
  label(ctx, '45', 7, 203, p.label);
  label(ctx, '12k Hz', 393, 203, p.label, 'right');
}

// With slice colours, each slice is one moment of sound: it takes the next
// colour when it appears at the front and keeps it as it moves back. Every
// other frame is a slice, so a slice is the same frame all the way back.
function colouredSlices(ctx, frames, p, tick) {
  const last = frames.length - 1;
  const newest = ((tick % 2) + 2) % 2; // frames[i] was heard at tick - i
  for (let i = last - ((last - newest) % 2); i >= newest; i -= 2) {
    const u = 1 - i / last;
    const colour = p.slices[(((tick - i) / 2) % p.slices.length + p.slices.length) % p.slices.length];
    const front = i === newest;
    ridge(ctx, frames[i].fine, u, front ? colour : mix(p.paper, colour, 0.35 + u * 0.65),
      front ? 3.5 : 2.1, front ? p.ridge : p.paper);
  }
}

// A mark printed in the main ink, then in the second ink a little off
// register on top, like a riso print. The second ink alone is often too
// faint to read on the paper (sunflower, mint, aqua): the ink carries it.
function overprint(ctx, p, draw) {
  ctx.fillStyle = p.ink;
  draw(0, 0);
  ctx.save();
  ctx.globalCompositeOperation = p.blend || 'source-over';
  ctx.fillStyle = p.trace;
  draw(1.2, 1.2);
  ctx.restore();
}

function peak(frames, key, band, hold) {
  let value = 0;
  for (let i = 0; i < 2 * hold; i++) {
    value = Math.max(value, frames[i][key][band] - Math.max(0, i - hold) * 0.03);
  }
  return value;
}

function trace(ctx, frames, p) {
  const { wave, fine } = frames[0];
  for (let j = 0; j <= 10; j++) {
    const x = 6 + j * 38.8;
    line(ctx, x, 21, x, 89, p.grid);
  }
  for (let j = 0; j <= 4; j++) {
    line(ctx, 6, 21 + j * 17, 394, 21 + j * 17, j === 2 ? p.center : p.grid);
  }
  label(ctx, 'wave', 6, 9, p.label);
  label(ctx, '18.7 ms', 394, 9, p.label, 'right');
  waveform(ctx, wave, 55, 37, p.ink);
  const dot = (dx, dy) => {
    ctx.beginPath();
    ctx.ellipse(200 + dx, 55 - wave[wave.length / 2] * 37 + dy, 3.5, 3.5 * aspect(ctx), 0, 0, 2 * Math.PI);
    ctx.fill();
  };
  overprint(ctx, p, dot);

  label(ctx, 'spectrum', 6, 104, p.label);
  label(ctx, '64 bands', 394, 104, p.label, 'right');
  for (let j = 0; j < 3; j++) line(ctx, 6, 118 + 36 * j, 394, 118 + 36 * j, p.grid);
  const dx = 388 / fine.length;
  for (let i = 0; i < fine.length; i++) {
    const x = 6 + dx * i;
    ctx.fillStyle = p.ink;
    ctx.fillRect(x, 190, dx - 1.25, -72 * fine[i]);
    const cap = peak(frames, 'fine', i, 6);
    if (cap > 0.025) overprint(ctx, p, (ox, oy) => ctx.fillRect(x + ox, 189 - cap * 72 + oy, dx - 1.25, 2.3));
  }
  frequencyAxis(ctx, 203, p.label);
}


export const displays = { terrain, trace };
