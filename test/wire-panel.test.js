import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { midiToFrequency } from '../src/engine/engine.js';
import { UIGenerator } from '../src/ui/panel.js';
import { drawPrint, lightNotes, voiceDestinations, voicePrint } from '../src/ui/voice-panel.js';

const settings = { point: 41, hardness: 68, damp: 8, pair: 86 };
const portrait = overrides => voicePrint('wire', { ...settings, ...overrides });

describe('Wire controls', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps default sliders, variable links and expressions in their playing groups, only on Wire', () => {
    const store = new InstanceStore();
    const result = new Parser(schemas, store).parse([
      'variable hand = 12 [0, 100]',
      'instrument solo', '  voice wire', '    pair hand * 2', '    damp hand',
      'instrument bell', '  voice kalimba',
    ].join('\n'));
    expect(result.errors).toEqual([]);
    // Inspect the panel layout without emulating slider events or an SVG renderer.
    vi.stubGlobal('document', { createElement: () => ({
      children: [], dataset: {}, classList: { add() {} },
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { this.children.push(node); },
      setAttribute(key, value) { this[key] = value; },
    }) });
    const panel = new UIGenerator(store, schemas);
    panel._voiceLinks = voiceDestinations(store);
    panel._createAttributeControl = name => name;
    panel._createVoiceLink = (_, name, variable) => [name, variable];
    const card = name => panel._createComponentSection(store.getInstrumentVoice('instrument_' + name));
    const groups = card('solo').children.filter(node => node.role === 'group');
    expect(groups.map(group => group['aria-label'])).toEqual(['next pluck', 'while ringing']);
    expect(groups.map(group => group.children[1].children)).toEqual([
      ['point', 'hardness'], [['damp', 'hand'], 'pair'],
    ]);
    expect(card('bell').children.slice(-4)).toEqual(['mallet', 'ripple', 'linger', 'sink']);
  });
});

// Model the one important cost of innerHTML here. Every mark (including
// its class list) is replaced when settings update the drawing.
function print(dataset) {
  let marks;
  const element = {
    dataset,
    classList: { toggle: (key, on) => { element[key] = on; } },
    set innerHTML(svg) {
      marks = [...svg.matchAll(/data-pitch="(\d+)"/g)].map(([, pitch]) => ({
        dataset: { pitch },
        classList: { toggle(key, on) { this[key] = on; } },
      }));
    },
    querySelectorAll: () => marks,
    lit: () => marks.filter(m => m.classList.struck).map(m => Number(m.dataset.pitch)),
  };
  drawPrint(element, portrait());
  return element;
}

describe('Wire portrait', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws twelve pitch classes from four independent controls, even at their limits', () => {
    const normal = portrait();
    expect(normal).toContain('var(--spot, var(--accent))');
    for (const control of Object.keys(settings)) {
      expect(portrait({ [control]: 0 })).not.toBe(normal);
    }
    for (let mask = 0; mask < 16; mask++) {
      const ends = Object.fromEntries(Object.keys(settings).map((key, i) => [key, mask & (1 << i) ? 100 : 0]));
      const svg = portrait(ends);
      expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      expect([...svg.matchAll(/data-pitch="(\d+)"/g)].map(m => Number(m[1]))).toEqual([0,1,2,3,4,5,6,7,8,9,10,11]);
    }
  });

  it('lights each key after the engine converts its frequency back to MIDI', () => {
    const wire = print({ instrument: 'wire' });
    vi.stubGlobal('document', { querySelectorAll: () => [wire] });
    for (let key = 0; key < 128; key++) {
      const midi = 69 + 12 * Math.log2(midiToFrequency(key) / 440);
      const voices = [{ instrument: 'wire', env: { midi }, startTime: 0 }];
      lightNotes({ voices, audioContext: { currentTime: 1 } });
      expect(wire.lit(), 'MIDI ' + key).toEqual([key % 12]);
    }
  });

  it('keeps held notes lit across a live edit, independent of other instruments', () => {
    const wire = print({ instrument: 'pluck' });
    const other = print({ instrument: 'bass' });
    const pair = print({ tines: 'bell', air: 'sky' });
    vi.stubGlobal('document', { querySelectorAll: () => [wire, other, pair] });
    const note = (instrument, midi) => ({ instrument, env: { midi }, startTime: 1 });
    const voices = [note('pluck', 60), note('pluck', 64), note('pluck', 72), note('bass', 38),
      note('sky', 72), { ...note('pluck', 67), startTime: 2 }];
    const at = currentTime => lightNotes({ voices, audioContext: { currentTime } });
    at(1);
    expect(wire.lit()).toEqual([0, 4]);
    expect(other.lit()).toEqual([2]);
    expect(pair.rising).toBe(true);
    expect(pair.lit()).toEqual([]);
    drawPrint(wire, portrait({ damp: 90, pair: 0 }));
    expect(wire.lit()).toEqual([0, 4]);
    voices.length = 0;
    at(2);
    expect(wire.lit()).toEqual([]);
    expect(pair.rising).toBe(false);
    drawPrint(wire, portrait());
    expect(wire.lit()).toEqual([]);
  });
});
