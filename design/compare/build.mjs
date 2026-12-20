import { build } from 'vite';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { versions, scores } from './revisions.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const output = join(repo, 'dist/clarity/compare');
const read = file => readFileSync(file, 'utf8');
const option = process.argv[2] ?? 'all';
const robots = '<meta name="robots" content="noindex, nofollow, noarchive">';
const extra = {
  'Draft test': '# Unsaved edit. Listen for the level.\noscillator bell\n  wave sine\n  volume 38\n  release 1200\n',
};

function stage(root, revision) {
  mkdirSync(root);
  const input = execFileSync('git', ['archive', '--format=tar', revision], { cwd: repo, maxBuffer: 64 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', root], { input });
  if (read(join(root, 'package-lock.json')) !== read(join(repo, 'package-lock.json'))) throw new Error('Review dependency changes first.');
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir');
}

async function trial(root, id, fixtures) {
  // Test harness only. Keep each release's actual synth, parser, editor and CSS.
  const app = join(root, 'src/app.js');
  const cleanup = `
window.stopComparison = () => {
  if (!audioContext || audioContext.state === 'closed') return;
  try { stopAllNotes(); }
  finally { audioContext.close().catch(() => {}); }
};
window.addEventListener('pagehide', window.stopComparison);
`;
  const original = read(app);
  if (!original.includes('function stopAllNotes()')) throw new Error('Review audio teardown');
  // If the storage sandbox could not be installed, never start the editor.
  writeFileSync(app, "if (!window.comparisonIsolated) throw new Error('Trial storage unavailable');\n" + original + cleanup);
  const path = join(output, id);
  execFileSync(process.execPath, [join(repo, 'node_modules/vite/bin/vite.js'), 'build', '--base', './',
    '--outDir', path, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });

  const script = read(join(here, 'trial.js')).replace('__SCORES__', () => JSON.stringify(fixtures)).replaceAll('</script', '<\\/script');
  for (const f of readdirSync(path, { recursive: true }).filter(f => f.endsWith('.html'))) {
    const page = join(path, f);
    const tag = f === 'index.html' ? `<script>(()=>{\n${script}\n})()</script>` : '';
    writeFileSync(page, read(page).replace('<head>', () => '<head>' + robots + tag)
      .replace(/<meta property="og:[^>]*>/g, ''));
  }
}

async function variants() {
  const cache = mkdtempSync(join(tmpdir(), 'clarity-compare-'));
  try {
    const roots = {}, fixtures = {};
    for (const {id, revision} of versions) {
      const root = roots[id] = join(cache, id);
      stage(root, revision);
      const { PRESETS } = await import(pathToFileURL(join(root, 'src/presets.js')));
      for (const [key, name] of Object.entries(scores)) {
        if (name === null) continue;
        const text = extra[name] ?? PRESETS.find(p => p.name === name)?.doc;
        if (!text || (fixtures[key] && fixtures[key] !== text)) throw new Error('Scores differ for ' + key);
        fixtures[key] = text;
      }
      if (option !== 'audio') await trial(root, id, fixtures);
    }
    if (option !== 'apps') {
      const sound = join(output, 'sound');
      mkdirSync(sound, {recursive: true});
      await (await import('./audio.mjs')).renderDrive(roots, sound);
    }
  } finally {
    rmSync(cache, {recursive: true, force: true});
  }
}

if (!['all', 'apps', 'panel', 'audio'].includes(option)) throw new Error('Use apps, audio, panel or all');
if (option !== 'panel') await variants();
if (option === 'all' || option === 'panel') {
  rmSync(join(output, 'desk'), { recursive: true, force: true });
  await build({configFile: false, root: here, base: './', publicDir: false,
    build: { outDir: output, emptyOutDir: false, assetsDir: 'desk', assetsInlineLimit: 0 }});
  const fonts = ['@fontsource-variable/archivo', '@fontsource-variable/fredoka', '@fontsource/jetbrains-mono'];
  writeFileSync(join(output, 'fonts.txt'), fonts.map(font => read(join(repo, 'node_modules', font, 'LICENSE'))).join('\n\n'));
  await (await import('./offline.mjs')).portable(here, output);
}
