import { defineConfig } from 'vite';
import app from './vite.config.js';

// Give the combined study its own drafts, saved part,
// preferences and migration reads, even on a port used by another study.
export default defineConfig({
  base: '/clarity/unified/',
  build: app.build,
  define: { 'import.meta.env.VITE_CLARITY_STARTER': JSON.stringify('wire') },
  plugins: [{
    name: 'local-clarity-rehearsal',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/src/') || !id.endsWith('.js')) return;
      return code.replace(/(['"])clarity\./g, '$1clarity.unified.');
    },
    transformIndexHtml(html) {
      return html.replace('<title>Clarity</title>',
        '<title>Clarity · Wire &amp; Parts</title>\n  <meta name="robots" content="noindex, nofollow, noarchive">')
        .replace(/<meta property="og:url"[^>]+>/, '');
    },
  }],
});
