import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { NIGHT_TOKENS, RULED_TOKENS } from '../src/ui/themes.js';

describe('night', () => {
  it('only changes tokens the ruled look has', () => {
    for (const name of Object.keys(NIGHT_TOKENS)) expect(RULED_TOKENS).toHaveProperty(name);
  });

  it('paints the first frame in the same colours the script sets', () => {
    const css = readFileSync(new URL('../ruled.css', import.meta.url), 'utf8');
    const block = css.match(/:root\[data-theme="ruled"\]\[data-night\] \{([^}]*)\}/)[1];
    for (const [name, value] of Object.entries(NIGHT_TOKENS)) expect(block).toContain(`${name}: ${value};`);
  });

  it('has a button in the top bar and a first-paint guess in index.html', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain('data-action="night"');
    expect(html).toContain("localStorage.getItem('hotmix.night')");
    expect(html).toContain(`'${NIGHT_TOKENS['--paper']}'`);
  });
});
