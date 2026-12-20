import { defineConfig } from 'vite';

// The Labs editor shares an origin with the real instrument. Namespace
// every persistent key before bundling, including reads for old migrations.
export default defineConfig({
  base: '/clarity/parts/editor/',
  plugins: [{
    name: 'isolated-parts-study',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/src/') || !id.endsWith('.js')) return;
      return code.replace(/(['"])clarity\./g, '$1clarity.parts.editor.');
    },
    transformIndexHtml(html) {
      return html.replace('<title>Clarity</title>',
        '<title>Clarity · Parts</title>\n  <meta name="robots" content="noindex, nofollow, noarchive">')
        .replace('https://npyati.github.io/clarity/', 'https://labs.bdsg.nl/clarity/parts/editor/');
    },
  }],
});
