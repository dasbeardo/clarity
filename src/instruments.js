/**
 * Saved instruments: named documents in localStorage, for fast save and
 * switch. The working document still autosaves separately (clarity.doc);
 * this is the user's library of named instruments.
 *
 * Work with no name is never thrown away: before a share link, a starter
 * or another instrument replaces it, it is kept here as "untitled, Dec 17"
 * (see keepUnnamed).
 */
const LIBRARY_KEY = 'clarity.instruments';
const CURRENT_KEY = 'clarity.currentInstrument';
const DOC_KEY = 'clarity.doc';

// The getter itself can throw when the browser blocks site storage.
function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

// A null-prototype map, so a name like "__proto__" or "constructor" is
// just a name
function read(storage) {
  const library = Object.create(null);
  try {
    const raw = storage.getItem(LIBRARY_KEY);
    if (raw === null) return library;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    for (const name of Object.keys(parsed)) {
      if (typeof parsed[name] === 'string') library[name] = parsed[name];
    }
    return library;
  } catch {
    // Don't overwrite an unreadable library with a new, empty one.
    return null;
  }
}

function write(storage, library) {
  try {
    storage.setItem(LIBRARY_KEY, JSON.stringify(library));
    return true;
  } catch (e) {
    return false;
  }
}

/** "untitled, Dec 17", or "untitled, Dec 17 (2)" if that's taken */
export function untitledName(date, names) {
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const base = `untitled, ${day}`;
  const taken = new Set(names);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    if (!taken.has(`${base} (${i})`)) return `${base} (${i})`;
  }
}

export function createLibrary(storage = browserStorage()) {
  // The name belongs to this tab's text. A switch in another tab must
  // never redirect a later save to a different instrument.
  let currentName = null;
  return {
    hasDraftRecord() {
      try { return storage.getItem(DOC_KEY) !== null; } catch { return true; }
    },
    loadDraft() {
      try {
        const draft = JSON.parse(storage.getItem(DOC_KEY));
        if (typeof draft?.text !== 'string') return null;
        // Earlier drafts kept the name in a separate key.
        let name = draft.name;
        if (!Object.hasOwn(draft, 'name')) {
          try { name = storage.getItem(CURRENT_KEY); } catch { /* still restore the text */ }
        }
        currentName = typeof name === 'string' && this.has(name) ? name : null;
        return draft.text;
      } catch {
        return null;
      }
    },
    autosave(text) {
      try {
        // One write keeps a failed autosave from pairing the previous
        // text with the new name on reload.
        storage.setItem(DOC_KEY, JSON.stringify({ version: 1, text, name: currentName, savedAt: Date.now() }));
      } catch {
        return false;
      }
      // Older builds on this origin still read the separate name. Only
      // update that hint after the draft itself was safely stored.
      try {
        if (currentName) storage.setItem(CURRENT_KEY, currentName);
        else storage.removeItem(CURRENT_KEY);
      } catch { /* the new record is self-contained */ }
      return true;
    },
    names() {
      return Object.keys(read(storage) ?? {}).sort((a, b) => a.localeCompare(b));
    },
    get(name) {
      const library = read(storage);
      return library?.[name] ?? null;
    },
    has(name) {
      return this.get(name) !== null;
    },
    save(name, doc) {
      const library = read(storage);
      if (!library) return false;
      library[name] = doc;
      return write(storage, library);
    },
    remove(name) {
      const library = read(storage);
      if (!library) return false;
      delete library[name];
      if (!write(storage, library)) return false;
      if (currentName === name) currentName = null;
      return true;
    },
    /** The name a document is saved under, if any (first by name) */
    findByText(doc) {
      const library = read(storage);
      return this.names().find(name => library?.[name] === doc) ?? null;
    },
    /**
     * Keep unnamed work before something replaces it. Returns
     * { name, created } — created is false when the same text is already
     * in the library — or null when there was nothing worth keeping
     * (blank, or text in `skip`, such as the seed and the starters).
     * Returns { name: null, failed: true } if storage refused it.
     */
    keepUnnamed(doc, { skip = [], date = new Date() } = {}) {
      if (typeof doc !== 'string' || doc.trim() === '' || skip.includes(doc)) return null;
      const existing = this.findByText(doc);
      if (existing !== null) return { name: existing, created: false };
      const name = untitledName(date, this.names());
      return this.save(name, doc) ? { name, created: true } : { name: null, failed: true };
    },
    /** Keep edits before replacing the text, in either direction. */
    keepCurrent(doc, skip = []) {
      const saved = currentName ? this.get(currentName) : null;
      if (saved !== null) {
        if (saved !== doc && !this.save(currentName, doc)) return { failed: true };
        return { name: currentName, named: true, created: false };
      }
      const kept = this.keepUnnamed(doc, { skip });
      return kept ? { ...kept, named: false } : null;
    },
    current() { return currentName; },
    setCurrent(name) { currentName = name; },
  };
}
