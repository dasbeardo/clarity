// Assemble only the selected changes against a committed Clarity tree.
// Git writes the rehearsal index and its new blobs into a temporary directory.
// No checkout, staging, networking or package installation.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const editions = ['--v3', '--v2'];
const edition = editions.includes(args[0]) ? args.shift() : '';
function catalog(flag) {
  return JSON.parse(readFileSync(join(here, flag.slice(2), 'catalog.json'), 'utf8'));
}
function editionGuide() {
  return editions.map(flag => flag + ' for ' + catalog(flag).base.commit).join('\n');
}
const { entries, overlaps, base } = catalog(edition);
const index = new Map(entries.map(entry => [entry.id, entry]));

function select(args) {
  const wanted = new Set();
  function add(id) {
    if (id === 'repairs') return entries.filter(e => e.kind === 'fix').forEach(e => add(e.id));
    if (!index.has(id)) throw new Error('Unknown selection ' + id);
    if (wanted.has(id)) return;
    wanted.add(id);
    index.get(id).requires.forEach(add);
  }
  args.forEach(add);
  for (const id of wanted) {
    for (const included of index.get(id).includes ?? []) wanted.delete(included);
  }
  for (const [a, b] of overlaps) {
    if (wanted.has(a) && wanted.has(b)) {
      throw new Error(a + ' and ' + b + ' overlap. Try them separately or use the integrated Live branch.');
    }
  }
  // A variant includes only this repair. Its context (and sometimes
  // the generated Wasm) accounts for a previously selected neighbor.
  return entries.filter(entry => wanted.has(entry.id)).map(entry => {
    const variant = Object.entries(entry.whenSelected ?? {}).find(([id]) => wanted.has(id));
    return variant ? { ...entry, patch: variant[1] } : entry;
  });
}

function assemble(files, out) {
  const env = { ...process.env };
  function git(...args) {
    return execFileSync('git', ['--no-lazy-fetch', ...args], {
      env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  if (git('rev-parse', '--show-prefix').trim()) throw new Error('Run from the Clarity checkout root.');
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (edition && head !== base.commit) {
    throw new Error('HEAD is ' + head + '. ' + edition + ' requires ' + base.commit +
      '. Use ' + edition + ' --plan to review changes on another revision.\n' + editionGuide());
  }
  const objects = git('rev-parse', '--path-format=absolute', '--git-path', 'objects').trim();
  const dir = mkdtempSync(join(tmpdir(), 'clarity-pick-'));
  try {
    env.GIT_INDEX_FILE = join(dir, 'index');
    env.GIT_OBJECT_DIRECTORY = dir;
    env.GIT_ALTERNATE_OBJECT_DIRECTORIES =
      [objects, env.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(delimiter);
    git('read-tree', head);
    console.log('Starting at ' + head + ' (committed files only)');
    for (const file of files) {
      console.log('  ' + file);
      try {
        git('apply', '--cached', '--whitespace=error', '--', join(here, file));
      } catch (err) {
        throw new Error('Cannot combine ' + file + ' here. Check the base, prior fixes and shared files.\n' + err.stderr.trim());
      }
    }
    git('diff', '--cached', '--check', head);
    console.log(git('diff', '--cached', '--stat', head).trimEnd());
    if (out) {
      const patch = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--binary',
        '--src-prefix=a/', '--dst-prefix=b/', '--cached', head);
      writeFileSync(out, patch, { flag: 'wx' });
      console.log('Wrote ' + out + '. Verify it with git apply --check before applying.');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

try {
  const flag = args.indexOf('--out');
  if (flag >= 0 && flag !== args.length - 2) throw new Error('End with --out and a new patch filename.');
  const out = flag < 0 ? null : args.splice(flag, 2)[1];
  const misplaced = args.find(arg => arg.startsWith('--v'));
  if (misplaced) throw new Error('Unsupported or misplaced ' + misplaced + '. Put one edition first.\n' + editionGuide());
  if (!args.length || args.includes('--help')) {
    console.log(editionGuide());
    console.log('node pick.mjs ' + (edition || editions[0]) + ' defaults tails [--out selection.patch]');
    if (!edition) console.log('Legacy edition for ' + base.commit + '\nnode pick.mjs 01 05 pickup [--out selection.patch]');
    console.log('repairs = all fixes in this edition');
    for (const entry of entries) console.log(entry.id + '  ' + entry.name);
  } else if (args[0] === '--plan') {
    if (out || args.length === 1) throw new Error('Use --plan followed by one or more selections.');
    console.log(JSON.stringify(select(args.slice(1)), null, 2));
  } else {
    assemble(select(args).map(entry => entry.patch), out);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
