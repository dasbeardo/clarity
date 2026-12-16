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

  it('keeps an edited shared patch and subsequent starter out of the original draft', () => {
    const storage = memoryStorage();
    const tab = memoryStorage();
    const original = createLibrary(storage);
    original.save('pad', 'saved version');
    original.setCurrent('pad');
    original.autosave('unfinished edits');

    const preview = createLibrary(storage, tab);
    preview.setCurrent('pad'); // a tab can inherit session storage from its opener
    preview.openShared('shared patch');
    expect(preview.current()).toBeNull();
    expect(preview.loadDraft()).toBe('shared patch');
    preview.autosave('edited patch');
    const reloaded = createLibrary(storage, tab);
    expect(reloaded.loadDraft()).toBe('edited patch');
    expect(reloaded.switchTo(null, 'starter', reloaded.loadDraft())).toBe(true);
    expect(reloaded.loadDraft()).toBe('starter');

    expect(original.current()).toBe('pad');
    expect(original.loadDraft()).toBe('unfinished edits');
    expect(original.get('pad')).toBe('saved version');
  });

  it('saves shared copies under new names without replacing an unnamed draft', () => {
    const storage = memoryStorage();
    const original = createLibrary(storage);
    original.autosave('my draft');
    original.save('pad', 'original');
    const preview = createLibrary(storage, memoryStorage());
    preview.openShared('shared patch');
    expect(preview.save('pad', preview.loadDraft(), { asCopy: true })).toBe(false);
    expect(preview.save('remix', preview.loadDraft(), { asCopy: true })).toBe(true);
    preview.setCurrent('remix');
    preview.switchTo('pad', preview.get('pad'), 'edited remix');

    expect(original.current()).toBeNull();
    expect(original.loadDraft()).toBe('my draft');
    expect(original.get('pad')).toBe('original');
    expect(original.get('remix')).toBe('edited remix');
  });

  it('keeps the current draft when saving during a switch fails', () => {
    const storage = memoryStorage();
    const library = createLibrary(storage);
    library.save('pad', 'original');
    library.setCurrent('pad');
    library.autosave('my edits');
    storage.setItem = () => { throw new Error('storage full'); };
    expect(library.switchTo(null, 'starter', 'my edits')).toBe(false);
    expect(library.current()).toBe('pad');
    expect(library.loadDraft()).toBe('my edits');
  });
});
