import { describe, it, expect, vi } from 'vitest';
import { createLibrary, untitledName } from '../src/instruments.js';
import { encodeShare, decodeShare, sharePayload, starterName } from '../src/share.js';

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

  it('starts without persistence when the browser blocks even reading localStorage', () => {
    const initial = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
      const lib = createLibrary();
      expect(lib.names()).toEqual([]);
      expect(lib.save('patch', 'instrument sky')).toBe(false);
    } finally {
      if (initial) Object.defineProperty(globalThis, 'localStorage', initial);
      else delete globalThis.localStorage;
    }
  });

  it('survives corrupt storage', () => {
    const storage = memoryStorage();
    storage.setItem('clarity.instruments', '{not json');
    expect(createLibrary(storage).names()).toEqual([]);
  });

  it('treats __proto__ and constructor as ordinary names', () => {
    const lib = createLibrary(memoryStorage());
    expect(lib.get('constructor')).toBe(null);
    expect(lib.save('__proto__', 'master')).toBe(true);
    expect(lib.get('__proto__')).toBe('master');
    expect(lib.names()).toEqual(['__proto__']);
  });
});

describe('Keeping unnamed work', () => {
  const dec17 = new Date(2026, 11, 17, 12);

  it('names it untitled with the date, numbering repeats', () => {
    expect(untitledName(dec17, [])).toBe('untitled, Dec 17');
    expect(untitledName(dec17, ['untitled, Dec 17'])).toBe('untitled, Dec 17 (2)');
    expect(untitledName(dec17, ['untitled, Dec 17', 'untitled, Dec 17 (2)'])).toBe('untitled, Dec 17 (3)');
  });

  it('keeps work in the library before it is replaced', () => {
    const lib = createLibrary(memoryStorage());
    const kept = lib.keepUnnamed('oscillator mine', { date: dec17 });
    expect(kept).toEqual({ name: 'untitled, Dec 17', created: true });
    expect(lib.get('untitled, Dec 17')).toBe('oscillator mine');
    expect(lib.current()).toBe(null);
  });

  it('skips blank text and text that can be opened again', () => {
    const lib = createLibrary(memoryStorage());
    expect(lib.keepUnnamed('  \n')).toBe(null);
    expect(lib.keepUnnamed('seed text', { skip: ['seed text'] })).toBe(null);
    expect(lib.names()).toEqual([]);
  });

  it('does not keep a second copy of text already saved', () => {
    const lib = createLibrary(memoryStorage());
    lib.save('pad', 'master\n  volume 70');
    expect(lib.keepUnnamed('master\n  volume 70', { date: dec17 })).toEqual({ name: 'pad', created: false });
    expect(lib.names()).toEqual(['pad']);
  });

  it('reports when storage refuses it', () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new Error('quota'); };
    expect(createLibrary(storage).keepUnnamed('oscillator mine')).toEqual({ name: null, failed: true });
  });
});

describe('Share links', () => {
  const doc = '# a long instrument ' + 'é♪ '.repeat(10) + '\n' +
    Array.from({ length: 80 }, (_, i) => `oscillator o${i}\n  wave sine\n  volume 50`).join('\n');

  it('round-trips through a compressed link', async () => {
    const payload = await encodeShare(doc);
    expect(payload.startsWith('z.')).toBe(true);
    expect(payload).toMatch(/^[\w.-]+$/); // URL-safe, nothing for a chat app to escape
    expect(await decodeShare(payload)).toBe(doc);
  });

  it('is much shorter than the old base64 link', async () => {
    const legacy = btoa(unescape(encodeURIComponent(doc)));
    expect((await encodeShare(doc)).length).toBeLessThan(legacy.length / 4);
  });

  it('still opens old base64 links', async () => {
    const legacy = btoa(unescape(encodeURIComponent('master\n  volume 70 # é')));
    expect(await decodeShare(legacy)).toBe('master\n  volume 70 # é');
  });

  it('rejects a link cut short', async () => {
    const payload = await encodeShare(doc);
    await expect(decodeShare(payload.slice(0, payload.length / 2))).rejects.toThrow();
  });

  it('opens a preview starter only on a fresh visit without a saved draft or link', () => {
    expect(starterName('', null, 'daybreak')).toBe('daybreak');
    expect(starterName('', null)).toBeUndefined();
    for (const saved of ['', 'oscillator mine']) {
      expect(starterName('', saved, 'daybreak')).toBeUndefined();
      expect(starterName('#starter=first+light', saved, 'daybreak')).toBe('first light');
    }
    expect(starterName('#doc=z.abc', null, 'daybreak')).toBeUndefined();
    expect(starterName('#other', null, 'daybreak')).toBeUndefined();
  });

  it('reads the payload from the address bar hash', () => {
    expect(sharePayload('#doc=abc')).toBe('abc');
    expect(sharePayload('#other')).toBe(null);
    expect(sharePayload('')).toBe(null);
  });
});

describe('Drafts and document switches', () => {
  const full = () => { throw new Error('quota'); };

  it('only suggests a starter when storage is available and empty', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    expect(lib.hasDraftRecord()).toBe(false);
    storage.setItem('clarity.doc', '{malformed');
    expect(lib.loadDraft()).toBeNull();
    expect(lib.hasDraftRecord()).toBe(true);
    expect(createLibrary(null).hasDraftRecord()).toBe(true);
  });

  it('survives the localStorage getter itself throwing', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: full });
      const lib = createLibrary();
      expect(lib.loadDraft()).toBe(null);
      expect(lib.names()).toEqual([]);
      expect(lib.autosave('edited')).toBe(false);
      expect(lib.keepCurrent('edited')).toMatchObject({ failed: true });
      expect(lib.keepCurrent('seed', ['seed'])).toBe(null);
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else delete globalThis.localStorage;
    }
  });

  it('does not replace an unreadable library or report a successful delete', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    storage.setItem('clarity.instruments', '{broken');
    expect(lib.save('bells', 'new')).toBe(false);
    expect(lib.remove('bells')).toBe(false);
    expect(storage.getItem('clarity.instruments')).toBe('{broken');
  });

  it('restores an earlier draft, including an empty edit, then keeps the name with the text', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    lib.save('bells', 'old');
    storage.setItem('clarity.doc', JSON.stringify({ version: 1, text: '' }));
    storage.setItem('clarity.currentInstrument', 'bells');
    expect(lib.loadDraft()).toBe('');
    expect(lib.current()).toBe('bells');
    lib.setCurrent(null);
    expect(lib.autosave('unnamed')).toBe(true);
    expect(storage.getItem('clarity.currentInstrument')).toBe(null);
    const reopened = createLibrary(storage);
    expect(reopened.loadDraft()).toBe('unnamed');
    expect(reopened.current()).toBe(null);
  });

  it('keeps the previous name and text together if the next autosave fails', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    lib.save('bells', 'old');
    lib.setCurrent('bells');
    lib.autosave('edited');
    storage.setItem = full;
    lib.setCurrent(null);
    expect(lib.autosave('starter')).toBe(false);
    expect(storage.getItem('clarity.currentInstrument')).toBe('bells');
    expect(lib.current()).toBe(null);
    const reopened = createLibrary(storage);
    expect(reopened.loadDraft()).toBe('edited');
    expect(reopened.current()).toBe('bells');
  });

  it('recovers the text even if an old draft’s separate name cannot be read', () => {
    const storage = memoryStorage();
    storage.setItem('clarity.doc', JSON.stringify({ version: 1, text: 'unfinished' }));
    const read = storage.getItem;
    storage.getItem = key => key === 'clarity.currentInstrument' ? full() : read(key);
    const lib = createLibrary(storage);
    expect(lib.loadDraft()).toBe('unfinished');
    expect(lib.current()).toBe(null);
  });

  it('does not move a save to a name chosen in another tab', () => {
    const storage = memoryStorage();
    const a = createLibrary(storage);
    const b = createLibrary(storage);
    a.save('bass', 'one');
    b.save('lead', 'two');
    a.setCurrent('bass');
    b.setCurrent('lead');
    b.autosave('two');
    expect(a.keepCurrent('three')).toMatchObject({ name: 'bass', named: true });
    expect(b.get('lead')).toBe('two');
    expect(a.get('bass')).toBe('three');
  });

  it('blocks a switch on a failed named save and leaves an unchanged score switchable', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    lib.save('bells', 'original');
    lib.setCurrent('bells');
    storage.setItem = full;
    expect(lib.keepCurrent('edit')).toMatchObject({ failed: true });
    expect(lib.remove('bells')).toBe(false);
    expect(lib.get('bells')).toBe('original');
    expect(lib.current()).toBe('bells');
    expect(lib.keepCurrent('original')).toMatchObject({ name: 'bells', named: true });
  });

  it('a failed Go Back leaves both the temporary copy and the latest draft recoverable', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    const kept = lib.keepCurrent('my draft');
    expect(kept).toMatchObject({ named: false, created: true });
    lib.autosave('edited starter');
    const write = storage.setItem;
    storage.setItem = full;
    expect(lib.keepCurrent('edited starter', ['starter'])).toMatchObject({ failed: true });
    expect(lib.get(kept.name)).toBe('my draft');
    expect(createLibrary(storage).loadDraft()).toBe('edited starter');
    storage.setItem = write;
    const retry = lib.keepCurrent('edited starter', ['starter']);
    expect(lib.get(retry.name)).toBe('edited starter');
    expect(lib.get(kept.name)).toBe('my draft');
  });
});
