import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { COMPONENT_SCHEMAS, initializeChordValues } from '../src/dsl/schemas.js';
import { componentKinds, componentLines, buildCommands, blockFor, findSection } from '../src/editor/palette.js';
import {
  topBlocks, dropGaps, insertBlockAt, masterSlot, attachToMaster,
} from '../src/editor/component-drop.js';

initializeChordValues();

// Changes against the original text, applied as the editor applies them
const apply = (text, changes) => EditorState.create({ doc: text }).update({ changes }).state.doc.toString();

const DOC = '# lead\noscillator lead\n  wave saw\n\nlfo wob\n  rate 5\n\nmaster\n  volume 80\n  filter tone\n\nlowpass tone\n  frequency 900\n';

describe('Component tray: the kinds', () => {
  it('lists every kind of component, the same list the palette adds from', () => {
    expect(componentKinds()).toEqual(Object.keys(COMPONENT_SCHEMAS));
    const names = buildCommands().map(c => c.name);
    for (const kind of componentKinds()) {
      expect(names).toContain(`New ${kind[0].toUpperCase()}${kind.slice(1)}`);
    }
  });

  it('writes a fresh name and the usual starting lines', () => {
    const lines = componentLines('delay');
    expect(lines[0]).toMatch(/^delay [a-z_0-9]+$/);
    expect(lines.slice(1).every(l => l.startsWith('  '))).toBe(true);
    expect(lines.some(l => /^ {2}color /.test(l))).toBe(true);
  });
});

describe('Component tray: where a block lands', () => {
  it('finds the blocks, a margin comment going with the section below it', () => {
    const lines = DOC.split('\n');
    expect(topBlocks(lines).map(b => [b.start, b.header, b.end])).toEqual([[0, 1, 2], [4, 4, 5], [7, 7, 9], [11, 11, 12]]);
    expect(dropGaps(lines)).toEqual([0, 4, 7, 11, lines.length]);
  });

  it('goes between blocks, never inside one, with a blank line either side', () => {
    const block = ['noise hiss', '  rate 2'];
    const mid = insertBlockAt(DOC, 4, block);
    const out = apply(DOC, [mid]);
    expect(out).toContain('  wave saw\n\nnoise hiss\n  rate 2\n\nlfo wob\n');
    expect(out.slice(mid.caret - 'noise hiss'.length, mid.caret)).toBe('noise hiss');

    const first = apply(DOC, [insertBlockAt(DOC, 0, block)]);
    expect(first.startsWith('noise hiss\n  rate 2\n\n# lead\n')).toBe(true);

    const end = apply(DOC, [insertBlockAt(DOC, Infinity, block)]);
    expect(end.endsWith('  frequency 900\n\nnoise hiss\n  rate 2\n')).toBe(true);
    // Blocks with no blank between them still get one
    const tight = 'lfo a\n  rate 1\nlfo b\n  rate 2';
    expect(apply(tight, [insertBlockAt(tight, 2, block)])).toBe('lfo a\n  rate 1\n\nnoise hiss\n  rate 2\n\nlfo b\n  rate 2');
    expect(apply('', [insertBlockAt('', 0, block)])).toBe('noise hiss\n  rate 2\n');
  });
});

describe('Component tray: dropped on master', () => {
  it('knows which of master\'s settings takes each kind', () => {
    expect(masterSlot('lowpass')).toBe('filter');
    expect(masterSlot('notch')).toBe('filter');
    expect(masterSlot('reverb')).toBe('effect');
    expect(masterSlot('compressor')).toBe('compressor');
    expect(masterSlot('oscillator')).toBe(null);
  });

  it('names a new effect on master and writes its block below master', () => {
    const r = attachToMaster(DOC, ['reverb hall', '  mix 30'], 'reverb');
    const out = apply(DOC, r.changes);
    expect(out).toContain('master\n  volume 80\n  filter tone\n  effect hall\n\nreverb hall\n  mix 30\n\nlowpass tone\n');
    expect(out.slice(r.caret - 'reverb hall'.length, r.caret)).toBe('reverb hall');
  });

  it('replaces the compressor master names, keeping its comment', () => {
    const doc = DOC.replace('  filter tone', '  filter tone\n  compressor old # gentle');
    const r = attachToMaster(doc, ['compressor glue', '  ratio 3'], 'compressor');
    const out = apply(doc, r.changes);
    expect(out).toContain('  compressor glue # gentle\n\ncompressor glue\n  ratio 3\n\nlowpass tone');
    expect(out.slice(r.caret - 'compressor glue'.length, r.caret)).toBe('compressor glue');
  });

  it('adds a filter after the one master names', () => {
    const doc = DOC.replace('  filter tone', '  filter tone # warm');
    const r = attachToMaster(doc, ['highpass thin', '  frequency 200'], 'highpass');
    const out = apply(doc, r.changes);
    expect(out).toContain('  filter tone # warm\n  filter thin\n\nhighpass thin\n  frequency 200\n\nlowpass tone');
    expect(out.slice(r.caret - 'highpass thin'.length, r.caret)).toBe('highpass thin');
  });

  it('works when master is the last block', () => {
    const doc = 'oscillator a\n  wave sine\n\nmaster\n  volume 80\n';
    const r = attachToMaster(doc, ['delay echo', '  time 300'], 'delay');
    const out = apply(doc, r.changes);
    expect(out).toBe('oscillator a\n  wave sine\n\nmaster\n  volume 80\n  effect echo\n\ndelay echo\n  time 300\n');
    expect(out.slice(r.caret - 'delay echo'.length, r.caret)).toBe('delay echo');
  });

  it('declines without a master or a slot for the kind', () => {
    expect(attachToMaster('lfo a\n  rate 1\n', ['reverb r'], 'reverb')).toBe(null);
    expect(attachToMaster(DOC, ['oscillator o'], 'oscillator')).toBe(null);
  });
});

describe('Component tray: sections and variables', () => {
  it('starts a play section, one per document', () => {
    const b = blockFor('play');
    expect(b.single).toBe(true);
    expect(b.lines[0]).toBe('play');
    expect(b.lines).toContain('  mode chord');
    expect(findSection(['master', '', 'play', '  mode arp'], b.lines[0])).toBe(2);
  });
  it('starts a variable with a fresh name', () => {
    const b = blockFor('variable');
    expect(b.single).toBe(false);
    expect(b.lines[0]).toMatch(/^variable [a-z_]\w* = 50$/);
  });
  it('still starts components', () => {
    expect(blockFor('lfo').lines[0]).toMatch(/^lfo \w+/);
  });
});

describe('Component tray: loop and song', () => {
  it('starts a loop playing the first instrument', () => {
    const b = blockFor('loop', 'instrument felt\n  oscillator tone');
    expect(b.lines[0]).toMatch(/^loop \w+/);
    expect(b.lines).toContain('    instrument felt');
  });
  it('starts a song naming the tracks', () => {
    const b = blockFor('song', 'loop glow\n  track air\n  track pulse');
    expect(b).toEqual({ lines: ['song', '  2 bars air pulse'], single: true });
  });
});
