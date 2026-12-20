// The paper rolls are time/pitch plots of the same events we send to LoopPlayer.
// Use device pixels for the hairlines but place all marks in CSS pixels.
import { beats, names } from './score.js';
import { CHORD_DEFINITIONS } from '../../src/dsl/chords.js';

const intervals = new Map(CHORD_DEFINITIONS.map((c) => [c.name, c.semitones]));
function surface(canvas) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return null;
  const d = Math.min(devicePixelRatio || 1, 3);
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
    canvas.width = Math.round(w * d);
    canvas.height = Math.round(h * d);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
export function ink() {
  const css = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    ['ink', 'paper', 'a', 'b', 'accent', 'hair', 'sub'].map((k) => [
      k,
      css.getPropertyValue('--' + k).trim(),
    ]),
  );
}
export function roll(canvas, track, color, palette, clock, ghost) {
  const sheet = surface(canvas);
  if (!sheet) return;
  const { ctx: c, w, h } = sheet;
  const n = beats(track);
  const notes = track.events.flatMap((e) =>
    e.midi == null
      ? []
      : (intervals.get(e.chord) || [0]).map((delta) => ({
          x: e.start / track.length,
          width: e.duration / track.length,
          y: e.midi + delta,
        })),
  );
  const old = ghost?.events.filter((e) => e.midi != null) || [];
  const pitches = [...notes.map((e) => e.y), ...old.map((e) => e.midi)];
  const hi = Math.max(...pitches),
    lo = Math.min(...pitches);
  const span = Math.max(hi - lo, 8);
  const k = (h - 31) / span;
  const cursor = clock == null ? -1 : (clock % n) / n;
  const end = h - 13;
  c.fillStyle = palette.ink;
  for (let i = 0; i <= n * 4; i++) {
    const x = Math.round(((w - 1) * i) / (4 * n));
    if (i % 16 === 0) {
      c.globalAlpha = 0.22;
      c.fillRect(x, 2, 0.8, end - 2);
    }
    c.globalAlpha = i % 16 === 0 ? 0.9 : i % 4 === 0 ? 0.5 : 0.28;
    c.fillRect(x, end, 0.95, i % 16 === 0 ? 10 : i % 4 === 0 ? 6 : 2.5);
  }
  c.globalAlpha = 1;
  const height = Math.min(8, Math.max(3.25, k * 1.48));
  c.fillStyle = palette.b;
  c.globalAlpha = 0.29;
  for (const e of old) {
    const y = 1 + (end - 1) / 2 + ((hi + lo) / 2 - e.midi) * k;
    c.fillRect((e.start / ghost.length) * w, y - 1.5, Math.max(1, (e.duration / ghost.length) * w - 1.4), 3);
  }
  c.globalAlpha = 1;
  for (const e of notes) {
    const y = 1 + (end - 1) / 2 + ((hi + lo) / 2 - e.y) * k;
    const active = cursor >= e.x && cursor < e.x + e.width;
    const x = Math.round(e.x * w),
      width = Math.max(1, Math.round(e.width * w) - 1.4);
    c.fillStyle = active ? palette.ink : color;
    c.fillRect(x, y - height / 2, width, height);
    if (width > 10) {
      c.fillStyle = palette.ink;
      c.globalAlpha = 0.58;
      c.fillRect(x, y - height / 2, 1.15, height);
      c.globalAlpha = 1;
    }
  }
  if (cursor >= 0) {
    c.fillStyle = palette.ink;
    c.fillRect(cursor * (w - 2), 0, 1.75, end + 9);
    c.fillRect(cursor * (w - 2) - 2, 0, 5.75, 3.5);
  }
}

export function tuner(canvas, selected, palette, mode, original) {
  const sheet = surface(canvas);
  if (!sheet) return;
  const { ctx: c, w, h } = sheet;
  const middle = w / 2,
    cy = h - 12;
  const rx = w / 2 - 30,
    ry = h - 29;
  const pos = (a) => (-0.4375 + 0.875 * a) * Math.PI;
  const dot = (a, ratio) => [middle + rx * ratio * Math.sin(pos(a)), cy - ry * ratio * Math.cos(pos(a))];
  function line(p, q, color, weight) {
    c.strokeStyle = color;
    c.lineWidth = weight;
    c.beginPath();
    c.moveTo(...p);
    c.lineTo(...q);
    c.stroke();
  }
  for (let i = 0; i <= 50; i++)
    line(
      dot(i / 50, 0.8),
      dot(i / 50, i % 10 === 0 ? 0.6 : i % 5 === 0 ? 0.703 : 0.757),
      palette.ink,
      i % 10 === 0 ? 2 : 1,
    );
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const marks = mode === 'notes' ? ['keys', 'bass', 'lead', 'horizon', 'melody', 'chords'] : names;
  marks.forEach((name, i) => {
    c.font = (i === selected ? '800 ' : '550 ') + (w > 440 ? '16' : '13') + 'px Archivo';
    const [x, y] = dot(i / 5, 0.992);
    if (i === selected) {
      c.fillStyle = palette.a;
      c.fillRect(x - c.measureText(name).width / 2 - 3, y + 1, c.measureText(name).width + 6, 6);
    }
    c.fillStyle = palette.ink;
    c.fillText(name, x, y);
  });
  if (original !== selected) {
    c.setLineDash([4, 4]);
    line([middle, cy], dot(original / 5, 0.79), palette.b, 1.8);
    c.setLineDash([]);
  }
  line([middle, cy], dot(selected / 5, 0.827), palette.accent, 4.5);
  c.fillStyle = palette.ink;
  c.beginPath();
  c.arc(middle, cy, 10, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = palette.paper;
  c.beginPath();
  c.arc(middle, cy, 2.4, 0, Math.PI * 2);
  c.fill();
}

export function miniature(canvas, track, color) {
  const sheet = surface(canvas);
  if (!sheet) return;
  const { ctx, w, h } = sheet;
  const notes = track.events.flatMap((e) =>
    e.midi == null
      ? []
      : (intervals.get(e.chord) || [0]).map((t) => ({
          y: e.midi + t,
          x: e.start / track.length,
          width: e.duration / track.length,
        })),
  );
  const hi = Math.max(...notes.map((n) => n.y)),
    lo = Math.min(...notes.map((n) => n.y));
  const scale = (h - 5) / Math.max(hi - lo, 8);
  ctx.fillStyle = color;
  for (const n of notes)
    ctx.fillRect(
      Math.floor(n.x * w),
      Math.round(h / 2 - 1.5 + ((hi + lo) / 2 - n.y) * scale),
      Math.max(1.5, Math.floor(n.width * w - 1)),
      3,
    );
}
