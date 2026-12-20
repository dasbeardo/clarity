/**
 * The new engine's switch. Clarity's own processing (./worklet.js) runs on
 * the audio thread; the classic engine uses the browser's built-in nodes.
 * Everything above the processors (notes, chords, envelopes, modulation,
 * the sequencer) is shared, so the two differ only in how they sound.
 *
 * The worklet loads asynchronously. Until it has, and wherever AudioWorklet
 * is missing, the classic processors are used, so sound never waits on it.
 */

const STORAGE_KEY = 'clarity.engine';
// 'synth' (the default since Dec 20) is the new engine with its notes played
// by the Rust synth in one node (../synth-host.js) instead of a graph of
// nodes per note; 'new' (?engine=new) keeps the graph, for comparison
export const ENGINES = ['new', 'classic', 'synth'];
export const DEFAULT_ENGINE = 'synth';

const state = {
  chosen: readChoice(),
  loaded: new WeakSet(), // contexts whose worklet module is in
  listeners: new Set(),
  problem: null, // why the new engine couldn't load, if it couldn't
};

/** Why the new engine isn't running, or null */
export function engineProblem() {
  return state.problem;
}

function readChoice() {
  try {
    const fromUrl = new URLSearchParams(globalThis.location?.search || '').get('engine');
    if (ENGINES.includes(fromUrl)) return fromUrl;
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    // 'new' was saved only by switching back from classic, when it was the
    // default: it now means the default, the synth
    if (saved === 'new') return DEFAULT_ENGINE;
    if (ENGINES.includes(saved)) return saved;
  } catch (e) { /* no storage: the default */ }
  return DEFAULT_ENGINE;
}

/** The engine chosen ('synth', 'new' or 'classic'), whether or not it can run */
export function chosenEngine() {
  return state.chosen;
}

/** Choose an engine; saved for next time. Listeners rebuild the sound. */
export function chooseEngine(name) {
  if (!ENGINES.includes(name) || name === state.chosen) return;
  state.chosen = name;
  try { globalThis.localStorage?.setItem(STORAGE_KEY, name); } catch (e) { /* fine */ }
  for (const listener of state.listeners) listener(name);
}

/** Be told when the engine changes, or becomes ready: returns an unsubscribe */
export function onEngineChange(listener) {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

/** Whether new processors should be built on this context now */
export function usesNewEngine(ctx) {
  return state.chosen !== 'classic' && !!ctx && state.loaded.has(ctx);
}

/** Whether notes on this context should be played by the synth node */
export function usesSynth(ctx) {
  return state.chosen === 'synth' && !!ctx && state.loaded.has(ctx);
}

/**
 * Load the worklet into a context. `source` is the module's URL, or
 * `{ text }` with its source (the iPhone app, which can't fetch files).
 * Resolves true once loaded; false where AudioWorklet is missing or fails.
 */
export async function loadNewEngine(ctx, source) {
  if (!ctx?.audioWorklet || typeof AudioWorkletNode !== 'function' || !source) {
    state.problem = globalThis.isSecureContext === false
      ? 'AudioWorklet needs a secure page (https)'
      : 'this browser has no AudioWorklet';
    return false;
  }
  if (state.loaded.has(ctx)) return true;
  let url = source;
  let blobUrl = null;
  if (typeof source === 'object' && source.text) {
    blobUrl = URL.createObjectURL(new Blob([source.text], { type: 'text/javascript' }));
    url = blobUrl;
  }
  try {
    await ctx.audioWorklet.addModule(url);
    state.loaded.add(ctx);
    for (const listener of state.listeners) listener(state.chosen);
    return true;
  } catch (e) {
    state.problem = `the worklet didn't load: ${e?.message || e}`;
    return false;
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}

/** For the tests: pretend a context has the worklet loaded */
export function _markLoaded(ctx) {
  state.loaded.add(ctx);
}

/** For the tests: set the choice without storage or listeners */
export function _setChosen(name) {
  state.chosen = name;
}
