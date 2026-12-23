import { expect, it } from 'vitest';
import { createLibrary } from '../src/instruments.js';
import { inputsOff, learnedPads } from '../src/midi-inputs.js';

it('can initialize instruments and MIDI when reading localStorage itself throws', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
    const library = createLibrary();
    expect(library.names()).toEqual([]);
    expect(library.keepUnnamed('oscillator unsaved')).toMatchObject({ failed: true });
    expect(inputsOff().size).toBe(0);
    expect(learnedPads('test')).toEqual([]);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
});
