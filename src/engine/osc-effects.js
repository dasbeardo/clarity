/**
 * An oscillator's own effects (`effect grit wide` under an oscillator):
 * heard after its filter, in the order written.
 *
 * Distortion, pan, filters and compressors are built per note, like the
 * oscillator's filter. A delay or reverb rings on after the note, so one
 * is shared by every note of the oscillator (a tail per note would pile
 * up): from the first delay or reverb in the list on, the effects are one
 * chain per oscillator, fed by each note and playing into the bus.
 */
import { createProcessor, processorSignature, ringsOut, roleOf } from './component-factory.js';
import { ComponentRole } from '../dsl/schemas.js';

/** The processors an oscillator's `effect` names, in order */
export function oscillatorEffects(store, oscComponent) {
  // (a component's attribute is stored as { value, modulation })
  const attr = oscComponent?.attributes?.effect;
  const value = attr && typeof attr === 'object' && !Array.isArray(attr) && 'modulation' in attr ? attr.value : attr;
  if (value === undefined || value === null) return [];
  const one = (v) => {
    const name = v && typeof v === 'object' ? v.value : v;
    const component = typeof name === 'string' ? store.getComponent(name) : null;
    return component && roleOf(component.type) === ComponentRole.PROCESSOR ? component : null;
  };
  return (Array.isArray(value) ? value : [value]).map(one).filter(Boolean);
}

/**
 * Split the effects: those each note gets, and those from the first
 * delay or reverb on, shared by the oscillator's notes
 */
export function splitEffects(effects) {
  const at = effects.findIndex(c => ringsOut(c.type));
  return at < 0 ? { perNote: effects, shared: [] } : { perNote: effects.slice(0, at), shared: effects.slice(at) };
}

// ctx -> Map(key -> chain)
const sharedChains = new WeakMap();

function disposeChain(chain) {
  if (chain.disposed) return;
  chain.disposed = true;
  for (const proc of chain.processors) proc.dispose();
  try { chain.input.disconnect(); } catch (e) { /* already disconnected */ }
}

/** Dispose a chain that has been replaced, once its last note's tail is out */
function retire(chain) {
  chain.retired = true;
  if (chain.users.size > 0) return;
  const tail = chain.processors.reduce((t, p) => Math.max(t, p.tail()), 0);
  setTimeout(() => disposeChain(chain), (tail + 0.5) * 1000);
}

/**
 * The shared chain for an oscillator's ringing effects, built once and
 * kept while it is the same (rebuilt when an effect, its modulations or
 * the engine change; the old one rings out first). `user` is the voice
 * that will feed it: call `leave(user)` when it ends.
 */
export function sharedChain(ctx, store, oscName, scope, components, destination) {
  let chains = sharedChains.get(ctx);
  if (!chains) sharedChains.set(ctx, chains = new Map());
  const key = `${scope || ''}|${oscName}`;
  const signature = components.map(c => processorSignature(c, store, ctx)).join(' > ');
  const existing = chains.get(key);
  if (existing && existing.signature === signature && existing.destination === destination) {
    existing.refresh();
    return existing;
  }
  if (existing) retire(existing);

  const processors = [];
  for (const component of components) {
    const proc = createProcessor(ctx, store, component, scope, { when: ctx.currentTime, bus: destination });
    if (proc) processors.push(proc);
  }
  if (!processors.length) return null;
  const input = ctx.createGain();
  let head = input;
  for (const proc of processors) {
    head.connect(proc.input);
    head = proc.output;
  }
  head.connect(destination);
  const chain = {
    key, signature, destination, store, input, processors,
    users: new Set(), retired: false, disposed: false,
    refresh() {
      for (const proc of processors) proc.refresh();
    },
    leave(user) {
      chain.users.delete(user);
      if (chain.retired && chain.users.size === 0) retire(chain);
    },
  };
  chains.set(key, chain);
  return chain;
}

/** For the tests: the shared chains on a context */
export function _sharedChains(ctx) {
  return sharedChains.get(ctx) || new Map();
}
