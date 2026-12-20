import { defineConfig } from 'vite';

// The Labs editor shares an origin with the real instrument. Namespace
// every persistent key before bundling, including reads for old migrations.
export default defineConfig({
  base: '/clarity/wire/',
  define: { 'import.meta.env.VITE_CLARITY_STARTER': JSON.stringify('wire') },
  plugins: [{
    name: 'isolated-wire-study',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/src/') || !id.endsWith('.js')) return;
      return code.replace(/(['"])clarity\./g, '$1clarity.wire.');
    },
    transformIndexHtml(html) {
      return html.replace('<title>Clarity</title>',
        '<title>Clarity · Wire</title>\n  <meta name="robots" content="noindex, nofollow, noarchive">')
        .replace('https://npyati.github.io/clarity/', 'https://labs.bdsg.nl/clarity/wire/');
    },
  }],
});
