/**
 * Themes. The default is ruled (white paper, black hairlines, the process
 * inks for voices and the setting being changed: see RULED_TOKENS). The
 * older looks stay, of two kinds:
 *
 * - classic: the original Tomorrow-Night dark and its light twin, defined
 *   as token blocks in style.css (:root[data-theme="dark"|"light"]).
 * - riso: two inks on a paper stock, like a risograph print. Each is just
 *   three colours; every design token is derived from them here, so a new
 *   riso theme is one line in RISO_THEMES.
 *
 * The chosen theme is saved in localStorage; ?theme=<id> overrides it for
 * one visit (handy for share links and screenshots).
 */

const STORAGE_KEY = 'hotmix.theme';
export const DEFAULT_THEME = 'ruled';

// Themes are mothballed for now: colour comes from the sections (each has
// its own, see src/ui/section-colors.js), so the app wears one fixed look.
// The theme code stays; set this to true to bring back choosing a theme.
export const THEMES_ENABLED = false;

// The fixed look: near-black ink on warm white, concrete grey as the
// second ink, so the bright section colours are the only colour
const SPRAY_THEME = { id: 'spray', name: 'Spray: black + concrete', paper: '#F3F1EC', ink: '#1C1C1C', spot: '#A8A196' };

// paper = stock, ink = the dark/structural ink (all text), spot = the
// second ink (fills, highlights, values). blend: how the spot overprints.
export const RISO_THEMES = [
  SPRAY_THEME,
  { id: 'riso-blue-pink',  name: 'Medium blue + fluorescent pink', paper: '#F4EFE2', ink: '#3255A4', spot: '#FF48B0' },
  { id: 'riso-sunflower',  name: 'Federal blue + sunflower',       paper: '#F6F3EC', ink: '#3D5588', spot: '#FFB511' },
  { id: 'riso-teal',       name: 'Teal + fluorescent orange',      paper: '#FFFFFF', ink: '#00838A', spot: '#FF7477' },
  { id: 'riso-red',        name: 'Black + bright red',             paper: '#EDE8DC', ink: '#1A1A1A', spot: '#F15060' },
  { id: 'riso-mint',       name: 'Burgundy + mint',                paper: '#F5F0E8', ink: '#914E72', spot: '#82D8D5' },
  { id: 'riso-green',      name: 'Hunter green + orange',          paper: '#F4EFE2', ink: '#407060', spot: '#FF6C2F' },
  { id: 'riso-purple',     name: 'Purple + yellow',                paper: '#FFFFFF', ink: '#765BA7', spot: '#FFE800' },
  { id: 'riso-gold',       name: 'Lake + flat gold',               paper: '#F3EEE3', ink: '#235BA8', spot: '#BB8B41' },
  { id: 'riso-brick',      name: 'Brick + cornflower',             paper: '#F6F1EA', ink: '#A75154', spot: '#62A8E5' },
  { id: 'riso-aqua',       name: 'Black + aqua on grey',           paper: '#E2DFD8', ink: '#1A1A1A', spot: '#5EC8E5' },
  { id: 'riso-kraft',      name: 'Federal blue + pink on kraft',   paper: '#E3D3B5', ink: '#3D5588', spot: '#FF48B0' },
  { id: 'riso-night',      name: 'Yellow + pink on black stock',   paper: '#1F1D1B', ink: '#FFE800', spot: '#FF48B0' },
  // Avion mango + Belari coral, on Belari's near-black ink as the stock
  { id: 'riso-mango-coral', name: 'Avion mango + Belari coral',    paper: '#15120D', ink: '#FF9F43', spot: '#FF5340' },
];

// Ruled (Nick, Dec 20, board H2): warm off-white paper (Dec 21), black ink; structure is
// black hairlines only. Cyan, magenta and yellow are the only colours:
// one per sounding voice, and offset copies behind the setting being
// changed. style.css styles :root[data-theme="ruled"].
export const RULED_THEME = { id: 'ruled', name: 'Ruled', ruled: true };
// Night (Nick, Dec 21): the ruled look with the paper and ink swapped:
// warm near-black paper, warm off-white ink. Only what differs from
// RULED_TOKENS is here; ruled.css has the same values for first paint.
// It follows the system until the topbar button picks day or night;
// ?night=1 or ?night=0 sets it for one visit.
const NIGHT_KEY = 'hotmix.night';
export const NIGHT_TOKENS = {
  '--paper': '#161513',
  '--ink': '#ece9e2',
  '--spot-blend': 'screen',
  '--bg-deep': '#161513',
  '--bg-surface': '#161513',
  '--bg-raised': '#161513',
  '--border': '#ece9e2',
  '--border-strong': '#ece9e2',
  '--edge': '#ece9e2',
  '--text': '#ece9e2',
  '--text-body': '#c4c0b8',
  '--text-muted': '#949088',
  '--text-faint': '#949088',
  '--text-off': '#6c6862',
  '--accent': '#ece9e2',
  '--accent-soft': 'rgba(236, 0, 140, 0.28)',
  '--accent-warm-soft': 'rgba(236, 0, 140, 0.22)',
  '--syntax-keyword': '#ece9e2',
  '--syntax-number': '#c4c0b8',
  '--syntax-string': '#c4c0b8',
  '--syntax-name': '#ece9e2',
  '--syntax-comment': '#949088',
  '--syntax-link': '#ff4fb0',
  '--syntax-attr': '#c4c0b8',
  '--module-source': '#ece9e2',
  '--module-modulator': '#ece9e2',
  '--module-processor': '#ece9e2',
  '--module-trigger': '#ece9e2',
  '--module-variable': '#949088',
};

const darkQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

/** Is night on: the saved choice, else the system's. */
export function nightOn() {
  const param = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('night') : null;
  if (param !== null) return param !== '0';
  let saved = null;
  try { saved = localStorage.getItem(NIGHT_KEY); } catch (e) { /* best-effort */ }
  if (saved === 'on') return true;
  if (saved === 'off') return false;
  return !!darkQuery()?.matches;
}

/** Choose day or night and keep the choice. */
export function setNight(on) {
  try { localStorage.setItem(NIGHT_KEY, on ? 'on' : 'off'); } catch (e) { /* best-effort */ }
  applyTheme(current?.id || DEFAULT_THEME, { persist: false });
}

export const RULED_TOKENS = {
  '--paper': '#f5f3ee',
  '--ink': '#000000',
  '--spot': '#ec008c',
  '--spot-blend': 'multiply',
  '--cyan': '#00aeef',
  '--magenta': '#ec008c',
  '--yellow': '#ffde00',
  '--split': '-2px -1px 0 #00aeef, 2px 1px 0 #ec008c, 0.5px 2.5px 0 #ffde00',

  '--bg-deep': '#f5f3ee',
  '--bg-surface': '#f5f3ee',
  '--bg-raised': '#f5f3ee',
  '--border': '#000000',
  '--border-strong': '#000000',
  '--edge': '#000000',

  '--text': '#000000',
  '--text-body': '#444444',
  '--text-muted': '#777777',
  '--text-faint': '#777777',
  '--text-off': '#999999',

  '--accent': '#000000',
  '--accent-soft': 'rgba(236, 0, 140, 0.16)',
  '--accent-warm': '#ec008c',
  '--accent-warm-bright': '#ec008c',
  '--accent-warm-soft': 'rgba(236, 0, 140, 0.12)',

  '--syntax-keyword': '#000000',
  '--syntax-number': '#444444',
  '--syntax-string': '#444444',
  '--syntax-name': '#000000',
  '--syntax-comment': '#777777',
  '--syntax-link': '#ec008c',
  '--syntax-attr': '#444444',

  '--module-source': '#000000',
  '--module-modulator': '#000000',
  '--module-processor': '#000000',
  '--module-trigger': '#000000',
  '--module-variable': '#777777',

  '--font-mono': "'JetBrains Mono', ui-monospace, monospace",
  '--font-ui': "'Inter', ui-sans-serif, system-ui, sans-serif",
};

export const CLASSIC_THEMES = [
  { id: 'dark', name: 'Classic dark' },
  { id: 'light', name: 'Classic light' },
];

const CLASSIC_SWATCHES = {
  dark: ['#1d1f21', '#c5c8c6', '#5fd3bc'],
  light: ['#f6f6f4', '#2c2f31', '#0e8a72'],
};

export const ALL_THEMES = [RULED_THEME, ...RISO_THEMES, ...CLASSIC_THEMES];

// ---------------------------------------------------------------------------
// Colour math
// ---------------------------------------------------------------------------

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** Mix a toward b by t (0 = a, 1 = b). */
export function mix(a, b, t) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
}

function alpha(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Move `color` toward `toward` until it reaches `ratio` against `bg`. */
export function readable(color, bg, toward, ratio) {
  for (let t = 0; t <= 1; t += 0.02) {
    const c = mix(color, toward, t);
    if (contrast(c, bg) >= ratio) return c;
  }
  return toward;
}

// ---------------------------------------------------------------------------
// Riso → tokens
// ---------------------------------------------------------------------------

/** All design tokens for a riso theme, derived from its three colours. */
export function risoTokens({ paper, ink, spot }) {
  const dark = luminance(paper) < 0.2;
  // Spot ink is often too light to read as text (sunflower, mint, aqua on
  // cream); text uses a version pulled toward the ink until it reads.
  const spotText = readable(spot, paper, ink, 4.5);
  const muted = readable(mix(ink, paper, 0.3), paper, ink, 4.5);
  // Faint text (comments, hints, labels) still reads: 4.5:1 like the rest
  const faint = readable(mix(ink, paper, 0.45), paper, ink, 4.5);

  return {
    '--paper': paper,
    '--ink': ink,
    '--spot': spot,
    '--spot-blend': dark ? 'screen' : 'multiply',

    '--bg-deep': paper,
    '--bg-surface': paper,
    '--bg-raised': mix(paper, ink, 0.05),
    '--border': mix(paper, ink, 0.22),
    '--border-strong': mix(paper, ink, 0.5),
    '--edge': ink,

    '--text': ink,
    '--text-muted': muted,
    '--text-faint': faint,

    '--accent': ink,
    '--accent-soft': alpha(spot, dark ? 0.22 : 0.28),
    '--accent-warm': spotText,
    '--accent-warm-bright': spotText,
    '--accent-warm-soft': alpha(spot, dark ? 0.18 : 0.22),

    '--syntax-keyword': ink,
    '--syntax-number': ink,
    '--syntax-string': ink,
    '--syntax-name': ink,
    '--syntax-comment': faint,

    '--module-source': ink,
    '--module-modulator': spot,
    '--module-processor': spot,
    '--module-trigger': ink,
    '--module-variable': faint,

    '--font-mono': "'Archivo Variable', ui-sans-serif, system-ui, sans-serif",
    '--font-ui': "'Archivo Variable', ui-sans-serif, system-ui, sans-serif",
  };
}

const RISO_TOKEN_NAMES = [...new Set([...Object.keys(risoTokens(RISO_THEMES[0])), ...Object.keys(RULED_TOKENS)])];

// ---------------------------------------------------------------------------
// Applying and persisting
// ---------------------------------------------------------------------------

let current = null;
const listeners = new Set();

/** Is this theme a dark one (light text on a dark ground)? */
export function themeIsDark(theme) {
  if (!theme) return false;
  if (theme.ruled) return nightOn();
  return theme.paper ? luminance(theme.paper) < 0.2 : theme.id === 'dark';
}

export function findTheme(id) {
  return ALL_THEMES.find(t => t.id === id) || null;
}

export function currentTheme() {
  return current;
}

// JetBrains Mono is set only in the classic themes, so it is fetched the
// first time one is applied rather than on every load.
let classicFontLoaded = false;
function loadClassicFont() {
  if (classicFontLoaded) return;
  classicFontLoaded = true;
  import('@fontsource/jetbrains-mono/400.css');
  import('@fontsource/jetbrains-mono/500.css');
  import('@fontsource/jetbrains-mono/700.css');
}

export function applyTheme(id, { persist = true } = {}) {
  const theme = findTheme(id) || findTheme(DEFAULT_THEME);
  const root = document.documentElement;

  for (const name of RISO_TOKEN_NAMES) root.style.removeProperty(name);

  if (theme.ruled) {
    root.dataset.theme = 'ruled';
    const night = nightOn();
    if (night) root.dataset.night = ''; else delete root.dataset.night;
    const tokens = night ? { ...RULED_TOKENS, ...NIGHT_TOKENS } : RULED_TOKENS;
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
    root.style.colorScheme = night ? 'dark' : 'light';
  } else if (theme.paper) {
    delete root.dataset.night;
    root.dataset.theme = 'riso';
    const tokens = risoTokens(theme);
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
    root.style.colorScheme = themeIsDark(theme) ? 'dark' : 'light';
  } else {
    delete root.dataset.night;
    root.dataset.theme = theme.id;
    root.style.colorScheme = theme.id;
    loadClassicFont();
  }

  current = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = (theme.ruled ? (nightOn() ? NIGHT_TOKENS : RULED_TOKENS)['--paper'] : theme.paper) || getComputedStyle(root).getPropertyValue('--bg-deep').trim() || meta.content;
  if (persist) {
    try { localStorage.setItem(STORAGE_KEY, theme.id); } catch (e) { /* best-effort */ }
  }
  for (const fn of listeners) fn(theme);
  return theme;
}

// ---------------------------------------------------------------------------
// The one-bit look: an easter egg
// ---------------------------------------------------------------------------

// "hot mix classic" (or the older "clarity classic") on its own line at the margin of the document puts the
// app in black and white with a pixel font, for as long as the line is
// there. It is not listed anywhere on purpose. style.css styles
// :root[data-egg="classic"]: each pane becomes a window on a dithered
// desktop, with a striped title bar, a close box and a hard shadow.
const CLASSIC_LOOK = { id: 'classic', paper: '#FFFFFF', ink: '#000000', spot: '#000000' };
let pixelFontLoaded = false;

export function setClassicLook(on) {
  const root = document.documentElement;
  if (on === (root.dataset.egg === 'classic')) return;
  if (on) {
    if (!pixelFontLoaded) {
      pixelFontLoaded = true;
      import('@fontsource/pixelify-sans/400.css');
      import('@fontsource/pixelify-sans/600.css');
      import('@fontsource/silkscreen/400.css');
    }
    root.dataset.egg = 'classic';
    // (the one-bit look is drawn over the riso rules, whatever the theme)
    root.dataset.theme = 'riso';
    for (const name of RISO_TOKEN_NAMES) root.style.removeProperty(name);
    for (const [name, value] of Object.entries(risoTokens(CLASSIC_LOOK))) root.style.setProperty(name, value);
    root.style.setProperty('--text-faint', '#000000');
    root.style.setProperty('--text-muted', '#000000');
    root.style.setProperty('--font-mono', "'Pixelify Sans', ui-monospace, monospace");
    root.style.setProperty('--font-ui', "'Pixelify Sans', ui-monospace, monospace");
    root.style.colorScheme = 'light';
    for (const fn of listeners) fn(current);
  } else {
    delete root.dataset.egg;
    applyTheme(current?.id || DEFAULT_THEME, { persist: false });
  }
}

/** Saved theme, unless ?theme= names one for this visit. */
export function initTheme() {
  // With no choice saved, night follows the system as it changes
  darkQuery()?.addEventListener?.('change', () => {
    let saved = null;
    try { saved = localStorage.getItem(NIGHT_KEY); } catch (e) { /* ignore */ }
    if (!saved && current) applyTheme(current.id, { persist: false });
  });
  if (!THEMES_ENABLED) return applyTheme(DEFAULT_THEME, { persist: false });
  const param = new URLSearchParams(location.search).get('theme');
  if (param && findTheme(param)) return applyTheme(param, { persist: false });
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) { /* ignore */ }
  return applyTheme(saved && findTheme(saved) ? saved : DEFAULT_THEME, { persist: false });
}

export function onThemeApplied(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Palette commands: "Theme: <name>" for each theme. */
export function themeCommands() {
  if (!THEMES_ENABLED) return [];
  return ALL_THEMES.map(theme => ({
    name: `Theme: ${theme.name}`,
    description: theme.ruled ? 'Black hairlines on white; cyan, magenta and yellow for what is playing'
      : theme.paper
      ? `${theme.ink.toLowerCase()} + ${theme.spot.toLowerCase()} on ${theme.paper.toLowerCase()}`
      : 'The original HOT MIX colours, in JetBrains Mono',
    preview: theme.ruled
      ? { paper: '#f5f3ee', ink: '#000000', spot: '#ec008c', blend: 'multiply', riso: false }
      : theme.paper
      ? { paper: theme.paper, ink: theme.ink, spot: theme.spot, blend: luminance(theme.paper) < 0.2 ? 'screen' : 'multiply', riso: true }
      : { paper: CLASSIC_SWATCHES[theme.id][0], ink: CLASSIC_SWATCHES[theme.id][1], spot: 'transparent', blend: 'normal', riso: false },
    run: () => { applyTheme(theme.id); },
  }));
}
