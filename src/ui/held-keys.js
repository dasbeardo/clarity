// The computer keyboard and the on-screen piano can hold the same key.
// Physical codes are strings, pointer IDs are numbers. The first owner
// starts a note or modifier, the last releases it. MIDI has its own gates.
export function createHeldKeys(press, release) {
  const owners = new Map();

  function held(key) {
    for (const value of owners.values()) if (value === key) return true;
    return false;
  }

  function up(id) {
    if (!owners.has(id)) return false;
    const key = owners.get(id);
    owners.delete(id);
    if (!held(key)) release(key);
    return true;
  }

  return {
    down(id, key) {
      if (owners.has(id)) return true; // key repeat
      if (!held(key) && !press(key)) return false;
      owners.set(id, key);
      return true;
    },

    up,

    clearPhysical() {
      for (const id of owners.keys()) if (typeof id === 'string') up(id);
    },

    clear() {
      const keys = new Set(owners.values());
      owners.clear();
      for (const key of keys) release(key);
    },
  };
}
