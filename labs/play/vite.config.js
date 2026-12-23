// Build this catalog only for the isolated Labs player. The regular Vite
// build, the offline engine probes and the upstream presets stay independent.
import { mergeConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import config from '../../vite.config.js';

const root = resolve(import.meta.dirname, '../..');
const catalog = resolve(import.meta.dirname, 'starters.js');
const presets = resolve(root, 'src/presets.js');
const migration = resolve(root, 'src/storage-rename.js');

// Only keys used by the app, never the worklet protocol or user text.
// The two early reads in index.html must agree with the runtime readers.
export function isolateKeys(code) {
  return code.replace(/(['"])hotmix\./g, '$1labs.play.hotmix.')
    .replaceAll("'hotmix-samples'", "'labs-play-hotmix-samples'");
}

const play = {
  name: 'hot-mix-labs-play',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer && importer !== catalog && source.endsWith('/presets.js')
        && resolve(dirname(importer), source) === presets) return catalog;
  },
  transform(code, id) {
    // Labs shares its origin with earlier Clarity builds. Never migrate them.
    if (id === migration) return 'export {};';
    if (id.startsWith(resolve(root, 'src') + '/') && id.endsWith('.js')) {
      return isolateKeys(code).replaceAll('Corey (dasbeardo)', 'Corey Bricker');
    }
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      return isolateKeys(html)
        .replace('<head>', '<head>\n  <meta name="robots" content="noindex, nofollow, noarchive">')
        .replace('<title>HOT MIX</title>', '<title>HOT MIX · Labs</title>')
        .replaceAll('https://play.hotmix.studio/', 'https://labs.bdsg.nl/clarity/play/');
    },
  },
};
export default mergeConfig(config, { plugins: [play] });
