/**
 * The docs describe the Clarity that exists: the README's example plays as
 * written, ARCHITECTURE.md names files that are there, and the About
 * dialog and cheatsheet keep to what they now say.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { content as aboutHTML } from '../src/ui/help.js';
import { KEYS } from '../src/ui/cheatsheet.js';

initializeChordValues();

const ROOT = join(import.meta.dirname, '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

function parse(text) {
  const parser = new Parser(
    { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils },
    new InstanceStore()
  );
  return parser.parse(text);
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [basename(path)];
  });
}

describe('README', () => {
  it('its example instrument parses clean', () => {
    const blocks = [...read('README.md').matchAll(/```clarity\n([\s\S]*?)```/g)].map(m => m[1]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const result = parse(block);
      expect({ block, errors: result.errors, warnings: result.warnings })
        .toEqual({ block, errors: [], warnings: [] });
    }
  });
});

describe('ARCHITECTURE.md', () => {
  it('names only files that exist', () => {
    const known = new Set([...filesUnder(join(ROOT, 'src')), ...filesUnder(join(ROOT, 'test'))]);
    const named = [...read('ARCHITECTURE.md').matchAll(/`([\w./-]+\.(?:js|mjs|html|svg))`/g)].map(m => m[1]);
    expect(named.length).toBeGreaterThan(30);
    const missing = named.filter(f => !existsSync(join(ROOT, f)) && !known.has(f));
    expect(missing).toEqual([]);
  });
});

describe('About dialog', () => {
  const text = aboutHTML();

  it('says what Clarity is, how to make a sound and where the commands are', () => {
    expect(text).toMatch(/synthesizer you write/);
    expect(text).toMatch(/<h3>make a sound<\/h3>/);
    expect(text).toMatch(/<h3>commands<\/h3>/);
    expect(text).toMatch(/data-action="syntax"/);
  });

  it('stays short, with the rest a link away', () => {
    expect(text.match(/<h3>/g)).toHaveLength(2);
    expect(text).not.toMatch(/four rows|on the right|<code>filter<\/code>|Theme/);
  });
});

describe('Cheatsheet keys', () => {
  it('distinguishes transport shortcuts from playing on the grid', () => {
    const keys = Object.fromEntries(KEYS);
    expect(keys['Cmd/Ctrl + Shift + Enter']).toMatch(/selected/);
    expect(keys.Space).toMatch(/piano/);
    expect(keys['Space or Enter']).toMatch(/Fourths/);
    expect(keys['Arrow keys']).toMatch(/Parts/);
  });

  it('writes shortcuts one way', () => {
    for (const [keys] of KEYS) expect(keys).not.toMatch(/[⌘⇧⌥]/);
    expect(KEYS.map(([, what]) => what).join(' ')).not.toMatch(/click the panel/);
  });
});

// ---------------------------------------------------------------------------
// The documentation site (docs/)
// ---------------------------------------------------------------------------

const DOCS = join(ROOT, 'docs');
const docsPages = readdirSync(DOCS).filter((f) => f.endsWith('.html'));
const decode = (html) => html
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// What docs.js reads from each <pre class="clarity">
const docsExamples = docsPages.flatMap((file) =>
  [...readFileSync(join(DOCS, file), 'utf8').matchAll(/<pre class="clarity"[^>]*>([\s\S]*?)<\/pre>/g)]
    .map((m) => ({ file, text: decode(m[1]).replace(/^\n/, '').replace(/\s+$/, '') + '\n' })));

describe('Docs site', () => {
  it('lists every page in docs/ and only pages that exist', async () => {
    const { PAGES } = await import('../docs/pages.js');
    expect(PAGES.map((p) => p.file).sort()).toEqual([...docsPages].sort());
  });

  it('builds every page: each is a Vite input', async () => {
    const config = (await import('../vite.config.js')).default;
    const inputs = Object.values(config.build.rollupOptions.input).map((p) => basename(p));
    for (const file of docsPages) expect(inputs).toContain(file);
  });

  it('every page loads the docs script and style, and links only to pages that exist', () => {
    for (const file of docsPages) {
      const html = readFileSync(join(DOCS, file), 'utf8');
      expect(html, file).toMatch(/<script type="module" src="\.\/docs\.js"><\/script>/);
      expect(html, file).toMatch(/href="\.\/docs\.css"/);
      expect(html, file).toMatch(/<main class="docs-main">/);
      for (const [, target] of html.matchAll(/href="\.\/([\w-]+\.html)(?:#[\w-]*)?"/g)) {
        expect(docsPages, `${file} links to ${target}`).toContain(target);
      }
    }
  });

  it('has examples, and every example parses with no errors or warnings and makes a sound', () => {
    expect(docsExamples.length).toBeGreaterThan(30);
    for (const { file, text } of docsExamples) {
      const store = new InstanceStore();
      const result = new Parser(
        { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store
      ).parse(text);
      expect({ file, text, errors: result.errors, warnings: result.warnings })
        .toEqual({ file, text, errors: [], warnings: [] });
      expect(Object.keys(store.components.global.oscillators).length, `${file}: ${text}`).toBeGreaterThan(0);
    }
  });

  it('the reference has an anchor for every component, section and attribute in the schemas', async () => {
    const { referenceHTML, anchorFor } = await import('../docs/reference.js');
    const html = referenceHTML();
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const [type, schema] of [...Object.entries(COMPONENT_SCHEMAS), ...Object.entries(TRIGGER_SCHEMAS)]) {
      expect(ids, type).toContain(type);
      for (const attribute of Object.keys(schema.attributes || {})) {
        expect(ids, `${type} ${attribute}`).toContain(anchorFor(type, attribute));
      }
    }
    // Ids are unique, so every anchor lands where it says
    const all = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    expect(all.length).toBe(ids.size);
  });

  it('links into the reference point at anchors that exist', async () => {
    const { referenceHTML } = await import('../docs/reference.js');
    const ids = new Set([...referenceHTML().matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const file of docsPages) {
      const html = readFileSync(join(DOCS, file), 'utf8');
      for (const [, anchor] of html.matchAll(/href="\.\/reference\.html#([\w-]+)"/g)) {
        expect(ids, `${file} → #${anchor}`).toContain(anchor);
      }
    }
  });

  it('lists the same palette commands the app defines', async () => {
    const { APP_COMMANDS } = await import('../docs/commands.js');
    const documented = APP_COMMANDS.flatMap(([, rows]) => rows.map(([name]) => name)).sort();
    const inApp = [...read('src/app.js').matchAll(/^\s+name: '([^']+)',$/gm)].map((m) => m[1]).sort();
    expect(documented).toEqual(inApp);
  });

  it('draws the same keyboard the app plays', async () => {
    const { keyNotes } = await import('../docs/commands.js');
    const { keyToNote } = await import('../src/ui/key-layout.js');
    expect(keyNotes()).toEqual(keyToNote);
  });

  it('is linked from the help dialog and the README', () => {
    expect(aboutHTML()).toMatch(/href="\.\/docs\/"/);
    expect(read('README.md')).toMatch(/https:\/\/npyati\.github\.io\/clarity\/docs\//);
  });
});
