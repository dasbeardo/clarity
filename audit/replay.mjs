// Run the three exact comparisons from committed kernels in a fresh temp tree.
// Node 22+, Git and tar. No install, audio device or network access needed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('../', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'hotmix-comparison-'));
const runs = join(root, 'audit/oscillators/runs');
const rev = { base: '1788b75201def7782bd0ec53dc6fee18e82955ba',
  lean: '35382cecdb8514f0d24cdebb895f1ce76ba1fa8c',
  player: '9907ba9089acbf0ac16e75ed6f8983318dd4f8ab' };

function exportFiles(ref, dest, ...paths) {
  mkdirSync(dest, { recursive: true });
  const files = execFileSync('git', ['archive', ref, ...paths], { cwd: repo, maxBuffer: 32 << 20 });
  execFileSync('tar', ['-xf', '-', '-C', dest], { input: files });
}
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
function total(rows, field, expected) {
  assert.ok(rows.every(row => row[field] === 0));
  const values = rows.reduce((n, row) => n + (row.values ?? row.total), 0);
  assert.equal(values, expected);
  return values;
}
try {
  exportFiles(rev.player, root, 'package.json', 'src', 'audit/music', 'audit/oscillators');
  for (const [name, ref] of [['stock', rev.base], ['lean', rev.lean]]) {
    exportFiles(ref, join(runs, name), 'src/engine/dsp', 'package.json');
  }
  const general = JSON.parse(run('audit/oscillators/check.mjs', 'lean', 'current', 'exact')).results;
  const high = JSON.parse(run('audit/oscillators/high-check.mjs', 'lean', 'current')).rows;
  run('audit/music/phrases.mjs');
  const music = JSON.parse(readFileSync(join(runs, 'music/results.json'), 'utf8'));
  assert.deepEqual([general.length, high.length, music.length], [21, 18, 6]);
  const values = total(general, 'changed', 3347064) + total(high, 'different', 2167344)
    + total(music, 'previousToCurrentDifferences', 5424000);
  const changed = music.filter(r => r.differences).map(r => r.name);
  assert.deepEqual(changed, ['filament', 'lift']);
  console.log(JSON.stringify({ rev, matchedChannelValues: values, frames: values / 2,
    changedPhrasesAgainstBase: changed, general, high, music }, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
}
