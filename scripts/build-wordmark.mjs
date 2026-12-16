/**
 * Builds src/ui/wordmark.svg from the drawn wordmark in design/wordmark.svg.
 * Run: node scripts/build-wordmark.mjs
 *
 * The drawing is flat colour on a full-page background. The output drops
 * that background, crops to the letters and classes the parts so the page
 * can print them in its inks:
 *   wm-face     letter faces (and the gaps the background colour fills)
 *   wm-outline  the outline
 * The shadows keep the colours they were drawn in.
 */
import { readFileSync, writeFileSync } from 'fs';

const SRC = 'design/wordmark.svg';
const OUT = 'src/ui/wordmark.svg';
const FACE = '#F8F8F7';
const OUTLINE = '#222';
const PAD = 6;

const svg = readFileSync(SRC, 'utf8');
const paths = [...svg.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)]
  .map(([, fill, d]) => ({ fill, d }));

const isBackground = (d) => /^M0 0L\d+ 0L\d+ \d+L0 \d+L0 0Z$/.test(d);

let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
const out = [];
for (const { fill, d } of paths) {
  if (isBackground(d)) continue;
  // Absolute M/L/C only: the numbers alternate x, y
  const n = d.match(/-?\d*\.?\d+/g).map(Number);
  for (let i = 0; i + 1 < n.length; i += 2) {
    minX = Math.min(minX, n[i]); maxX = Math.max(maxX, n[i]);
    minY = Math.min(minY, n[i + 1]); maxY = Math.max(maxY, n[i + 1]);
  }
  const cls = fill === FACE ? ' class="wm-face"' : fill === OUTLINE ? ' class="wm-outline"' : '';
  out.push(`<path${cls} fill="${fill}" d="${d}"/>`);
}

const vb = [minX - PAD, minY - PAD, maxX - minX + 2 * PAD, maxY - minY + 2 * PAD]
  .map((v) => +v.toFixed(2));
writeFileSync(OUT, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" role="img" aria-label="clarity">${out.join('')}</svg>\n`);
console.log(`${OUT}: ${out.length} shapes, viewBox ${vb.join(' ')}`);
