import { describe, it, expect } from 'vitest';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS } from '../src/dsl/schemas.js';
import { swatchFor } from '../src/ui/section-colors.js';

describe('colours in the panel are swatches (CL-75)', () => {
  it('every section colour asks for swatches', () => {
    expect(COMPONENT_SCHEMAS.oscillator.attributes.color.ui.control).toBe('swatches');
    expect(TRIGGER_SCHEMAS.key.attributes.color.ui.control).toBe('swatches');
  });
  it('a palette name marks its swatch; anything else marks the any-colour one', () => {
    expect(swatchFor('blue')).toEqual({ palette: 'blue', custom: null });
    expect(swatchFor('#123456')).toEqual({ palette: null, custom: '#123456' });
    expect(swatchFor('teal')).toEqual({ palette: null, custom: 'teal' });
    expect(swatchFor(undefined)).toEqual({ palette: null, custom: null });
  });
});
