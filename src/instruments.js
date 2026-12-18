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

// A null-prototype map, so a name like "__proto__" or "constructor" is
// just a name
function read(storage) {
  const library = Object.create(null);
  try {
    const raw = storage.getItem(LIBRARY_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const name of Object.keys(parsed)) {
        if (typeof parsed[name] === 'string') library[name] = parsed[name];
      }
    }
  } catch (e) {
    // Corrupt storage reads as an empty library
  }
  return library;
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

function browserStorage() {
  // The getter itself can throw when site storage is blocked.
  try { return globalThis.localStorage; } catch { return null; }
}

export function createLibrary(storage = browserStorage()) {
  return {
    names() {
      return Object.keys(read(storage)).sort((a, b) => a.localeCompare(b));
    },
    get(name) {
      const library = read(storage);
      return Object.hasOwn(library, name) ? library[name] : null;
    },
    has(name) {
      return Object.hasOwn(read(storage), name);
    },
    save(name, doc) {
      const library = read(storage);
      library[name] = doc;
      return write(storage, library);
    },
    remove(name) {
      const library = read(storage);
      delete library[name];
      if (this.current() === name) this.setCurrent(null);
      return write(storage, library);
    },
    /** The name a document is saved under, if any (first by name) */
    findByText(doc) {
      const library = read(storage);
      return this.names().find(name => library[name] === doc) ?? null;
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
    keepCurrent(name, doc, skip = []) {
      if (name && this.has(name)) {
        return this.get(name) === doc || this.save(name, doc)
          ? { name, named: true, created: false } : { failed: true };
      }
      const kept = this.keepUnnamed(doc, { skip });
      return kept ? { ...kept, named: false } : null;
    },
    current() {
      try {
        return storage.getItem(CURRENT_KEY) || null;
      } catch (e) {
        return null;
      }
    },
    setCurrent(name) {
      try {
        if (name) storage.setItem(CURRENT_KEY, name);
        else storage.removeItem(CURRENT_KEY);
      } catch (e) {
        // Storage denied: switching still works for this session
      }
    },
  };
}
