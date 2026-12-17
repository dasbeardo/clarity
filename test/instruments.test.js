import { describe, it, expect } from 'vitest';
import { createLibrary, untitledName } from '../src/instruments.js';
import { encodeShare, decodeShare, sharePayload } from '../src/share.js';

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

  it('reads the payload from the address bar hash', () => {
    expect(sharePayload('#doc=abc')).toBe('abc');
    expect(sharePayload('#other')).toBe(null);
    expect(sharePayload('')).toBe(null);
  });
});
