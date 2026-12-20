// Format Document only tidies: on any document, correct or broken, the
// parser reads the formatted text exactly as it read the original. The one
// change it may make is to indent a margin line whose first word is a known
// attribute of the section above (an error the parser already names).
import { describe, it, expect } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { SEED_DOCUMENT } from '../src/seed-document.js';
import { PRESETS } from '../src/presets.js';
import { formatDocument } from '../src/editor/format.js';

initializeChordValues();

const LINE_KEYS = /^(line|lineNumber|sourceLine|from|to|endLine|stepLine|\w+Line)$/;
function meaning(text) {
  const store = new InstanceStore();
  const parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
  const r = parser.parse(text);
  const strip = (k, v) => (LINE_KEYS.test(k) || v instanceof Map ? undefined : v);
  return JSON.parse(JSON.stringify({
    errors: r.errors.map(e => e.message.replace(/line \d+/g, 'line N')).sort(),
    warnings: r.warnings.map(e => e.message.replace(/line \d+/g, 'line N')).sort(),
    store: { c: store.components, v: store.variables, t: store.triggers },
    loop: r.loop, tempo: r.loopTempo,
  }, strip));
}

// Small deterministic random source
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const WORDS = ['oscilator', 'volum', 'lfo', 'modulation', 'pitch', 'chord', 'wave', 'xyz', 'note', 'track', 'filter'];
function mutate(text, rand) {
  const lines = text.split('\n');
  const n = 1 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) {
    const i = Math.floor(rand() * lines.length);
    const line = lines[i];
    if (!line.trim()) continue;
    const pad = line.match(/^ */)[0];
    const body = line.trim();
    switch (Math.floor(rand() * 7)) {
      case 0: lines[i] = body; break;                                        // to the margin
      case 1: lines.splice(i, 1); break;                                     // delete
      case 2: lines[i] = '  ' + line; break;                                 // indent
      case 3: lines[i] = pad.slice(2) + body; break;                         // dedent
      case 4: lines.splice(i, 0, line); break;                               // duplicate
      case 5: { const w = body.split(' '); w[0] = w[0].length > 3 ? w[0].slice(0, -1) : w[0] + 'x'; lines[i] = pad + w.join(' '); break; } // misspell
      case 6: lines[i] = pad + WORDS[Math.floor(rand() * WORDS.length)] + ' ' + body.split(' ').slice(1).join(' '); break;
    }
  }
  return lines.join('\n');
}

// Lines at the margin in the original that format indented
function tucked(before, after) {
  const a = before.split('\n').filter(l => l.trim());
  const b = after.split('\n').filter(l => l.trim());
  return a.filter((l, i) => !/^\s/.test(l) && /^\s/.test(b[i] ?? ''));
}

// The parser's complaint about a margin line format indented
const marginError = (message, moved) => /Indent this section under/.test(message)
  || (/must be indented|Unknown component or section/.test(message)
    && moved.some(l => message.includes(`"${l.trim().split(' ')[0]}"`)));

const docs = [['seed', SEED_DOCUMENT], ...PRESETS.map(p => [p.name, p.doc])];

describe('Format Document never changes what a document means', () => {
  for (const [name, doc] of docs) {
    it(`"${name}" with random breakage`, () => {
      const rand = rng(name.length * 7919 + Number(process.env.SEED ?? 17));
      const base = formatDocument(doc);
      for (let t = 0; t < 300; t++) {
        const broken = mutate(base, rand);
        const once = formatDocument(broken);
        expect(formatDocument(once), `idempotent:\n${broken}`).toBe(once);
        const moved = tucked(broken, once);
        if (moved.length) {
          // Indenting a margin attribute removes only its own margin error;
          // every other error stays (reading it may add new ones)
          const after = meaning(once).errors;
          const lost = meaning(broken).errors
            .filter(m => !marginError(m, moved))
            .filter(m => { const i = after.indexOf(m); if (i < 0) return true; after.splice(i, 1); return false; });
          expect(lost, `errors lost after indenting: ${moved.join(' | ')}`).toEqual([]);
        } else {
          expect(meaning(once), `meaning:\n${broken}`).toEqual(meaning(broken));
        }
      }
    // 300 documents each: under a second here, several on a shared CI runner
    }, 30000);
  }
});

describe('Format Document leaves broken lines where they are', () => {
  const same = (text, expected) => {
    const out = formatDocument(text);
    expect(out).toBe(expected);
    expect(formatDocument(out)).toBe(out);
    expect(meaning(out)).toEqual(meaning(text));
  };

  it('keeps a misspelled section and its lines at the margin, with its error', () => {
    same('oscillator a\n  volume 10\noscilator b\n  volume 90\n',
      'oscillator a\n  volume 10\n\noscilator b\n  volume 90\n');
    expect(meaning(formatDocument('oscillator a\n  volume 10\noscilator b\n  volume 90\n')).errors)
      .toContain('Unknown component or section "oscilator": did you mean "oscillator"?');
  });

  it('never tucks a margin modulation under a setting that already has one', () => {
    same('oscillator a\n  pitch 0\n    modulation v\nmodulation w\nlfo v\n  rate 5\nlfo w\n  rate 2\n',
      'oscillator a\n  pitch 0\n    modulation v\n\nmodulation w\n\nlfo v\n  rate 5\n\nlfo w\n  rate 2\n');
  });

  it('leaves a margin modulation under a header alone', () => {
    same('oscillator a\nmodulation v\n', 'oscillator a\n\nmodulation v\n');
  });

  it('keeps a component inside a key, and its modulation, at their levels', () => {
    const doc = 'key a\n  oscillator x\n    pitch 0\n      modulation v\n  volume 50\n\nlfo v\n  rate 5\n';
    same(doc, doc);
    same('note c4\n  lowpass f\n    frequency 900\n      modulation v\n  chord minor\n\nlfo v\n  rate 5\n',
      'note c4\n  lowpass f\n    frequency 900\n      modulation v\n  chord minor\n\nlfo v\n  rate 5\n');
  });

  it('keeps an over-indented first line as deep as its parser reading needs', () => {
    // The first row sets the loop's alignment; the rest are out of line
    same('loop a\n      note c4\n    note d4\n', 'loop a\n    note c4\n  note d4\n');
  });

  it('still indents a margin setting the section above knows', () => {
    expect(formatDocument('oscillator a\nvolume 10\n')).toBe('oscillator a\n  volume 10\n');
    expect(formatDocument('key a\n  oscillator x\n    wave sine\nvolume 40\n')).toBe(
      'key a\n  oscillator x\n    wave sine\n  volume 40\n');
    expect(formatDocument('key a\n  oscillator x\n    wave sine\ndetune 4\n')).toBe(
      'key a\n  oscillator x\n    wave sine\n    detune 4\n');
  });
});
