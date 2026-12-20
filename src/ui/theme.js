/**
 * Design tokens live in style.css as CSS custom properties (the classic
 * themes) or are set by src/ui/themes.js (the Riso themes). This module is the ONE way JS consumers (canvas
 * visualizer, anything that can't use var()) read them, so the palette has
 * a single source of truth and follows theme changes.
 */

import { mix, onThemeApplied } from './themes.js';

export function token(name, fallback = '') {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

const PALETTE_NAMES = ['yellow', 'blue', 'green', 'red', 'pink', 'orange'];

// A palette name or any CSS colour, as #rrggbb (mix() reads hex), or null
let probe = null;
export function canvasColor(name) {
  if (!name) return null;
  const value = String(name).trim();
  if (PALETTE_NAMES.includes(value)) return token('--spray-' + value) || null;
  probe ??= document.createElement('canvas').getContext('2d');
  probe.fillStyle = '#000001';
  probe.fillStyle = value;
  const hex = probe.fillStyle;
  return hex === '#000001' || !hex.startsWith('#') ? null : hex;
}

/**
 * The display's colours. `display` holds the document's display section:
 * `front` fills the front slice of Terrain; `slices` is plain, colors (the
 * whole palette in order) or a list of colours each slice takes in turn.
 */
export function visualizerPalette(display = {}) {
  const paper = token('--bg-surface', '#282a2e');
  const ink = token('--text', '#c5c8c6');
  const spot = token('--spot') || token('--accent', '#5fd3bc');
  const front = canvasColor(display.front) || spot;
  const words = !display.slices || display.slices === 'plain' ? []
    : display.slices === 'colors' ? PALETTE_NAMES : String(display.slices).split(/\s+/);
  const slices = words.map(canvasColor).filter(Boolean);
  // Ruled: black contours on white paper, the front ridge in magenta
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'ruled') {
    const magenta = canvasColor(display.front) || token('--magenta', '#ec008c');
    return {
      paper, ink,
      grid: ink,
      center: mix(paper, ink, 0.5),
      label: token('--text-muted', '#777777'),
      ridge: paper,
      contours: Array.from({ length: 27 }, (_, i) => i === 26 ? magenta : mix(paper, ink, 0.45 + i / 26 * 0.55)),
      slices,
      trace: magenta,
      blend: 'multiply',
    };
  }
  return {
    paper, ink,
    grid: mix(paper, ink, 0.15),
    center: mix(paper, ink, 0.38),
    label: token('--text-muted', '#9a9e9c'),
    ridge: mix(paper, front, 0.6),
    // Older terrain slices fade toward the paper; the newest is full ink.
    contours: Array.from({ length: 27 }, (_, i) => i === 26 ? ink : mix(paper, ink, 0.35 + i / 26 * 0.65)),
    // Coloured slices, in the order they are handed out; empty when plain
    slices,
    trace: spot,
    // How the second ink prints over the first (multiply on light paper)
    blend: token('--spot-blend') || 'source-over',
  };
}

/** Re-read tokens when a theme is chosen. */
export function onThemeChange(handler) {
  onThemeApplied(handler);
}
