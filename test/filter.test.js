import { describe, it, expect } from 'vitest';
import { filterTerms, sectionMatches, completions } from '../src/ui/filter.js';

describe('panel filter', () => {
  it('matches by name or type, any term', () => {
    expect(sectionMatches(filterTerms('osci'), 'lead', 'oscillator')).toBe(true);
    expect(sectionMatches(filterTerms('osci'), 'vibrato', 'lfo')).toBe(false);
    expect(sectionMatches(filterTerms('osc lfo'), 'vibrato', 'lfo')).toBe(true);
    expect(sectionMatches(filterTerms('LEAD'), 'lead', 'oscillator')).toBe(true);
    expect(sectionMatches(filterTerms('  '), 'x', 'y')).toBe(true);
  });

  it('completes recents first, then types, then names', () => {
    const vocab = { recent: ['osc lfo', 'bass'], types: ['lfo', 'oscillator'], names: ['lead', 'lfo1'] };
    expect(completions('os', vocab)).toEqual(['osc lfo', 'oscillator']);
    expect(completions('l', vocab)).toEqual(['lfo', 'lead', 'lfo1']);
    expect(completions('osc l', vocab)).toEqual(['osc lfo', 'osc lead', 'osc lfo1']);
    expect(completions('', vocab)).toEqual(['osc lfo', 'bass']);
  });
});
