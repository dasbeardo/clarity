// node scripts/flatten-logo.mjs <master.svg> public/hotmix-line-level-flat.svg
// Flatten the HOT MIX logo: draw every overlap explicitly instead of relying
// on mix-blend-mode (which a browser may ignore inside an <img>), so any
// renderer shows the same picture. The master SVG, from Figma, is kept outside the repo.
import { readFileSync, writeFileSync } from 'node:fs';
const [src, out] = process.argv.slice(2);
const svg = readFileSync(src, 'utf8');
const paths = [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9A-F]{6})"/gi)].map(m => ({ d: m[1], fill: m[2].toUpperCase() }));
const by = (f) => paths.filter(p => p.fill === f).map(p => p.d);
const C = by('#00FFFF'), M = by('#FF00FF'), Y = by('#FFFF00');
if (C.length !== 6 || M.length !== 6 || Y.length !== 6) throw new Error(`unexpected path counts ${C.length} ${M.length} ${Y.length}`);
const head = svg.match(/<svg[^>]*>/)[0];
const clip = (id, ds) => `<clipPath id="${id}">${ds.map(d => `<path d="${d}"/>`).join('')}</clipPath>`;
const shapes = (ds, fill) => ds.map(d => `<path d="${d}" fill="${fill}"/>`).join('');
// pairwise overlap: draw one set clipped by the other; triple: clip twice
const out_ = `${head}
<!-- Generated from hotmix-line-level.svg (the master, kept outside the repo) by flattening its
     multiply blend: cyan, magenta and yellow, then red, green and blue where two overlap, then black
     where all three do. Same picture, no blend modes. -->
<defs>${clip('c', C)}${clip('m', M)}${clip('y', Y)}</defs>
${shapes(C, '#00FFFF')}${shapes(M, '#FF00FF')}${shapes(Y, '#FFFF00')}
<g clip-path="url(#y)">${shapes(M, '#FF0000')}</g>
<g clip-path="url(#y)">${shapes(C, '#00FF00')}</g>
<g clip-path="url(#m)">${shapes(C, '#0000FF')}</g>
<g clip-path="url(#y)"><g clip-path="url(#m)">${shapes(C, '#000000')}</g></g>
</svg>
`;
writeFileSync(out, out_);
console.log('ok', out_.length);
