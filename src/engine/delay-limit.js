/**
 * Delays in a voice or shared oscillator effect can outlive every held
 * note. Follow the master they feed, even between notes or while an
 * instrument keeps an older snapshot. Different buses remain independent.
 */
const buses = new WeakMap();

/**
 * Feedback stays below runaway (0.95) unless master's limiter is on; then
 * it may reach 1, echoes that never fade, and the limiter guards the output
 */
export function feedbackCap(store) {
  return store.getTriggerAttribute?.('master', 'limiter') === 'on' ? 1 : 0.95;
}

export function setDelayLimit(bus, store) {
  const cap = feedbackCap(store);
  const state = buses.get(bus);
  if (!state) {
    buses.set(bus, { cap, listeners: new Set() });
  } else if (state.cap !== cap) {
    state.cap = cap;
    for (const setCap of state.listeners) setCap(cap);
  }
}

export function followDelayLimit(bus, setCap) {
  const state = buses.get(bus);
  if (!state) return; // master delays are rebuilt with the chain
  state.listeners.add(setCap);
  setCap(state.cap);
  return () => state.listeners.delete(setCap);
}
