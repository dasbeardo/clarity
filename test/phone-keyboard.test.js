import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { keyboardOpen } from '../src/ui/layout.js';

describe('the phone keyboard never covers the text (CL-73)', () => {
  it('tells the on-screen keyboard from a toolbar', () => {
    expect(keyboardOpen(844, 844)).toBe(false);
    expect(keyboardOpen(844, 780)).toBe(false); // address bar
    expect(keyboardOpen(844, 500)).toBe(true);  // keyboard up
  });
  it('sizes the phone page to what is visible, and folds the bars while typing', () => {
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-layout="player"\] body \{ height: var\(--visible-height/);
    expect(css).toMatch(/\[data-keyboard="open"\][^{]*\.mode-bar/);
  });
});
