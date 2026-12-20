import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { topics } from './topics.js';
import { scores, versions } from './revisions.js';
import { empty, order, parseRoute, readReview, route, summary } from './review.js';

describe('comparison links', () => {
  it('pins the order of the choices and separates notes from shareable links', () => {
    const review = { picks: { swap: 0, mapping: 2, drive: 1 }, notes: { swap: 'private thought' } };
    const hash = route('drive', review.picks);
    expect(hash).toBe('#drive~1.1030002');
    expect(parseRoute(hash)).toEqual({ key: 'drive', shared: review.picks });
    expect(summary(review, 'https://example.org/')).toContain('private thought');
    expect(route('drive')).toBe('#drive');
    expect(parseRoute('#drive').shared).toBeUndefined();
  });
  it('round-trips every individual choice and keeps blanks unpicked', () => {
    for (const key of order) {
      topics[key].pick.forEach((_, n) => {
        const picks = { [key]: n };
        expect(parseRoute(route(key, picks))).toEqual({ key, shared: picks });
      });
    }
  });
  it('rejects unsupported, truncated or invalid pick lists as a whole', () => {
    for (const token of ['1.0', '1.4030000', '1.1111114', '1.00a0002', '2.1111111', '1.0000000~2']) {
      expect(parseRoute('#keys~' + token)).toEqual({ key: 'keys', invalid: true });
    }
    expect(parseRoute('#constructor')).toEqual({ key: 'swap' });
    expect(readReview('bad JSON')).toEqual(empty());
    expect(readReview('{"picks":{"swap":"1","keys":0,"fake":3},"notes":{"mapping":true}}'))
      .toEqual({ picks: { keys: 0 }, notes: {} });
  });
  it('requires a working example for every trial', () => {
    expect(order).toEqual(Object.keys(scores));
    for (const key of order) {
      expect(topics[key].intro).toHaveLength(versions.length);
      if (key === 'drive') continue;
      expect(topics[key].try).toBeTruthy();
      for (const { id } of versions.slice(0,2)) {
        expect(existsSync(new URL('./views/' + key + '-' + id + '.png', import.meta.url))).toBe(true);
      }
    }
  });
});

describe('trial isolation', () => {
  const source = readFileSync(new URL('./trial.js', import.meta.url), 'utf8');
  function run(topic) {
    const original = new Map([['clarity.doc', 'outside']]);
    const window = { localStorage: original };
    const navigator = { requestMIDIAccess() { throw new Error('unexpected hardware request'); } };
    runInNewContext(source, { window, navigator, __SCORES__: { swap: 'First Light', drafts: 'volume 38' },
      URLSearchParams, DOMException, location: { search: '?topic=' + topic } });
    expect(window.comparisonIsolated).toBe(true);
    expect(navigator.requestMIDIAccess).toBeUndefined();
    return { original, mem: window.localStorage };
  }
  it('never sees existing scores, and reset removes trial edits', () => {
    const { original, mem } = run('swap');
    mem.setItem('clarity.doc', 'edited locally');
    mem.clear();
    expect(JSON.parse(run('swap').mem.getItem('clarity.doc')).text).toBe('First Light');
    expect(original.get('clarity.doc')).toBe('outside');
  });
  it('rejects writes with a named, edited document still in memory', () => {
    const { original, mem } = run('drafts');
    expect(JSON.parse(mem.getItem('clarity.instruments')).bells).toBe('volume 12');
    expect(JSON.parse(mem.getItem('clarity.doc')).text).toBe('volume 38');
    expect(() => mem.setItem('clarity.doc', 'replacement')).toThrow('Simulated full storage');
    expect(original.get('clarity.doc')).toBe('outside');
  });
});
