import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_THEME, findTheme, RULED_TOKENS } from '../src/ui/themes.js';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const ruledCss = readFileSync(new URL('../ruled.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// The declarations of ruled.css's `:root[data-theme="ruled"] { ... }` block
function ruledDefaults() {
  const m = /:root\[data-theme="ruled"\]\s*\{([^}]*)\}/.exec(ruledCss);
  if (!m) return null;
  const out = {};
  for (const decl of m[1].split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return out;
}

describe('first paint', () => {
  const theme = findTheme(DEFAULT_THEME);

  it('the page starts in the default theme', () => {
    expect(theme.ruled).toBe(true);
    expect(html).toMatch(/<html[^>]*data-theme="ruled"/);
    expect(html).toContain('<meta name="theme-color" content="#f5f3ee">');
  });

  it("the stylesheet's ruled block is the default theme's tokens", () => {
    const defaults = ruledDefaults();
    expect(defaults).not.toBeNull();
    for (const [name, value] of Object.entries(RULED_TOKENS)) {
      expect(defaults[name], name).toBe(value);
    }
    expect(defaults['color-scheme']).toBe('light');
    // linked after style.css, so its rules win at equal specificity
    expect(html.indexOf('href="ruled.css"')).toBeGreaterThan(html.indexOf('href="style.css"'));
  });

  it('preloads the faces the first screen uses', () => {
    expect(html).toMatch(/rel="preload"[^>]*inter-latin-400-normal\.woff2/);
    expect(html).toMatch(/rel="preload"[^>]*jetbrains-mono-latin-400-normal\.woff2/);
    expect(css).toMatch(/@import '@fontsource\/inter\/400\.css'/);
    expect(css).toMatch(/@import '@fontsource\/jetbrains-mono\/400\.css'/);
  });
});
