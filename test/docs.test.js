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
