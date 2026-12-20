// Runs before the app's first import, even on a direct visit to a trial URL.
// No real drafts, theme preferences, chat history or saved parts enter a trial.
const topic = new URLSearchParams(location.search).get('topic');
const scores = __SCORES__;
const text = Object.hasOwn(scores, topic) ? scores[topic] : scores.swap;
const draft = topic === 'drafts';
const name = draft ? 'bells' : null;
const memory = new Map([
  ['clarity.doc', JSON.stringify({ version: 1, name, text })],
  ['clarity.theme', 'spray'],
  ['clarity.engine', 'new'],
]);
if (draft) {
  memory.set('clarity.currentInstrument', name);
  memory.set('clarity.instruments', JSON.stringify({ bells: text.replace('volume 38', 'volume 12') }));
}
Object.defineProperty(window, 'localStorage', {
  value: {
    get length() { return memory.size; },
    getItem(key) { return memory.get(String(key)) ?? null; },
    setItem(key, value) {
      if (draft) throw new DOMException('Simulated full storage', 'QuotaExceededError');
      memory.set(String(key), String(value));
    },
    removeItem(key) { memory.delete(String(key)); },
    key(i) { return [...memory.keys()][i] ?? null; },
    clear() { memory.clear(); },
  },
});
// Keep the mapping UIs available. A comparison never requests a hardware port.
Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined });
window.comparisonIsolated = true;
