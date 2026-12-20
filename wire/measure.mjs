// Offline Wasm only. Re-strike a dense chord every 256 ms at 48 kHz.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const bytes = readFileSync(new URL('../src/engine/wire/wire.wasm', import.meta.url));
const bank = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
const rate = 48000, frames = 128, blocks = rate / frames;

function measure(count, moving) {
  const start = performance.now();
  for (let block = 0; block < blocks; block++) {
    const cents = moving ? 200 * Math.sin(block / 60) : 0;
    const pair = moving ? 50 + 50 * Math.cos(block / 39) : 86;
    for (let slot = 0; slot < count; slot++) {
      if (block % 96 === 0) {
        bank.strike(slot, rate, 36 + (slot * 7) % 32, 1, 41, 68, 8, 86, slot);
      }
      bank.render(slot, frames, 1, cents, 8, pair);
    }
  }
  return performance.now() - start;
}

function median(count, moving) {
  measure(count, moving);
  const runs = Array.from({ length: 5 }, () => measure(count, moving));
  return runs.sort((a, b) => a - b)[2].toFixed(1);
}

console.log('Median milliseconds to render one second at 48 kHz, Wasm only');
console.table([1, 8, 16, 32].map(slots => ({
  slots, steady: median(slots, false), 'bend and pair': median(slots, true),
})));
