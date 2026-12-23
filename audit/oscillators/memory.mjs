// Run one instance in a fresh Wasm module, with no JS buffers or other effects.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const report = {};
for (const name of process.argv.slice(2)) {
  const root = join(here, name === 'current' ? '../..' : 'runs/' + name);
  const { WASM_BASE64 } = await import(join(root, 'src/engine/dsp/kernel.wasm.js'));
  const binary = Buffer.from(WASM_BASE64, 'base64');
  const { instance } = await WebAssembly.instantiate(binary);
  const wasm = instance.exports;
  const bytes = () => wasm.memory.buffer.byteLength;
  const initial = bytes();
  const ptr = wasm.synth_new(48000, 37);
  const constructed = bytes();
  wasm.synth_free(ptr);

  const target = join(here, 'runs', 'native', name);
  mkdirSync(target, { recursive: true });
  execFileSync('cargo', ['build', '--quiet', '--offline', '--release', '--target-dir', target],
    { cwd: join(root, 'dsp') });
  const exe = join(target, 'meter');
  execFileSync('rustc', ['--edition=2021', '-O', '-C', 'panic=abort', join(here, 'heap.rs'),
    '--extern', 'hotmix_dsp=' + join(target, 'release/libhotmix_dsp.rlib'), '-o', exe]);
  const native = JSON.parse(execFileSync(exe, { encoding: 'utf8' }));
  report[name] = { wasm: { binaryBytes: binary.length, initial, constructed, growth: constructed - initial }, native };
}
console.log(JSON.stringify(report, null, 2));
