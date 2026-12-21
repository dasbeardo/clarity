import { describe, it, expect } from 'vitest';
import { renameStoredKeys } from '../src/storage-rename.js';

function memory(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

describe('renameStoredKeys', () => {
  it('moves clarity.* keys to hotmix.* and leaves others alone', () => {
    const s = memory({ 'clarity.doc': 'osc', 'clarity.claude-chats': '{}', other: 'x' });
    expect(renameStoredKeys(s)).toBe(2);
    expect(s.dump()).toEqual({ other: 'x', 'hotmix.doc': 'osc', 'hotmix.claude-chats': '{}' });
  });

  it('never overwrites a hotmix.* key that already holds something', () => {
    const s = memory({ 'clarity.doc': 'old', 'hotmix.doc': 'new' });
    renameStoredKeys(s);
    expect(s.dump()).toEqual({ 'hotmix.doc': 'new' });
  });

  it('does nothing the second time', () => {
    const s = memory({ 'clarity.theme': 'ruled' });
    renameStoredKeys(s);
    expect(renameStoredKeys(s)).toBe(0);
    expect(s.dump()).toEqual({ 'hotmix.theme': 'ruled' });
  });
});
