/**
 * Named instruments always live in localStorage. A shared link keeps its
 * draft and active name together in sessionStorage so neither can leak
 * into the original tab, even when the player switches instruments.
 */
export const LIBRARY_KEY = 'clarity.instruments';
const CURRENT_KEY = 'clarity.currentInstrument';
const DOC_KEY = 'clarity.doc';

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

export function createLibrary(storage = globalThis.localStorage, draftStorage = storage) {
  return {
    names() {
      return Object.keys(read(storage)).sort((a, b) => a.localeCompare(b));
    },
    get(name) {
      const library = read(storage);
      return Object.hasOwn(library, name) ? library[name] : null;
    },
    save(name, doc, { asCopy = false } = {}) {
      const library = read(storage);
      if (asCopy && Object.hasOwn(library, name)) return false;
      return write(storage, { ...library, [name]: doc });
    },
    remove(name) {
      const library = read(storage);
      delete library[name];
      if (this.current() === name) this.setCurrent(null);
      return write(storage, library);
    },
    current() {
      try {
        return draftStorage.getItem(CURRENT_KEY) || null;
      } catch (e) {
        return null;
      }
    },
    setCurrent(name) {
      try {
        if (name) draftStorage.setItem(CURRENT_KEY, name);
        else draftStorage.removeItem(CURRENT_KEY);
      } catch (e) {
        // Storage denied: switching still works for this session
      }
    },
    loadDraft() {
      try {
        const saved = JSON.parse(draftStorage.getItem(DOC_KEY));
        return typeof saved?.text === 'string' ? saved.text : null;
      } catch {
        return null;
      }
    },
    autosave(text) {
      try {
        draftStorage.setItem(DOC_KEY, JSON.stringify({ version: 1, text, savedAt: Date.now() }));
      } catch {
        // Storage full or denied. Keep playing without persistence.
      }
    },
    openShared(text) {
      // New tabs can inherit a copy of the opener's sessionStorage.
      this.setCurrent(null);
      this.autosave(text);
    },
    switchTo(name, text, outgoing) {
      const current = this.current();
      if (current && this.get(current) !== null && !this.save(current, outgoing)) return false;
      this.setCurrent(name);
      this.autosave(text);
      return true;
    },
  };
}
