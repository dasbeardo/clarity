import { mix } from './themes.js';

// All four displays share a 400 × 212 drawing surface. Text scales more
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

// In portrait the enlarged plots gain height. Keep lettering and points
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

// Draw the farthest slice first. The paper behind each ridge obscures
// older peaks, leaving the newest spectrum and the live waveform in front.
function terrain(ctx, frames, p) {
  for (let row = 0; row <= 26; row++) {
    const u = row / 26;
    const bands = frames[Math.round((1 - u) * 48)].fine;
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
    ctx.strokeStyle = p.contours[row];
    ctx.lineWidth = row === 26 ? 3.5 : 2.1;
    ctx.stroke();
    ctx.lineTo(right, base + 2);
    ctx.lineTo(left, base + 2);
    ctx.fillStyle = row === 26 ? p.ridge : p.paper;
    ctx.fill();
  }
  line(ctx, 6, 181, 394, 181, p.grid);
  waveform(ctx, frames[0].wave, 181, 27, p.ink);
  label(ctx, '−1.6 s', 393, 11, p.label, 'right');
  label(ctx, '45', 7, 203, p.label);
  label(ctx, '12k Hz', 393, 203, p.label, 'right');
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
  ctx.beginPath();
  ctx.ellipse(200, 55 - wave[wave.length / 2] * 37, 3.5, 3.5 * aspect(ctx), 0, 0, 2 * Math.PI);
  ctx.fillStyle = p.trace;
  ctx.fill();

  label(ctx, 'spectrum', 6, 104, p.label);
  label(ctx, '64 bands', 394, 104, p.label, 'right');
  for (let j = 0; j < 3; j++) line(ctx, 6, 118 + 36 * j, 394, 118 + 36 * j, p.grid);
  const dx = 388 / fine.length;
  for (let i = 0; i < fine.length; i++) {
    const x = 6 + dx * i;
    ctx.fillStyle = p.ink;
    ctx.fillRect(x, 190, dx - 1.25, -72 * fine[i]);
    const cap = peak(frames, 'fine', i, 6);
    if (cap > 0.025) {
      ctx.fillStyle = p.trace;
      ctx.fillRect(x, 189 - cap * 72, dx - 1.25, 2.3);
    }
  }
  frequencyAxis(ctx, 203, p.label);
}

function pocket(ctx, frames, p) {
  const { wave, coarse } = frames[0];
  ctx.fillStyle = p.ink;
  ctx.fillRect(0, 0, 400, 212);
  // Group the dots into two paths so they can be painted in two passes.
  const lit = new Path2D();
  const dim = new Path2D();
  const ratio = aspect(ctx);
  let previous = 7;
  for (let i = 0; i < 72; i++) {
    const x = 16 + 368 * (i + 0.5) / 72;
    const row = 7 - Math.round(7 * wave[Math.round(i * (wave.length - 1) / 71)]);
    if (!i) previous = row;
    for (let j = 0; j < 15; j++) {
      const on = j === row || (j - previous) * (j - row) < 0;
      const radius = on ? 2.25 : j === 7 || i % 12 === 0 ? 1.15 : 0.7;
      const path = on ? lit : dim;
      path.moveTo(x + radius, 14 + j * 5);
      path.ellipse(x, 14 + j * 5, radius, radius * ratio, 0, 0, Math.PI * 2);
    }
    previous = row;
  }
  ctx.fillStyle = p.unlit;
  ctx.fill(dim);
  ctx.fillStyle = p.paper;
  ctx.fill(lit);

  const step = 368 / coarse.length;
  for (let i = 0; i < coarse.length; i++) {
    const level = Math.round(coarse[i] * 15);
    const crest = peak(frames, 'coarse', i, 11);
    const cap = crest > 0.03 ? Math.min(14, Math.round(crest * 15)) : -1;
    for (let j = 0; j < 15; j++) {
      ctx.fillStyle = j === cap ? p.paper : j < level ? p.pocket : p.unlit;
      ctx.fillRect(16 + step * i, 181 - 5.75 * j, step - 3, 4.2);
    }
  }
  frequencyAxis(ctx, 199, p.paper, 16);
}

// Each column is a 1/30 s slice of the same data Terrain uses. Reuse the
// raster, rebuilding the colour ramp only when the palette changes.
export function makeSpectrogram(p, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  let segment = 0;
  const colors = Array.from({ length: 256 }, (_, i) => {
    if (i > p.memoryStops[segment + 1][0]) segment++;
    const [start, from] = p.memoryStops[segment];
    const [end, to] = p.memoryStops[segment + 1];
    const color = mix(from, to, (i - start) / (end - start));
    return parseInt(color.slice(1), 16);
  });
  return frames => {
    for (let x = 0; x < width; x++) {
      const column = frames[width - x - 1].fine;
      for (let band = 0; band < height; band++) {
        const i = ((height - 1 - band) * width + x) * 4;
        const color = colors[Math.round(column[band] * 255)];
        pixels.data[i] = color >> 16;
        pixels.data[i + 1] = (color >> 8) & 255;
        pixels.data[i + 2] = color & 255;
        pixels.data[i + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  };
}

function memory(ctx, frames, p, spectrogram) {
  const left = 42, right = 390;
  const dx = (right - left) / (frames.length - 1);
  label(ctx, 'L', 10, 22, p.label);
  label(ctx, 'R', 10, 66, p.label);
  line(ctx, left, 44, right, 44, p.center);
  for (const channel of ['left', 'right']) {
    const sign = channel === 'left' ? -1 : 1;
    const peakKey = channel + 'Peak', rmsKey = channel + 'Rms';
    ctx.beginPath();
    ctx.moveTo(right, 44);
    for (let i = 0; i < frames.length; i++) ctx.lineTo(right - dx * i, 44 + sign * 40 * frames[i][peakKey]);
    ctx.lineTo(left, 44);
    ctx.fillStyle = sign < 0 ? p.memory : p.ink;
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < frames.length; i++) ctx.lineTo(right - dx * i, 44 + sign * 22 * frames[i][rmsKey]);
    ctx.strokeStyle = p.paper;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  ctx.drawImage(spectrogram(frames), left, 90, right - left, 96);
  for (let j = 0; j < 8; j++) {
    const x = left + (right - left) * j / 8;
    line(ctx, x, 3, x, 85, p.grid);
    line(ctx, x, 90, x, 186, p.grid);
  }
  // The 45 and 100 Hz ticks are only 14 units apart on this log axis.
  const ticks = ctx.canvas.width < 285 * window.devicePixelRatio ? [12000, 1000, 45] : [12000, 1000, 100, 45];
  for (const hz of ticks) {
    const y = 90 + 96 * Math.log(12000 / hz) / Math.log(12000 / 45);
    label(ctx, hz >= 1000 ? hz / 1000 + 'k' : String(hz), 35, y, p.label, 'right');
  }
  line(ctx, right, 4, right, 186, p.ink, 1.6);
  label(ctx, '−4.8 s', left, 203, p.label);
  label(ctx, '−2.4', 216, 203, p.label, 'center');
  label(ctx, 'now', right, 203, p.ink, 'right');
}

export const displays = { terrain, pocket, trace, memory };
