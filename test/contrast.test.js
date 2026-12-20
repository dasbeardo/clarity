/**
 * Every theme's text reads on its paper: 4.5:1 for faint text too
 * (comments in the editor, hints, the help footer, scope labels).
 * Riso themes derive their tokens in src/ui/themes.js; the classic dark,
 * light and the riso fallback are token blocks in style.css.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RISO_THEMES, risoTokens, contrast } from '../src/ui/themes.js';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const TEXT = ['--text', '--text-muted', '--text-faint', '--syntax-comment'];

function cssTokens(selector) {
  const block = css.match(new RegExp(`${selector.replace(/[[\]()"]/g, '\\$&')} \\{([^}]*)\\}`))[1];
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2]]));
}

describe('contrast: classic themes in style.css', () => {
  for (const selector of [':root', ':root[data-theme="dark"]', ':root[data-theme="light"]', ':root[data-theme="riso"]']) {
    it(`${selector}: text, muted, faint and comments reach 4.5:1 on its grounds`, () => {
      const tk = cssTokens(selector);
      for (const name of TEXT) {
        for (const ground of ['--bg-surface', '--bg-deep']) {
          expect(contrast(tk[name], tk[ground]), `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});

describe('contrast: riso themes', () => {
  for (const theme of RISO_THEMES) {
    it(`${theme.name}: every text token reaches 4.5:1 on the paper`, () => {
      const tk = risoTokens(theme);
      for (const name of [...TEXT, '--accent-warm', '--syntax-number']) {
        expect(contrast(tk[name], theme.paper), name).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('the second ink alone may not read, so the scope draws marks in the main ink', () => {
    const weak = RISO_THEMES.filter(t => contrast(t.spot, t.paper) < 3);
    expect(weak.length).toBeGreaterThan(0); // sunflower, mint, purple, aqua…
    for (const theme of RISO_THEMES) expect(contrast(theme.ink, theme.paper)).toBeGreaterThanOrEqual(4.5);
  });
});
