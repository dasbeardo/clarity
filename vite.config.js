import { defineConfig } from 'vite';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { claudeLivePlugin } from './claude-live-plugin.js';

// The documentation site: every page in docs/ is its own entry, so a new
// page is built (to dist/docs/) as soon as its file exists
const here = import.meta.dirname;
const docsPages = Object.fromEntries(
  readdirSync(resolve(here, 'docs'))
    .filter((file) => file.endsWith('.html'))
    .map((file) => [`docs/${file.replace(/\.html$/, '')}`, resolve(here, 'docs', file)])
);

export default defineConfig({
  // Relative base so the build works on GitHub Pages project sites
  // and when opened from any subpath
  base: './',
  plugins: [claudeLivePlugin()],
  // Other sessions' worktrees live under .claude/: their copies of the
  // tests are not this checkout's
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', '.claude/**'],
  },
  build: {
    rollupOptions: {
      input: { main: resolve(here, 'index.html'), ...docsPages },
    },
  },
});
