import { writeBackChange, writeBackLine } from './write-back.js';

function scale(raw, metadata) {
  const min = metadata.min ?? 0;
  const range = (metadata.max ?? 100) - min;
  const value = min + (raw / 127) * range;
  const precision = range <= 1 ? 100 : range <= 20 ? 10 : 1;
  return Math.round(value * precision) / precision;
}

// A knob can send many messages between frames. Resolve all destinations
// against one fresh parse and write one change set with no duplicate ranges.
// An intervening edit wins over every knob still waiting for that frame.
export function createMidiControls({ snapshot, apply, schedule = requestAnimationFrame }) {
  const pending = new Map();
  let queued = false;

  function flush() {
    queued = false;
    if (!pending.size) return;
    const current = snapshot();
    const values = new Map();
    if (current) {
      for (const [number, raw] of pending) {
        const target = current.store.getTriggerAttribute(`cc_${number}`, 'controls');
        const name = target?.value ?? target;
        if (!name) continue;
        const metadata = current.store.getVariableMetadata(name);
        if (metadata) values.set(name, scale(raw, metadata));
      }
    }
    pending.clear();
    if (!values.size) return;

    const { doc, sourceMap } = current;
    const changes = [];
    for (const [name, value] of values) {
      const line = writeBackLine(sourceMap.lines, { kind: 'variable', name });
      if (line == null || line > doc.lines) continue;
      const change = writeBackChange(doc.line(line), 'variable', value, doc.length);
      if (change && doc.sliceString(change.from, change.to) !== change.insert) changes.push(change);
    }
    if (changes.length) apply(changes.sort((a, b) => a.from - b.from));
  }

  return {
    move(number, raw) {
      // Preserve arrival order when two knobs control the same variable.
      pending.delete(number);
      pending.set(number, raw);
      if (queued) return;
      queued = true;
      schedule(flush);
    },
    clear() { pending.clear(); },
  };
}
