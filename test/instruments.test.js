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

describe('Keeping a score when switching starters', () => {
  it('blocks a failed save for both named and unnamed work without losing the old version', () => {
    const storage = memoryStorage();
    const lib = createLibrary(storage);
    lib.save('piece', 'instrument a');
    storage.setItem = () => { throw new Error('quota'); };
    expect(lib.keepCurrent('piece', 'instrument b').failed).toBe(true);
    expect(lib.keepCurrent(null, 'instrument b').failed).toBe(true);
    expect(lib.get('piece')).toBe('instrument a');
    expect(lib.keepCurrent('piece', 'instrument a')).toMatchObject({ named: true });
    expect(lib.keepCurrent(null, 'seed', ['seed'])).toBe(null);
  });

  it('still encodes a readable link when raw deflate is unavailable', async () => {
    vi.stubGlobal('CompressionStream', class { constructor() { throw new TypeError(); } });
    try {
      const doc = 'instrument dawn\n  voice aurora';
      const payload = await encodeShare(doc);
      expect(payload.startsWith('z.')).toBe(false);
      expect(await decodeShare(payload)).toBe(doc);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
