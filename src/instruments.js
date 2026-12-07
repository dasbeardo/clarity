/**
 * Saved instruments: named documents in localStorage, for fast save and
 * switch. The working document still autosaves separately (clarity.doc);
 * this is the user's library of named instruments.
 */
const LIBRARY_KEY = 'clarity.instruments';
const CURRENT_KEY = 'clarity.currentInstrument';

function read(storage) {
  try {
    const raw = storage.getItem(LIBRARY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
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

export function createLibrary(storage = globalThis.localStorage) {
  return {
    names() {
      return Object.keys(read(storage)).sort((a, b) => a.localeCompare(b));
    },
    get(name) {
      return read(storage)[name] ?? null;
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
