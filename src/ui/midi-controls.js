import { writeBackChange, writeBackLine } from './write-back.js';
import { pickup, supportsPickup } from './midi-pickup.js';

// Keep the path between frames so a quick turn through the target and
// back still catches it. Commit only the final value of each variable.
export function createMidiControls({ snapshot, apply, onPickup, schedule = requestAnimationFrame }) {
  const positions = new Map();
  let pending = [], queued = false, hint = null;

  function feedback(next) {
    if (hint === next) return;
    hint = next;
    onPickup?.(hint);
  }

  function flush() {
    queued = false;
    if (!pending.length) return;
    const current = snapshot();
    if (!current) return reset();
    const { doc, store, sourceMap } = current;
    const values = new Map();
    let waiting = hint;
    for (const event of pending) {
      const { number, port, channel } = event;
      const key = `${port}/${channel}/${number}`;
      const target = store.getTriggerAttribute(`cc_${number}`, 'controls');
      const name = target?.value ?? target;
      const metadata = name && store.getVariableMetadata(name);
      if (!metadata) {
        positions.delete(key);
        continue;
      }
      const value = values.get(name) ?? metadata.value;
      const next = pickup(positions.get(key), event, name, metadata, value);
      positions.set(key, next);
      waiting = next.direction ? next : null;
      if (next.value !== value) values.set(name, next.value);
    }
    pending = [];
    feedback(waiting);
    const changes = [];
    for (const [name, value] of values) {
      if (store.getVariableMetadata(name).value === value) continue;
      const line = writeBackLine(sourceMap.lines, { kind: 'variable', name });
      if (line == null || line > doc.lines) continue;
      const change = writeBackChange(doc.line(line), 'variable', value, doc.length);
      if (change && doc.sliceString(change.from, change.to) !== change.insert) changes.push(change);
    }
    if (changes.length) apply(changes.sort((a, b) => a.from - b.from));
  }

  function move(number, raw, port = '', channel = 0) {
    pending.push({ number, raw, port, channel });
    if (queued) return;
    queued = true;
    schedule(flush);
  }

  function forget(matches) {
    pending = pending.filter(event => !matches(event));
    for (const [key, state] of positions) if (matches(state)) positions.delete(key);
    if (hint && matches(hint)) feedback(null);
  }

  function reset(port, channel) {
    forget(event => port == null || (event.port === port && (channel == null || event.channel === channel)));
  }

  return {
    move,
    reset,
    clear() { pending = []; },
    // Clear a waiting marker even before the next physical movement.
    // Leave unrelated latches and new, unprocessed messages alone.
    reconcile(store) {
      for (const [key, state] of positions) {
        const target = store?.getTriggerAttribute(`cc_${state.number}`, 'controls');
        const meta = store?.getVariableMetadata(state.name);
        if ((target?.value ?? target) === state.name && meta && meta.value === state.value &&
            (meta.min ?? 0) === state.min && (meta.max ?? 100) === state.max) continue;
        positions.delete(key);
        if (hint === state) feedback(null);
      }
    },
    // Learn consumes its gesture. Remember the hardware position but
    // never write the physical value over the player's starting value.
    prime(number, raw, port, channel) {
      if (!supportsPickup(number)) return;
      forget(event => event.number === number);
      move(number, raw, port, channel);
    },
  };
}
