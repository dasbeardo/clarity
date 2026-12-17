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

export function visualizerPalette() {
  const paper = token('--bg-surface', '#282a2e');
  const ink = token('--text', '#c5c8c6');
  const spot = token('--spot') || token('--accent', '#5fd3bc');
  return {
    paper, ink,
    grid: mix(paper, ink, 0.15),
    center: mix(paper, ink, 0.38),
    label: token('--text-muted', '#9a9e9c'),
    ridge: mix(paper, spot, 0.6),
    // Older terrain slices fade toward the paper; the newest is full ink.
    contours: Array.from({ length: 27 }, (_, i) => i === 26 ? ink : mix(paper, ink, 0.35 + i / 26 * 0.65)),
    trace: spot,
  };
}

/** Re-read tokens when a theme is chosen. */
export function onThemeChange(handler) {
  onThemeApplied(handler);
}
