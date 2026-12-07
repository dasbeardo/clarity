import { describe, it, expect } from 'vitest';
import { createLibrary } from '../src/instruments.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

describe('Instrument library', () => {
  it('saves, lists, switches and deletes', () => {
    const lib = createLibrary(memoryStorage());
    expect(lib.names()).toEqual([]);
    lib.save('pad', 'master\n  volume 70');
    lib.save('arp', 'play\n  mode arp');
    lib.setCurrent('pad');
    expect(lib.names()).toEqual(['arp', 'pad']);
    expect(lib.get('arp')).toBe('play\n  mode arp');
    expect(lib.current()).toBe('pad');
    lib.remove('pad');
    expect(lib.names()).toEqual(['arp']);
    expect(lib.current()).toBe(null);
  });

  it('survives corrupt storage', () => {
    const storage = memoryStorage();
    storage.setItem('clarity.instruments', '{not json');
    expect(createLibrary(storage).names()).toEqual([]);
  });
});
