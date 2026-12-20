// Verify what a static host would receive. The render tests exercise the
// sources, so a missing or stale file in the production build can pass them.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(process.argv[2] ?? join(root, 'dist'));
const assets = join(dist, 'assets');
const files = readdirSync(assets);

function checkCopy(source, target) {
  if (!readFileSync(join(root, source)).equals(readFileSync(target))) {
    throw new Error('The built file differs from ' + source);
  }
}

// Vite fingerprints these two files and leaves their contents intact.
// A stale copy on disk is insufficient. The bundle must refer to it.
function checkAsset(source, pattern) {
  const matches = files.filter(file => pattern.test(file));
  if (matches.length !== 1) throw new Error('Expected one built asset for ' + source);
  const [name] = matches;
  checkCopy(source, join(assets, name));
  const linked = files.some(file => file !== name && file.endsWith('.js')
    && readFileSync(join(assets, file), 'utf8').includes(name));
  if (!linked) throw new Error('No JavaScript bundle references ' + name);
}

checkCopy('public/h1-LICENSE.txt', join(dist, 'h1-LICENSE.txt'));
checkAsset('src/engine/h1/voices.wasm', /^voices-[\w-]+\.wasm$/);
checkAsset('src/engine/h1/processor.js', /^processor-[\w-]+\.js$/);
checkAsset('src/engine/wire/wire.wasm', /^wire-[\w-]+\.wasm$/);
checkAsset('src/engine/wire/wire-processor.js', /^wire-processor-[\w-]+\.js$/);
console.log('Verified both instrument binaries, worklets, bundle references and h1 MIT notice.');
