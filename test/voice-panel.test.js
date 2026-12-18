import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { voiceValues } from '../src/engine/resolve.js';
import { sectionMatches } from '../src/ui/filter.js';
import { sectionColors } from '../src/ui/section-colors.js';
import { horizonPrint, linkedPair, playingNotes, voiceDestinations, voicePrint } from '../src/ui/voice-panel.js';
import { writeBackQuery, writeBackLine, writeBackChange, insertionPoint } from '../src/ui/write-back.js';

function parse(lines) {
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const result = parser.parse(lines.join('\n'));
  expect(result.errors).toEqual([]);
  const voice = name => store.getInstrumentVoice('instrument_' + name);
  const settings = name => voiceValues(store, voice(name), voice(name).scopeKey);
  const print = name => voicePrint(voice(name).model, settings(name));
  return { store, voice, settings, print, sourceMap: result.sourceMap };
}

const triggers = Object.keys(schemas.TRIGGER_SCHEMAS);
const morning = [
  'variable dawn = 49 [25, 76]',
  'instrument lantern',
  '  color blue',
  '  voice kalimba',
  '    mallet dawn # shared with mist',
  'instrument mist',
  '  voice aurora',
  '    glow dawn',
];

describe('named voice panel', () => {
  it('uses one ink per instrument and matches the model in the panel filter', () => {
    const { store, sourceMap } = parse(morning);
    const colors = sectionColors(store, sourceMap);
    expect([...colors.keys()]).toEqual(['trigger:instrument_lantern', 'trigger:instrument_mist']);
    expect(colors.get('trigger:instrument_lantern').name).toBe('blue');
    expect(sectionMatches(['aur'], 'mist', 'voice', 'aurora')).toBe(true);
  });

  it('shows linked destinations, including expressions, except scoped overrides', () => {
    const { store, sourceMap, settings } = parse([...morning,
      '    halo dawn + 1',
      'instrument other',
      '  variable dawn = 10',
      '  voice aurora',
      '    glow dawn',
    ]);
    const destinations = voiceDestinations(store).get('dawn');
    expect(destinations.map(d => [d.instrument, d.attribute])).toEqual([
      ['lantern', 'mallet'], ['mist', 'glow'], ['mist', 'halo'],
    ]);
    const query = writeBackQuery('variable', 'dawn', '', triggers);
    expect(writeBackLine(sourceMap.lines, query)).toBe(1);
    expect(settings('other').glow).toBe(10);
  });

  it('places a missing setting inside the chosen voice, even with repeated models', () => {
    const lines = [...morning, 'instrument bell', '  voice kalimba', '    sink 10'];
    const { voice, settings, sourceMap } = parse(lines);
    expect(settings('lantern').sink).toBe(7);
    const query = writeBackQuery('voice', voice('lantern').name, 'sink', triggers);
    expect(writeBackLine(sourceMap.lines, query)).toBeNull();
    const pos = insertionPoint(sourceMap.lines, query, n => lines[n - 1], lines.length);
    expect(pos).toEqual({ after: 5, indent: '    ' });
    lines.splice(pos.after, 0, pos.indent + 'sink 0');
    const changed = parse(lines);
    expect(changed.settings('lantern').sink).toBe(0);
    expect(changed.settings('bell').sink).toBe(10);
  });

  it('unlinks a single setting at its latest resolved value without losing the comment', () => {
    const lines = [...morning];
    lines[0] = 'variable dawn = 70 [25, 76]';
    const { settings, sourceMap, voice } = parse(lines);
    const query = writeBackQuery('voice', voice('lantern').name, 'mallet', triggers);
    const index = writeBackLine(sourceMap.lines, query) - 1;
    const text = lines[index];
    const edit = writeBackChange({ text, from: 0, to: text.length }, 'attribute', settings('lantern').mallet);
    lines[index] = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
    expect(lines[4]).toBe('    mallet 70 # shared with mist');
    lines[0] = morning[0];
    const changed = parse(lines);
    expect(changed.settings('lantern').mallet).toBe(70);
    expect(changed.settings('mist').glow).toBe(49);
    expect(voiceDestinations(changed.store).get('dawn').map(d => d.instrument)).toEqual(['mist']);
  });

  it('prints both portraits from resolved settings, with no time or audio dependency', () => {
    const first = parse(morning);
    const moved = parse(['variable dawn = 76 [25, 76]', ...morning.slice(1)]);
    for (const name of ['lantern', 'mist']) {
      const print = first.print(name);
      expect(print).not.toMatch(/NaN|undefined|Infinity/);
      expect(print).toBe(first.print(name));
      expect(print).not.toBe(moved.print(name));
    }
  });
});

describe('The linked picture', () => {
  it('depends on shared settings, with one tine per pitch class, regardless of names or declaration order', () => {
    const { store, settings } = parse(morning.map(line => line.replace('dawn', 'rise')));
    const destinations = voiceDestinations(store).get('rise').reverse();
    const pair = linkedPair(store, destinations);
    expect(pair.tines.model).toBe('kalimba');
    expect(pair.air.model).toBe('aurora');
    expect(linkedPair(store, destinations.slice(1))).toBeUndefined();
    const a = settings('lantern'), b = settings('mist');
    const picture = horizonPrint(.5, a, b);
    expect(picture.match(/class="tine"/g)).toHaveLength(12);
    expect(picture).not.toMatch(/NaN|Infinity|undefined/);
    expect(horizonPrint(.6, a, b)).not.toBe(picture);
    for (const key of Object.keys(a)) expect(horizonPrint(.5, { ...a, [key]: 91 }, b)).not.toBe(picture);
    for (const key of Object.keys(b)) expect(horizonPrint(.5, a, { ...b, [key]: 91 })).not.toBe(picture);
  });

  it('lights real voices only within their scheduled window and folds octaves together', () => {
    const strike = { instrument: 'toy', env: { midi: 60 }, startTime: 1, released: true, releaseAt: 2 };
    const notes = [strike, { ...strike, audible: false, instrument: 'hidden' }, { ...strike, env: { midi: 72 } }, { ...strike, env: { midi: 64 } },
      { ...strike, instrument: 'pad', startTime: 2, releaseAt: 4 }];
    expect(playingNotes(notes, .99).size).toBe(0);
    expect(playingNotes(notes, 1)).toEqual(new Map([['toy', new Set([0, 4])]]));
    expect(playingNotes(notes, 2)).toEqual(new Map([['pad', new Set([0])]]));
    expect(playingNotes(notes, 4).size).toBe(0);
  });
});
