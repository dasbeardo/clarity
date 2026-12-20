import { defineConfig } from 'vite';
import app from './vite.config.js';

// Give the combined study its own drafts, saved part,
// preferences and migration reads, even on a port used by another study.
export default defineConfig(({ mode }) => {
  const focused = mode === 'focused';
  const study = focused ? 'focused' : 'unified';
  return {
    base: `/clarity/${study}/`,
    build: app.build,
    define: { 'import.meta.env.VITE_CLARITY_STARTER': JSON.stringify(focused ? '' : 'wire') },
    plugins: [{
      name: 'local-clarity-rehearsal',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/src/') || !id.endsWith('.js')) return;
        return code.replace(/(['"])clarity\./g, `$1clarity.${study}.`);
      },
      transformIndexHtml(html) {
        return html.replace('<title>Clarity</title>',
          `<title>Clarity · ${focused ? 'Focused' : 'Wire &amp; Parts'}</title>\n  <meta name="robots" content="noindex, nofollow, noarchive">`)
          .replace(/<meta property="og:url"[^>]+>/, '');
      },
    }],
  };
});
