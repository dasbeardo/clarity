// The Dec 22 language calls: CL-24 (seven calls on syntax), CL-67 (lift
// the guard rails) and CL-57 (several modulations on one number)
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS,
  SchemaUtils, initializeChordValues, textRange,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { resolveChord } from '../src/engine/voicing.js';
import { modulationRefs, controlValue } from '../src/engine/modulation.js';
import { resolveNumeric, reachOrder, reachScope } from '../src/engine/resolve.js';
import { createProcessor } from '../src/engine/component-factory.js';
import { formatDocument } from '../src/editor/format.js';
import { fakeContext } from './helpers/fake-audio.js';

initializeChordValues();
const SCHEMAS = { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function parse(...lines) {
  const store = new InstanceStore();
  const result = new Parser(SCHEMAS, store).parse(lines.join('\n'));
  return { store, result };
}
const value = (attr) => (attr && typeof attr === 'object' && 'value' in attr ? attr.value : attr);
const messages = (list) => list.map(e => `${e.line}: ${e.message}`);

describe('CL-24 1: variables made from other variables', () => {
  it('works out a variable from others, and follows them', () => {
    const { store, result } = parse('variable a = 10 + 5', 'variable b = a * 2', 'variable c = b + a');
    expect(result.errors).toEqual([]);
    expect(store.getVariable('a')).toBe(15);
    expect(store.resolveVariable('b')).toBe(30);
    expect(store.resolveVariable('c')).toBe(45);
    // the panel shows the number it gives now
    expect(store.getVariableMetadata('b').value).toBe(30);
    // moved (a knob writes a new a), b and c follow without a re-parse
    store.variables.global.a.value = 1;
    expect(store.resolveVariable('b')).toBe(2);
    expect(store.resolveVariable('c')).toBe(3);
  });

  it('may be used before the variables it is made from are declared, and keeps to its range', () => {
    const { store, result } = parse('variable b = a * 10 [0, 50]', 'variable a = 9', 'oscillator o', '  volume b');
    expect(result.errors).toEqual([]);
    expect(store.resolveVariable('b')).toBe(50);
    expect(resolveNumeric(store, store.getComponent('o').attributes.volume, null)).toBe(50);
  });

  it('follows a held pad that sets what it is made from', () => {
    const { store } = parse('variable a = 2', 'variable b = a * 3', 'pad 1', '  variable a = 10');
    store.setHeldScopes(['pad_1']);
    expect(store.resolveVariable('b')).toBe(30);
  });

  it('reports unknown names and loops', () => {
    const unknown = parse('variable b = nope * 2');
    expect(messages(unknown.result.errors)).toEqual(['1: Unknown variable "nope" in "nope * 2"']);
    const loop = parse('variable a = b + 1', 'variable b = a + 1');
    expect(loop.result.errors).toHaveLength(2);
    expect(loop.result.errors[0].message).toMatch(/made from variables that are made from it/);
    const self = parse('variable a = a + 1');
    expect(self.result.errors[0].message).toMatch(/can't be made from itself/);
  });
});

describe('CL-24 2 and CL-57: several modulations on one number', () => {
  const doc = [
    'oscillator lead', '  pitch 0', '    modulation vibrato', '    modulation drop * 0.5',
    'lfo vibrato', '  rate 5', '  depth 20',
    'envelope drop', '  attack 0', '  decay 100', '  sustain 0', '  depth -1200',
  ];

  it('keeps every line, each with its own amount, and warns about none', () => {
    const { store, result } = parse(...doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const refs = modulationRefs(store, store.getComponent('lead').attributes.pitch);
    expect(refs.map(r => [r.value, r.amount])).toEqual([['vibrato', 1], ['drop', 0.5]]);
    expect(refs.every(r => r.componentType)).toBe(true);
  });

  it('sums them: both are heard', () => {
    const { store } = parse(...doc);
    const raw = store.getComponent('lead').attributes.pitch;
    const schema = COMPONENT_SCHEMAS.oscillator.attributes.pitch;
    // Just after the key press: the envelope at its peak (half of -1200),
    // the lfo near 0
    const atStart = controlValue(store, raw, schema, null, 0, { origin: 0, at: 0.003 });
    expect(atStart).toBeCloseTo(-598, -1);
    // Later the envelope has fallen to 0 and the lfo is at its top
    const later = controlValue(store, raw, schema, null, 0, { origin: 0, at: 0.25 });
    expect(later).toBeCloseTo(20, 0);
  });

  it('adds a variable\'s modulation to the attribute\'s own', () => {
    const { store } = parse('variable p = 0', '  modulation vibrato', 'oscillator lead', '  pitch p',
      '    modulation drop', 'lfo vibrato', 'envelope drop');
    expect(modulationRefs(store, store.getComponent('lead').attributes.pitch).map(r => r.value)).toEqual(['drop', 'vibrato']);
  });

  it('a variable takes several too, and a modulation amount may be a variable', () => {
    const { store, result } = parse('variable amt = 0.3', 'variable p = 0', '  modulation vibrato * amt',
      '  modulation drop', 'lfo vibrato', 'envelope drop');
    expect(result.errors).toEqual([]);
    expect([store.getVariableModulation('p')].flat().map(r => r.value)).toEqual(['vibrato', 'drop']);
  });

  it('Format keeps both lines apart', () => {
    const text = doc.join('\n');
    const formatted = formatDocument(text);
    expect(formatted).toMatch(/modulation vibrato\n\s+modulation drop \* 0\.5/);
    const { store } = parse(...formatted.split('\n'));
    expect(modulationRefs(store, store.getComponent('lead').attributes.pitch)).toHaveLength(2);
  });
});

describe('CL-24 3: typed chords', () => {
  it('are offsets from the root, with the root only when it is written', () => {
    expect(resolveChord('4 7', {}).intervals).toEqual([4, 7]);
    expect(resolveChord('0 4 7', {}).intervals).toEqual([0, 4, 7]);
  });

  it('are accepted everywhere a chord is', () => {
    const { store, result } = parse('master', '  chord 4 7', 'note c4', '  chord 0 3 7', 'key 1', '  chord 0 4 7 11',
      'pad 1', '  chord 0 5', 'cc 20', '  chord 0 7', 'oscillator o');
    expect(result.errors).toEqual([]);
    expect(store.getTriggerAttribute('note_c4', 'chord')).toBe('0 3 7');
  });
});

describe('CL-24 4: which section reaches a note', () => {
  it('a held key, then the exact note, then the note in any octave', () => {
    const { store } = parse('variable v = 1', 'note c', '  variable v = 3', 'note c4', '  variable v = 2',
      'key a', '  variable v = 4');
    expect(reachOrder(store, 'key_a', 'note_c4')).toEqual(['key_a', 'note_c4', 'note_c']);
    expect(store.resolveVariable('v', reachScope(store, 'key_a', 'note_c4'))).toBe(4);
    expect(store.resolveVariable('v', reachScope(store, null, 'note_c4'))).toBe(2);
    expect(store.resolveVariable('v', reachScope(store, null, 'note_c3'))).toBe(3);
    expect(store.resolveVariable('v', reachScope(store, null, 'note_d4'))).toBe(1);
    // a key that sets nothing leaves the note's own value in place
    const { store: s2 } = parse('variable v = 1', 'note c4', '  variable v = 2', 'key a', '  chord minor');
    expect(s2.resolveVariable('v', reachScope(s2, 'key_a', 'note_c4'))).toBe(2);
  });

  it('first puts a section ahead of the others', () => {
    const { store, result } = parse('variable v = 1', 'note c', '  first', '  variable v = 3',
      'note c4', '  variable v = 2', 'key a', '  variable v = 4');
    expect(result.errors).toEqual([]);
    expect(store.getTriggerAttribute('note_c', 'first')).toBe('on');
    expect(reachOrder(store, 'key_a', 'note_c4')).toEqual(['note_c', 'key_a', 'note_c4']);
    expect(store.resolveVariable('v', reachScope(store, 'key_a', 'note_c4'))).toBe(3);
  });

  it('a note that says first keeps its chord under a held chord key', () => {
    const doc = ['oscillator lead', 'key 1', '  chord major', 'note c4', '  chord minor'];
    const plain = parse(...doc);
    const engine = new AudioEngine(fakeContext(), plain.store);
    expect(engine._chordSpec('c4', 'key_1')).toBe('major');
    const first = parse(...doc, '  first');
    const engine2 = new AudioEngine(fakeContext(), first.store);
    expect(engine2._chordSpec('c4', 'key_1')).toBe('minor');
    expect(engine2._chordSpec('c4', null)).toBe('minor');
  });
});

describe('CL-24 5: compressor times in milliseconds', () => {
  it('reads milliseconds, and warns on a value that looks like seconds', () => {
    const { store, result } = parse('compressor glue', '  attack 10', '  release 0.25', 'master', '  compressor glue');
    expect(messages(result.warnings)).toEqual([
      '3: Compressor times are in milliseconds: release 0.25 is 0.25 ms; for 0.25 seconds write 250',
    ]);
    const node = createProcessor(fakeContext(), store, store.getComponent('glue'), null);
    const comp = node.nodes.find(n => n.attack);
    expect(comp.attack.value).toBeCloseTo(0.01);
    expect(COMPONENT_SCHEMAS.compressor.attributes.release.default).toBe(250);
  });
});

describe('CL-24 6: plays is now part', () => {
  it('reads part, and plays still works with a warning', () => {
    const { store, result } = parse('oscillator low', '  part bass', 'oscillator old', '  plays chord');
    expect(result.errors).toEqual([]);
    expect(messages(result.warnings)).toEqual(['4: "plays" is now "part": write "part chord"']);
    expect(value(store.getComponent('low').attributes.part)).toBe('bass');
    expect(value(store.getComponent('old').attributes.part)).toBe('chord');
  });
});

describe('CL-24 7 and CL-67: units and note names', () => {
  it('reads units into the attribute\'s own unit', () => {
    const { store, result } = parse(
      'oscillator o', '  attack 1.5s', '  release 300ms', '  pitch 7st', '  detune 5cents', '  volume 40%',
      'lowpass f', '  frequency 2k', 'highpass h', '  frequency 1.2 khz', 'lfo l', '  rate 3hz',
      'compressor c', '  threshold -12db',
      'master', '  filter f h', '  compressor c', '  bend 12st', '  tempo 120bpm',
    );
    expect(result.errors).toEqual([]);
    const o = store.getComponent('o').attributes;
    expect([o.attack, o.release, o.pitch, o.detune, o.volume].map(value)).toEqual([1500, 300, 700, 5, 40]);
    expect(value(store.getComponent('f').attributes.frequency)).toBe(2000);
    expect(value(store.getComponent('h').attributes.frequency)).toBe(1200);
    expect(value(store.getComponent('l').attributes.rate)).toBe(3);
    expect(value(store.getComponent('c').attributes.threshold)).toBe(-12);
    expect(store.getTriggerAttribute('master', 'bend')).toBe(12);
    expect(store.getTriggerAttribute('master', 'tempo')).toBe(120);
  });

  it('a unit that doesn\'t fit is an error that says which it takes', () => {
    const { result } = parse('oscillator o', '  attack 2k', '  octave 1st', 'lowpass f', '  frequency 10ms');
    expect(messages(result.errors)).toEqual([
      '2: "attack" takes milliseconds (ms) or seconds (s), not k',
      '3: "octave" is a plain number: write it without a unit',
      '5: "frequency" takes Hz (hz, khz or k), not ms',
    ]);
  });

  it('a note name where a frequency goes, unless a variable has that name', () => {
    const { store, result } = parse('lowpass f', '  frequency c5', 'bandpass b', '  low a3', '  high a#5',
      'master', '  filter f b');
    expect(result.errors).toEqual([]);
    expect(value(store.getComponent('f').attributes.frequency)).toBe(523.25);
    expect(value(store.getComponent('b').attributes.low)).toBe(220);
    expect(value(store.getComponent('b').attributes.high)).toBe(932.33);
    const named = parse('variable c5 = 900', 'lowpass f', '  frequency c5', 'master', '  filter f');
    expect(resolveNumeric(named.store, named.store.getComponent('f').attributes.frequency, null)).toBe(900);
    const notFrequency = parse('oscillator o', '  volume c5');
    expect(notFrequency.result.errors[0].message).toMatch(/Unknown name "c5"/);
  });
});

describe('CL-67: the text may go past the slider', () => {
  it('each number keeps its slider range and gets a wider one for the text', () => {
    const lfoRate = COMPONENT_SCHEMAS.lfo.attributes.rate;
    expect([lfoRate.min, lfoRate.max]).toEqual([0, 20]);
    expect(textRange(lfoRate)).toEqual({ min: 0, max: 20000 });
    expect(textRange(COMPONENT_SCHEMAS.envelope.attributes.depth).min).toBeLessThan(-2400);
    expect(textRange(COMPONENT_SCHEMAS.oscillator.attributes.attack).max).toBe(Infinity);
    expect(textRange(COMPONENT_SCHEMAS.oscillator.attributes.volume)).toEqual({ min: 0, max: 100 });
  });

  it('negative depths, audio-rate lfos, wide pitch and long delays are written as they are', () => {
    const { store, result } = parse(
      'oscillator o', '  octave -4', '  pitch -3600', '  unison 12', '  pitch 0',
      'lfo fm', '  rate 440', '  depth -50', 'noise n', '  depth -5',
      'envelope kick', '  depth -2400', 'delay d', '  time 6000', 'reverb r', '  decay 15000',
      'master', '  effect d r', '  tempo 30',
      'play', '  octaves 5', 'bass', '  octave -5',
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter(w => !/already set/.test(w.message))).toEqual([]);
    expect(value(store.getComponent('o').attributes.octave)).toBe(-4);
    expect(value(store.getComponent('o').attributes.unison)).toBe(12);
    expect(value(store.getComponent('fm').attributes.rate)).toBe(440);
    expect(value(store.getComponent('fm').attributes.depth)).toBe(-50);
    expect(value(store.getComponent('kick').attributes.depth)).toBe(-2400);
    expect(value(store.getComponent('d').attributes.time)).toBe(6000);
    expect(store.getTriggerAttribute('master', 'tempo')).toBe(30);
  });

  it('feedback past 95 needs the limiter', () => {
    const without = parse('delay d', '  feedback 99', 'master', '  effect d');
    expect(value(without.store.getComponent('d').attributes.feedback)).toBe(95);
    expect(without.result.warnings[0].message).toMatch(/limiter on/);
    const withLimiter = parse('delay d', '  feedback 99', 'master', '  effect d', '  limiter on');
    expect(withLimiter.result.warnings).toEqual([]);
    expect(value(withLimiter.store.getComponent('d').attributes.feedback)).toBe(99);
  });

  it('a modulation keeps the value inside the text\'s range, not the slider\'s', () => {
    const { store } = parse('oscillator o', '  pitch 0', '    modulation drop', 'envelope drop', '  attack 0',
      '  sustain 100', '  depth -3000');
    const raw = store.getComponent('o').attributes.pitch;
    const v = controlValue(store, raw, COMPONENT_SCHEMAS.oscillator.attributes.pitch, null, 0, { origin: 0, at: 0.01 });
    expect(v).toBeCloseTo(-3000, 0);
  });
});
