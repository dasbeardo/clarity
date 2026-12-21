/**
 * Saved state from before the rename lives under clarity.* keys. Once, on
 * the first load after it, each moves to the same key under hotmix.*,
 * unless that key already holds something. Runs before anything reads.
 */
export function renameStoredKeys(storage) {
  if (!storage) return 0;
  const old = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith('clarity.')) old.push(key);
  }
  for (const key of old) {
    const next = `hotmix.${key.slice('clarity.'.length)}`;
    if (storage.getItem(next) === null) storage.setItem(next, storage.getItem(key));
    storage.removeItem(key);
  }
  return old.length;
}

try { renameStoredKeys(globalThis.localStorage); } catch (e) { /* storage blocked: nothing to move */ }
