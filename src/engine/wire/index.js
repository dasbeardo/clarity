import { workletFamily } from '../worklet-family.js';

export const { prepare: prepareWire, ready: isWireReady, create: createWire } = workletFamily({
  name: 'clarity-wire',
  label: 'Wire',
  binary: new URL('./wire.wasm', import.meta.url),
  processor: new URL('./wire-processor.js?no-inline', import.meta.url),
});
