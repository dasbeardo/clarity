import { workletFamily } from '../worklet-family.js';

export { supportsWorkletVoices as supportsH1 } from '../worklet-family.js';

// These two voices use Jake Handy’s h1. See vendor/h1/README.md.
export const { prepare: prepareH1, ready: isH1Ready, create: createH1 } = workletFamily({
  name: 'clarity-h1',
  label: 'h1 instruments',
  binary: new URL('./voices.wasm', import.meta.url),
  processor: new URL('./processor.js?no-inline', import.meta.url),
});
