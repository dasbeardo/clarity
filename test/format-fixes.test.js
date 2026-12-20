import { describe, it, expect } from 'vitest';
import { initializeChordValues } from '../src/dsl/schemas.js';
import { formatDocument } from '../src/editor/format.js';

initializeChordValues();

const twice = (text) => {
  const once = formatDocument(text);
  expect(formatDocument(once)).toBe(once);
  return once;
};

describe('Format Document: comments before a dedent', () => {
  it('keeps a comment at the end of a block inside it', () => {
    expect(twice('oscillator a\n  volume 10\n  # volume 20\noscillator b\n  volume 90\n')).toBe(
      'oscillator a\n  volume 10\n  # volume 20\n\noscillator b\n  volume 90\n');
  });

  it('keeps a deeper comment at its own level, no deeper than the block allows', () => {
    expect(twice('oscillator a\n  pitch 0\n    modulation v\n    # was w\nlfo v\n  rate 5\n')).toBe(
      'oscillator a\n  pitch 0\n    modulation v\n    # was w\n\nlfo v\n  rate 5\n');
    expect(twice('oscillator a\n  pitch 0\n          # far\nlfo v\n')).toBe(
      'oscillator a\n  pitch 0\n    # far\n\nlfo v\n');
  });

  it('still moves a margin comment with the section below it', () => {
    expect(twice('oscillator x\n  volume 1\n# the filter\nlowpass f\n  frequency 900\n')).toBe(
      'oscillator x\n  volume 1\n\n# the filter\nlowpass f\n  frequency 900\n');
  });

  it('a comment at the end of the document keeps its block', () => {
    expect(twice('oscillator a\n  volume 10\n  # later\n')).toBe('oscillator a\n  volume 10\n  # later\n');
  });
});

describe('Format Document: margin modulation under a header', () => {
  it('leaves one with no setting above it at the margin, the same way twice', () => {
    expect(twice('oscillator a\nmodulation v\n')).toBe('oscillator a\n\nmodulation v\n');
  });

  it('still nests a margin modulation under the attribute above', () => {
    expect(twice('oscillator a\npitch 0\nmodulation vib\n')).toBe('oscillator a\n  pitch 0\n    modulation vib\n');
  });
});
