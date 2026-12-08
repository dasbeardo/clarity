/**
 * Design tokens live in style.css as CSS custom properties (including the
 * light-theme overrides). This module is the ONE way JS consumers (canvas
 * visualizer, anything that can't use var()) read them, so the palette has
 * a single source of truth and follows theme changes.
 */

import { onThemeApplied } from './themes.js';

export function token(name, fallback = '') {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function visualizerPalette() {
  return {
    background: token('--bg-surface', '#282a2e'),
    grid: token('--border', '#33363a'),
    centerLine: token('--border-strong', '#44484d'),
    waveform: token('--accent', '#5fd3bc'),
    // Riso themes draw the spectrum in the second ink
    spectrum: token('--spot') || token('--syntax-name', '#81a2be'),
    label: token('--text-faint', '#969896'),
    font: token('--font-mono', '"JetBrains Mono", monospace'),
  };
}

/** Re-read tokens when the OS theme flips or a theme is chosen. */
export function onThemeChange(handler) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', handler);
  onThemeApplied(handler);
}
