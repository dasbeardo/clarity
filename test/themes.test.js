import { describe, it, expect } from 'vitest';
import { RISO_THEMES, ALL_THEMES, risoTokens, contrast, themeCommands, THEMES_ENABLED } from '../src/ui/themes.js';

describe('riso themes', () => {
  it('have unique ids', () => {
    const ids = ALL_THEMES.map(t => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const theme of RISO_THEMES) {
    it(`${theme.name}: text reads on its paper`, () => {
      const tk = risoTokens(theme);
      expect(contrast(tk['--text'], tk['--paper'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tk['--text-muted'], tk['--paper'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tk['--syntax-number'], tk['--paper'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tk['--text-faint'], tk['--paper'])).toBeGreaterThanOrEqual(3);
    });
  }

  it('offer one palette command per theme (none while themes are put away)', () => {
    const cmds = themeCommands();
    expect(cmds).toHaveLength(THEMES_ENABLED ? ALL_THEMES.length : 0);
    expect(cmds.every(c => c.name.startsWith('Theme: ') && typeof c.run === 'function')).toBe(true);
  });
});
