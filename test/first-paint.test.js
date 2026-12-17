import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_THEME, findTheme, risoTokens } from '../src/ui/themes.js';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// The declarations of the stylesheet's `:root[data-theme="riso"] { ... }` block
function risoDefaults() {
  const m = /:root\[data-theme="riso"\]\s*\{([^}]*)\}/.exec(css);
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
    expect(theme.paper).toBeTruthy(); // a riso theme
    expect(html).toMatch(/<html[^>]*data-theme="riso"/);
    expect(html).toContain(`<meta name="theme-color" content="${theme.paper}">`);
  });

  it("the stylesheet's riso defaults are the default theme's tokens", () => {
    const defaults = risoDefaults();
    expect(defaults).not.toBeNull();
    for (const [name, value] of Object.entries(risoTokens(theme))) {
      expect(defaults[name], name).toBe(value);
    }
    expect(defaults['color-scheme']).toBe('light');
  });

  it('preloads the two faces the first screen uses', () => {
    expect(html).toMatch(/rel="preload"[^>]*archivo-latin-wdth-normal\.woff2/);
    expect(html).toMatch(/rel="preload"[^>]*fredoka-latin-wdth-normal\.woff2/);
    expect(css).toMatch(/@import '@fontsource-variable\/archivo\/wdth\.css'/);
    expect(css).toMatch(/@import '@fontsource-variable\/fredoka\/wdth\.css'/);
  });
});
