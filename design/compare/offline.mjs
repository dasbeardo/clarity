// Single-file reading copy. Keep the music and UI evidence alongside the
// decisions, without requiring Node, a publisher or a local web server.
import { build } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { versions } from './revisions.js';

export async function portable(here, output) {
  const read = name => readFileSync(join(output, 'sound', name));
  const data = {
    clips: Object.fromEntries(versions.map(({ id }) => [id, 'data:audio/wav;base64,' + read(id + '.wav').toString('base64')])),
    response: JSON.parse(read('response.json')),
    tasks: {
      swap: 'First Light’s horizon track starts on haze. Here’s what changes when you choose tines.',
      keys: 'Compare the space for playing Chord Pad with the space left for reading the score.',
      mapping: 'Two routes to the same line in Plain Lead. Both map CC 74 to vibrato_depth.',
      record: 'Compare when you choose a format and when an audio file actually gets saved.',
      help: 'Where would you look to turn a loop into a song without losing your place?',
      drafts: 'Bells was saved at volume 12 and edited to 38. We tried to open Dusk with storage full.',
    },
  };
  const result = await build({
    root: here, configFile: false, publicDir: false, logLevel: 'error', base: './',
    build: { write: false, assetsInlineLimit: 512000, modulePreload: false },
  });
  const files = result.output;
  const source = suffix => files.find(f => f.fileName.endsWith(suffix)).source;
  const js = files.find(f => f.type === 'chunk').code;
  const css = source('.css');
  data.licenses = readFileSync(join(output, 'fonts.txt'), 'utf8');
  data.template = source('.html').replace(/<link rel="icon".*?>/, '')
    .replace(/<link rel="stylesheet".*?>/, '')
    .replace(/<script type="module"[^>]*><\/script>/, '<!--payload-->');
  const html = data.template.replace('<!--payload-->', () =>
    '<script type="application/json" id="packed">' + JSON.stringify(data).replaceAll('<', '\\u003c') +
    '</script><script id="review-app" type="module">' + js.replaceAll('</script', '<\\/script') +
    '</script><style id="review-style">' + css + '</style>');
  if (!html.includes('id="packed"') || files.some(f => f.type === 'asset' && !f.fileName.match(/(favicon-|\.css$|\.html$)/))) {
    throw new Error('Check the standalone file for external resources');
  }
  writeFileSync(join(output, '../../Clarity comparison.html'), html);
}
