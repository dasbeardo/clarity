/**
 * Design tokens live in style.css as CSS custom properties (including the
 * light-theme overrides). This module is the ONE way JS consumers (canvas
 * visualizer, anything that can't use var()) read them, so the palette has
 * a single source of truth and follows theme changes.
 */

import { mix, onThemeApplied } from './themes.js';

export function token(name, fallback = '') {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function visualizerPalette() {
  const paper = token('--bg-surface', '#282a2e');
  const ink = token('--text', '#c5c8c6');
  const spot = token('--spot') || token('--accent', '#5fd3bc');
  const spray = document.documentElement.dataset.theme === 'spray';
  const accent = color => spray ? token('--spray-' + color, spot) : spot;
  const memory = accent('yellow');
  return {
    paper, ink,
    grid: mix(paper, ink, spray ? 0.14 : 0.15),
    center: mix(paper, ink, 0.38),
    label: spray ? mix(paper, ink, 0.7) : token('--text-muted', '#9a9e9c'),
    ridge: mix(paper, accent('pink'), 0.6),
    contours: Array.from({ length: 27 }, (_, i) =>
      i === 26 ? ink : mix(paper, ink, 0.35 + i / 26 * (spray ? 0.58 : 0.65))),
    trace: accent('orange'),
    pocket: accent('blue'),
    unlit: mix(ink, paper, 0.14),
    memory,
    // Level (0–255) and color. On Spray, leave quiet passages closer
    // to the paper and bring yellow in faster as the signal builds.
    memoryStops: spray
      ? [[0, paper], [51, mix(paper, memory, 0.22)], [102, mix(paper, memory, 0.68)],
         [153, memory], [204, mix(ink, memory, 0.48)], [255, ink]]
      : [[0, paper], [153, memory], [255, ink]],
  };
}

/** Re-read tokens when the OS theme flips or a theme is chosen. */
export function onThemeChange(handler) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', handler);
  onThemeApplied(handler);
}
