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
    down(id, key, ...strike) {
      if (owners.has(id)) return true; // key repeat
      if (!held(key) && !press(key, ...strike)) return false;
      owners.set(id, key);
      return true;
    },

    // A slide moves one owner. Other hands can still be holding either key.
    keyOf(id) { return owners.get(id); },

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

// A piano key is a velocity surface on glass. Keep a usable soft end,
// and let a finger reach full strength before the bottom edge.
export function keyVelocity(fraction) {
  return Math.round(51 + 76 * Math.max(0, Math.min(1, (fraction - .06) / .86)));
}
