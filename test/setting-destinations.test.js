import { describe, expect, it } from 'vitest';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { sectionColors } from '../src/ui/section-colors.js';
import { settingDestinations } from '../src/ui/setting-destinations.js';
import { writeBackLine, writeBackQuery } from '../src/ui/write-back.js';

function parse(text) {
  const store = new InstanceStore();
  const { errors, sourceMap } = new Parser(schemas, store).parse(text);
  expect(errors).toEqual([]);
  return { links: settingDestinations(store), colors: sectionColors(store, sourceMap), lines: sourceMap.lines };
}

describe('setting destinations', () => {
  it('locates numeric settings and their ink, without counting voice controls or MIDI inputs', () => {
    const { links, colors, lines } = parse(`variable dawn = 0 [0, 100]
variable air = 25 [0, 100]
reverb room
  mix dawn
master
  volume dawn
key f
  volume dawn
  oscillator bell
    volume dawn + air + dawn
instrument red_sky
  attack dawn
  voice kalimba
    mallet dawn
cc 74
  controls dawn`);
    const triggers = Object.keys(schemas.TRIGGER_SCHEMAS);
    const destinations = links.get('dawn');
    expect(destinations.map(({ instrument, attribute, type, name, colorKey }) => {
      expect(colors.has(colorKey)).toBe(true);
      return [instrument, attribute, colorKey, writeBackLine(lines, writeBackQuery(type, name, attribute, triggers))];
    })).toEqual([
      ['room', 'mix', 'component:room', 4],
      ['master', 'volume', 'trigger:master', 6],
      ['key f', 'volume', 'trigger:key_f', 8],
      ['bell', 'volume', 'component:bell', 10],
      ['red_sky', 'attack', 'trigger:instrument_red_sky', 12],
    ]);
    expect(links.get('air')).toEqual([destinations[3]]);
  });

  it('skips tempo units and looks up note-wide overrides before exposing a destination', () => {
    const { links } = parse(`variable bar = 50
delay echo
  time 1/8 bar
note c
  variable bar = 25
note c4
  oscillator bell
    volume bar
note d4
  oscillator horn
    volume bar`);
    expect(links.get('bar')).toMatchObject([{ instrument: 'horn', attribute: 'volume' }]);
  });

  it('excludes overridden references on a trigger and its components, preserving other terms', () => {
    const { links } = parse(`variable dawn = 25
variable air = 15
key f
  variable dawn = 0
  volume dawn
  oscillator bell
    volume dawn + air`);
    expect(links.has('dawn')).toBe(false);
    expect(links.get('air')).toMatchObject([{ instrument: 'bell', attribute: 'volume' }]);
  });
});
