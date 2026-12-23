/** A hash of the Rust DSP's sources, to tell when the built kernel is stale */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep the stamped paths relative and slash-separated on every platform.
function rustSources(crate, dir = 'src') {
  const files = [];
  for (const entry of readdirSync(join(crate, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...rustSources(crate, path));
    else if (entry.isFile() && entry.name.endsWith('.rs')) files.push(path);
  }
  return files;
}

export function dspSourceHash(crate) {
  const files = ['Cargo.toml', ...rustSources(crate).sort()];
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\n`);
    hash.update(readFileSync(join(crate, file), 'utf8').replace(/\r\n/g, '\n'));
  }
  return hash.digest('hex').slice(0, 16);
}
