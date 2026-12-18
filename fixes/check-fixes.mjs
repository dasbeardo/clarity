// Run at the repository root. Test each numbered patch against a committed
// tree using a private index. Leave the checkout and staging area alone.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [revision = 'HEAD', folder = fileURLToPath(new URL('.', import.meta.url))] = process.argv.slice(2);
const temporary = mkdtempSync(join(tmpdir(), 'clarity-fixes-'));
const env = { ...process.env, GIT_INDEX_FILE: join(temporary, 'index') };

function git(...args) {
  const result = spawnSync('git', ['--no-lazy-fetch', ...args], { encoding: 'utf8', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Git check failed');
  return result.stdout.trim();
}

function check(patch, reverse = false) {
  try {
    git('apply', '--check', '--cached', '--whitespace=error', ...(reverse ? ['--reverse'] : []), '--', patch);
    return true;
  } catch {
    return false;
  }
}

try {
  if (git('rev-parse', '--show-prefix')) throw new Error('Run from the repository root.');
  const files = readdirSync(folder).filter(name => /^\d\d-.*\.patch$/.test(name)).sort();
  if (!files.length) throw new Error('Supply a folder of numbered patches after the revision.');
  const commit = git('rev-parse', '--verify', '--end-of-options', revision + '^{commit}');
  git('read-tree', commit);
  console.log('Checking ' + commit + ' · one patch at a time');
  for (const name of files) {
    const patch = resolve(folder, name);
    const upgrade = resolve(folder, 'upgrades', name);
    const candidates = existsSync(upgrade) ? [patch, upgrade] : [patch];
    const match = candidates.find(path => check(path));
    const reverse = !match && candidates.some(path => check(path, true));
    const status = match ? 'applies' : reverse ? 'reverse fits' : 'review';
    console.log(status.padEnd(15) + (match === upgrade ? 'upgrades/' : '') + name);
    if (match !== patch) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
