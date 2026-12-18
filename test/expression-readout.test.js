import { it, expect } from 'vitest';
import { expressionReadout } from '../src/ui/panel-layout.js';

it('keeps derived values readable in a narrow panel', () => {
  expect(expressionReadout(25 - (66 - 25) * 17 / 51)).toBe(11.33);
  expect(expressionReadout(0.1 + 0.2)).toBe(0.3);
  expect(expressionReadout(-1 / 3)).toBe(-0.3333);
  expect(expressionReadout(16384.536)).toBe(16384.5);
});

it('preserves quiet settings, whole numbers and absent values', () => {
  expect(expressionReadout(0.00001234)).toBe(0.00001234);
  expect(expressionReadout(19999)).toBe(19999);
  expect(expressionReadout(null)).toBeNull();
  expect(expressionReadout(undefined)).toBeUndefined();
});
