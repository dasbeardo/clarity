// A CC has 128 physical positions. Preserve the written value while
// catching it, even when no position represents that value exactly.
const MAX = 127;

export function supportsPickup(number) {
  return Number.isInteger(number) && number >= 0 && number < 120 && number !== 64;
}

function scale(position, min, max) {
  if (position <= 0) return min;
  if (position >= MAX) return max;
  const range = Math.abs(max - min);
  const precision = range <= 1 ? 100 : range <= 20 ? 10 : 1;
  const value = min + (position / MAX) * (max - min);
  const rounded = Math.round(value * precision) / precision;
  return Math.min(Math.max(min, max), Math.max(Math.min(min, max), rounded));
}

// A fast sweep can cross the target between messages. Anchor that crossing
// to the current value and stretch the remaining travel to both endpoints.
// At either hard stop the knob and score agree again.
function position(raw, anchor) {
  if (!anchor) return raw;
  if (raw < anchor.raw) return raw / anchor.raw * anchor.target;
  return anchor.target + (raw - anchor.raw) / (MAX - anchor.raw) * (MAX - anchor.target);
}

export function pickup(previous, event, name, metadata, value) {
  const { raw, number } = event;
  const min = metadata.min ?? 0;
  const max = metadata.max ?? 100;
  const next = { ...event, name, min, max, value };
  if (min === max) return next;

  // Pedals and channel switches have no continuous travel to pick up.
  if (!supportsPickup(number)) {
    next.value = scale(raw, min, max);
    return next;
  }

  // A remap, edit, undo or another controller moving the same parameter
  // invalidates this knob's catch. Never infer a crossing over that change.
  const same = previous && previous.name === name && previous.value === value &&
    previous.min === min && previous.max === max;
  const end = raw === 0 || raw === MAX;
  if (same && !previous.direction) {
    if (raw === previous.raw) return previous;
    if (!end && previous.anchor) next.anchor = previous.anchor;
    const candidate = scale(position(raw, next.anchor), min, max);
    // Coarse rounding must not nudge a finely written value backwards.
    const rising = (raw - previous.raw) * (max - min) > 0;
    next.value = rising ? Math.max(candidate, value) : Math.min(candidate, value);
    return next;
  }

  const target = Math.min(MAX, Math.max(0, (value - min) / (max - min) * MAX));
  const crossed = same && (previous.raw - target) * (raw - target) <= 0;
  if (crossed && end) {
    next.value = scale(raw, min, max);
  } else if (Math.abs(raw - target) > 0.5 && scale(raw, min, max) !== value) {
    if (crossed) next.anchor = { raw, target };
    else {
      next.direction = raw < target ? 'up' : 'down';
      next.target = Math.round(target);
    }
  }
  return next;
}
