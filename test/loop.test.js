import { describe, expect, it } from 'vitest';
import { CHORD_DEFINITIONS } from '../src/dsl/chords.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { MAX_LOOP_STEPS, MAX_LOOP_TRACKS } from '../src/dsl/loop.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { PRESETS } from '../src/presets.js';

schemas.initializeChordValues();
const store = new InstanceStore();
const parser = new Parser(schemas, store);

describe('Loop score', () => {
  it('uses the instrument tempo, including variables, and rejects invalid timing edits', () => {
    const phrase = 'loop idea\n  note c4';
    expect(parser.parse(phrase).loopTempo).toBe(100);
    expect(parser.parse('variable pulse = 84\nmaster\n  tempo pulse\n' + phrase).loopTempo).toBe(84);
    const unknown = parser.parse('master\n  tempo unknown\n' + phrase);
    expect(unknown.success).toBe(false);
    expect(unknown.errors[0]).toMatchObject({ line: 2, message: expect.stringContaining('tempo') });
    // Out of range warns and plays the nearest tempo, like any other value
    // (the text may go past the slider's 40 to 240: 20 to 400)
    for (const [value, played] of [['0', 20], ['500', 400]]) {
      const result = parser.parse('master\n  tempo ' + value + '\n' + phrase);
      expect(result.success).toBe(true);
      expect(result.loopTempo).toBe(played);
      expect(result.warnings[0]).toMatchObject({ line: 2, message: expect.stringContaining('tempo') });
    }
  });

  it('parses two bars of Dusk with one held root across the last chord change', () => {
    const result = parser.parse(PRESETS.find(p => p.name === 'Dusk').doc);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.loop).toEqual({
      name: 'dusk', line: 1, endLine: 9, step: 1/8, stepLine: 2, length: 16,
      events: [
        { midi: 60, pitch: 'c4', chord: 'major7', start: 0, duration: 4, line: 3, groupLine: null },
        { midi: 57, pitch: 'a3', chord: 'minor7', start: 4, duration: 3, line: 4, groupLine: null },
        { midi: null, pitch: null, chord: null, start: 7, duration: 1, line: 5, groupLine: null },
        { midi: 53, pitch: 'f3', chord: 'major7', start: 8, duration: 4, line: 6, groupLine: null },
        { midi: 55, pitch: 'g3', chord: 'sus4', start: 12, duration: 2, line: 8, groupLine: 7 },
        { midi: 55, pitch: 'g3', chord: 'dominant7', start: 14, duration: 2, line: 9, groupLine: 7 },
      ],
    });
    expect(store.getTriggersByType('note')).toEqual([]);
    const { sourceMap } = result;
    for (let line = 1; line <= 9; line++) {
      const node = sourceMap.lineToNode(line);
      expect(node).toMatchObject({ kind: 'loop', name: 'dusk', line });
      expect(sourceMap.nodeToLine(node)).toBe(line);
    }
    expect(sourceMap.nodeToLine({ kind: 'loop', name: 'dusk' })).toBe(1);
    expect(sourceMap.nodeToLine({ kind: 'loop', attribute: 'step' })).toBe(2);
  });

  it('allows an empty loop for writing and clears it on the next parse', () => {
    const result = parser.parse('\n# draft\nloop idea\n  # notes go here\n');
    expect(result.success).toBe(true);
    expect(result.loop).toEqual({
      name: 'idea', line: 3, endLine: 3, step: 1/8, stepLine: null, length: 0, events: [],
    });
    expect(parser.parse('note c4\n  chord minor').loop).toBeNull();
  });

  it('keeps bare notes independent of note and master chords across scope changes', () => {
    const result = parser.parse(`master
  chord major
note c4
  chord minor
loop turn
  note c4
  rest for 2
  note c4 for 3
note d
  chord sus2
oscillator lead
  wave triangle`);
    expect(result.errors).toEqual([]);
    expect(result.loop.endLine).toBe(8);
    expect(result.loop.events.map(e => [e.start, e.duration, e.pitch, e.chord, e.groupLine])).toEqual([
      [0, 1, 'c4', null, null], [1, 2, null, null, null], [3, 3, 'c4', null, null],
    ]);
    expect(store.getTriggerAttribute('note_c4', 'chord')).toBe('minor');
    expect(store.getTriggerAttribute('note_d', 'chord')).toBe('sus2');
    expect(store.getComponent('lead').scope).toBe('global');
    expect(result.sourceMap.lineToNode(9)).toMatchObject({ kind: 'trigger', scopeKey: 'note_d' });
  });

  it('retains source lines through CRLF, comments, blanks and nested changes', () => {
    const result = parser.parse([
      'loop half-time  # slow', '\tstep 1/16', '\tnote F#4', '', '# sustain',
      '\t\tchord minor', '\t\tchord major', '\tnote Bb2  # lower', '', '# end',
    ].join('\r\n'));
    expect(result.errors).toEqual([]);
    expect(result.loop).toMatchObject({ name: 'half-time', step: 1/16, length: 3, endLine: 8 });
    expect(result.loop.events.map(e => [e.line, e.groupLine, e.pitch, e.midi])).toEqual([
      [6, 3, 'f#4', 66], [7, 3, 'f#4', 66], [8, null, 'bb2', 46],
    ]);
    expect([...result.sourceMap.lines.keys()]).toEqual([1, 2, 3, 6, 7, 8]);
  });

  it('accepts every named HOT MIX chord and keeps repeated root attacks separate', () => {
    const names = CHORD_DEFINITIONS.map(c => c.name);
    const result = parser.parse(['loop shapes', ...names.map(name => '  note g3 chord ' + name)].join('\n'));
    expect(result.errors).toEqual([]);
    expect(result.loop.events.map(e => e.chord)).toEqual(names);
    expect(result.loop.events.every(e => e.groupLine === null)).toBe(true);
  });

  it('allows the MIDI and length boundaries, then flags the first extra step', () => {
    const doc = `loop limits\n  note c-1\n  note g9 for ${MAX_LOOP_STEPS - 1}`;
    const result = parser.parse(doc);
    expect(result.errors).toEqual([]);
    expect(result.loop.length).toBe(MAX_LOOP_STEPS);
    expect(result.loop.events.map(e => e.midi)).toEqual([0, 127]);
    const overflow = parser.parse(doc + '\n  rest');
    expect(overflow.errors[0]).toMatchObject({ line: 4, message: expect.stringContaining(String(MAX_LOOP_STEPS)) });
    expect(overflow.loop.length).toBe(MAX_LOOP_STEPS);
  });
});

describe('Named tracks', () => {
  it('resolves a shared sound below the score and keeps the unassigned part on the global patch', () => {
    const { loop, errors, warnings, sourceMap } = parser.parse([
      'loop duet', '  track keys', '    instrument Soft-2 # upper part', '    note d4',
      '  track reply', '    instrument Soft-2', '    note g3',
      '  track bass', '    note a2', 'oscillator main', '  wave triangle',
      'master', '  attack 18', 'instrument Soft-2  # shared', '  attack 4', '  release 280',
      '  oscillator felt', '    wave sine', '    pitch 0', '      modulation flutter',
      '  lfo flutter', '    rate 4', '  lowpass warm', '    frequency 800',
      '  compressor smooth', '    threshold -12',
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(loop.tracks.map(t => t.length)).toEqual([1, 1, 1]);
    expect(loop.tracks[0]).toMatchObject({ instrument: 'Soft-2', instrumentLine: 3 });
    expect(loop.tracks[1]).toMatchObject({ instrument: 'Soft-2', instrumentLine: 6 });
    expect(loop.tracks[2]).not.toHaveProperty('instrument');
    expect(loop.tracks[2]).not.toHaveProperty('instrumentLine');
    expect(store.getTriggersByType('instrument')).toEqual(['instrument_Soft-2']);
    expect(Object.keys(store.components.global.oscillators)).toEqual(['main']);
    const scoped = store.getTriggerScopedComponents('instrument_Soft-2');
    expect(Object.keys(scoped.oscillators)).toEqual(['felt']);
    expect(scoped.oscillators.felt.attributes.pitch.modulation).toMatchObject({ value: 'flutter', componentType: 'lfo' });
    expect(scoped.filters.warm.type).toBe('lowpass');
    expect(scoped.compressors.smooth.type).toBe('compressor');
    expect(store.getTriggerAttributes('instrument_Soft-2')).toMatchObject({ attack: { value: 4 }, release: { value: 280 } });
    expect(store.getTriggerAttribute('master', 'attack')).toBe(18);
    const owner = { kind: 'trigger', type: 'instrument', scopeKey: 'instrument_Soft-2' };
    expect(sourceMap.lineToNode(14)).toEqual(owner);
    expect(sourceMap.nodeToLine({ kind: 'attribute', attribute: 'attack', owner })).toBe(15);
    expect(sourceMap.nodeToLine({ kind: 'loop', track: 'keys', attribute: 'instrument' })).toBe(3);
    expect(sourceMap.lineToNode(17)).toMatchObject({ kind: 'component', scopeKey: owner.scopeKey });
  });

  it('keeps differently cased instrument names distinct and forgets definitions between parses', () => {
    const phrase = 'loop two\n  track a\n    instrument Key\n  track b\n    instrument key';
    const first = parser.parse('instrument\tKey\n\toscillator\thigh\n\t\twave\tsquare\ninstrument key\n  oscillator low\n' + phrase);
    expect(first.errors).toEqual([]);
    expect(store.getTriggersByType('instrument')).toEqual(['instrument_Key', 'instrument_key']);
    expect(store.getComponent('high').attributes.wave.value).toBe('square');
    expect(parser.parse(phrase).errors.map(e => e.line)).toEqual([3, 5]);
  });

  it('keeps independent step sizes, lengths, holds and source ranges', () => {
    const { loop, errors, sourceMap } = parser.parse([
      'loop crossing', '  step 1/16',
      '  track thread', '    note g3 for 2', '    rest',
      '  track high-light # slow', '    step 1/4', '    note g4',
      '# hold the root', '      chord sus4 for 2', '      chord dominant7 for 2', '',
      '  track bass', '    note F#2 for 64',
      'note g4', '  volume 40',
    ].join('\r\n'));
    expect(errors).toEqual([]);
    expect(loop).toMatchObject({
      name: 'crossing', line: 1, endLine: 14, step: 1/16, stepLine: 2, length: 0, events: [],
      tracks: [
        { name: 'thread', line: 3, endLine: 5, step: 1/16, stepLine: null, length: 3 },
        { name: 'high-light', line: 6, endLine: 11, step: 1/4, stepLine: 7, length: 4 },
        { name: 'bass', line: 13, endLine: 14, step: 1/16, stepLine: null, length: 64 },
      ],
    });
    expect(loop.tracks.map(track => track.events.map(e => [e.start, e.midi, e.groupLine]))).toEqual([
      [[0, 55, null], [2, null, null]], [[0, 67, 8], [2, 67, 8]], [[0, 42, null]],
    ]);
    expect(sourceMap.lineToNode(2)).not.toHaveProperty('track');
    for (const track of loop.tracks) {
      const query = { kind: 'loop', name: 'crossing', track: track.name };
      expect(sourceMap.nodeToLine(query)).toBe(track.line);
      for (const { line } of track.events) {
        const node = sourceMap.lineToNode(line);
        expect(node).toMatchObject(query);
        expect(sourceMap.nodeToLine(node)).toBe(line);
      }
    }
    expect(sourceMap.nodeToLine({ kind: 'loop', track: 'high-light', attribute: 'step' })).toBe(7);
    expect(sourceMap.lineToNode(15)).toMatchObject({ kind: 'trigger', scopeKey: 'note_g4' });
    expect(store.getTriggersByType('note')).toHaveLength(1);
  });

  it('supports empty tracks for writing, including a loop with no step declaration', () => {
    const { loop, errors } = parser.parse('loop start\n\ttrack a\n\t\t# waiting\n\ttrack b\n\t\tstep 1/2');
    expect(errors).toEqual([]);
    expect(loop.tracks).toEqual([
      { name: 'a', line: 2, endLine: 2, step: 1/8, stepLine: null, length: 0, events: [] },
      { name: 'b', line: 4, endLine: 5, step: 1/2, stepLine: 5, length: 0, events: [] },
    ]);
  });

  it('keeps track volumes separate from master and preserves silent tracks', () => {
    const { loop, errors, sourceMap } = parser.parse([
      'master', '  volume 76', 'loop mix', '  track high', '    volume 65   # sit behind keys',
      '    note g4 for 128', '  track low', '    volume 0', '    note f2', '  track keys', '    volume 100',
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(loop.tracks.map(t => [t.volume, t.volumeLine, t.length])).toEqual([
      [65, 5, 128], [0, 8, 1], [100, 11, 0],
    ]);
    expect(sourceMap.nodeToLine({ kind: 'loop', track: 'low', attribute: 'volume' })).toBe(8);
    expect(store.getTriggerAttribute('master', 'volume')).toBe(76);
  });

  it('limits the length of each part independently and caps the track count', () => {
    const parts = Array.from({ length: MAX_LOOP_TRACKS }, (_, i) =>
      `  track part_${i}\n    note g4 for ${MAX_LOOP_STEPS}`);
    const full = ['loop full', ...parts].join('\n');
    expect(parser.parse(full).errors).toEqual([]);
    const line = full.split('\n').length + 1;
    expect(parser.parse(full + '\n    rest').errors).toEqual([
      { line, message: expect.stringContaining(`track to at most ${MAX_LOOP_STEPS} steps`) },
    ]);
    const extra = parser.parse(full + '\n  track extra');
    expect(extra.loop.tracks).toHaveLength(MAX_LOOP_TRACKS);
    expect(extra.errors).toEqual([{ line, message: expect.stringContaining(`${MAX_LOOP_TRACKS} tracks`) }]);
  });
});

describe('Loop diagnostics', () => {
  it.each([
    ['instrument', 1, /name/],
    ['instrument too many', 1, /name/],
    ['instrument 42', 1, /name/],
    ['  instrument lead', 1, /indented/],
    ['instrument soft', 1, /oscillator/],
    ['oscillator main\ninstrument soft\n  attack 90', 2, /oscillator/],
    ['instrument soft\n  oscillator sub\n    part bass', 1, /part chord/],
    ['instrument soft\n  oscillator a\n  tempo 200', 3, /instrument setting/],
    ['instrument soft\n  oscillator a\nrelease 200', 3, /must be indented/],
    ['instrument soft\n  oscillator a\n  delay echo', 3, /master/],
    ['instrument soft\n  oscillator a\n  reverb room', 3, /master/],
    ['instrument soft\n  oscillator a\n  master', 3, /left margin/],
    ['instrument soft\n  oscillator a\ninstrument soft\n  oscillator b', 3, /different name/],
    ['instrument soft\n  oscillator a\ninstrument hard\n  oscillator a', 4, /already in use/],
  ])('points to a malformed instrument declaration in %s', (doc, line, message) => {
    const result = parser.parse(doc);
    expect(result.success).toBe(false);
    // Errors come in line order, so a knock-on error can come first
    expect(result.errors).toContainEqual({ line, message: expect.stringMatching(message) });
  });

  it('explains where to put a track typed at the left margin', () => {
    const { errors } = parser.parse('loop a\ntrack bass\n  note c4');
    expect(errors[0]).toMatchObject({ line: 2, message: expect.stringContaining('Indent each track under a loop') });
  });

  it.each([
    ['loop', 1, /name/],
    ['  loop stray', 1, /left margin/],
    ['loop a\nloop b\n  note f4', 2, /one loop/],
    ['loop a\n  step 1/8\n  step 1/4', 3, /only once/],
    ['loop a\n  step 1/0', 2, /step/],
    ['loop a\n  track', 2, /name/],
    ['loop a\n  track many words', 2, /name/],
    ['loop a\n  track 123', 2, /name/],
    ['loop a\n  track bass\n  track bass', 3, /different name/],
    ['loop a\n  track keys\n    track bass', 3, /Align/],
    ['loop a\n  track bass\n    step 1/3', 3, /step/],
    ['loop a\n  track bass\n    step 1/2\n    step 1/4', 4, /only once per track/],
    ['loop a\n  track bass\n  step 1/4', 3, /shared step/],
    ['loop a\n  volume 50', 2, /track/],
    ['loop a\n  instrument tines', 2, /track/],
    ['loop a\n  track keys\n  instrument tines', 3, /inside a track/],
    ['loop a\n  track keys\n    instrument', 3, /name/],
    ['loop a\n  track keys\n    instrument many words', 3, /name/],
    ['loop a\n  track keys\n    instrument tines', 3, /Unknown instrument "tines"/],
    ['loop a\n  track keys\n    instrument tines\n    instrument reed', 4, /only one/],
    ['loop a\n  track bass\n  volume 50', 3, /inside a track/],
    ['loop a\n  track bass\n    volume -1', 3, /0 to 100/],
    ['loop a\n  track bass\n    volume 101', 3, /0 to 100/],
    ['loop a\n  track bass\n    volume 0.5', 3, /whole number/],
    ['loop a\n  track bass\n    volume 0\n    volume 72', 4, /only once per track/],
    ['loop a\n  note d4\n  track bass', 2, /inside a track/],
    ['loop a\n  track bass\n    note g3\n  rest', 4, /inside a track/],
    ['loop a\n  track bass\n    note g3\n  track keys\n    chord sus4', 5, /Indent/],
    ['loop a\n  note', 2, /pitch/],
    ['loop a\n  note h4', 2, /pitch/],
    ['loop a\n  note cb-1', 2, /MIDI/],
    ['loop a\n  note g#9', 2, /MIDI/],
    ['loop a\n  note g9 chord major', 2, /MIDI/],
    ['loop a\n  note c4 chord majro', 2, /Unknown chord/],
    ['loop a\n  note g3\n    chord sus44 for 2', 3, /Unknown chord/],
    ['loop a\n  note c4 for 0', 2, /positive/],
    ['loop a\n  rest for -1', 2, /positive/],
    ['loop a\n  note c4 for 0.0', 2, /positive/],
    ['loop a\n  rest for 9007199254740993', 2, /Shorten/],
    ['loop a\n  rest now', 2, /rest/],
    ['loop a\n  chord major', 2, /Indent/],
    ['loop a\n  note g3 for 4\n    chord minor', 3, /bare note/],
    ['loop a\n  note g3\n    note c4', 3, /Indent/],
    ['loop a\n  unexpected', 2, /Expected/],
  ])('maps a malformed draft to its source line in %s', (doc, line, message) => {
    const result = parser.parse(doc);
    expect(result.success).toBe(false);
    expect(result.errors).toContainEqual({ line, message: expect.stringMatching(message) });
    expect(result.sourceMap.lineToNode(line)?.kind).toBe('loop');
    expect(store.getTriggersByType('note')).toEqual([]);
  });
});

describe('Loop timing words', () => {
  const events = doc => {
    const result = parser.parse(doc);
    expect(result.errors).toEqual([]);
    return result.loop;
  };
  it('reads at, late, fractional for and velocity in any order, keeping sequential notes as before', () => {
    const loop = events('loop take\n  step 1/16\n  note c4 for 4\n  note e4 velocity 90 at 3 late 0.25 for 1.5\n  note g4 chord minor for 2');
    expect(loop.events.map(e => [e.start, e.duration, e.late ?? 0, e.velocity ?? null, !!e.placed])).toEqual([
      [0, 4, 0, null, false], [2, 1.5, 0.25, 90, true], [4, 2, 0, null, false],
    ]);
    expect(loop.length).toBe(6);
    expect(loop.events[2].chord).toBe('minor');
  });
  it('rounds the length up past a fractional end, and takes a set length in steps or bars', () => {
    expect(events('loop a\n  note c4 for 1.5').length).toBe(2);
    expect(events('loop a\n  step 1/16\n  length 2 bars\n  note c4').length).toBe(32);
    expect(events('loop a\n  length 12\n  note c4 at 3').length).toBe(12);
    const phrased = events('loop a\n  step 1/8\n  track keys\n    quantize 60\n    phrase take1\n      length 1 bar\n      note c4 at 2');
    expect(phrased.tracks[0].quantize).toBe(60);
    expect(phrased.tracks[0].phrases[0].length).toBe(8);
  });
  it('explains mistakes', () => {
    for (const [doc, line, message] of [
      ['loop a\n  note c4 at 0', 2, /whole step from 1/],
      ['loop a\n  note c4 late 1', 2, /smaller than one step/],
      ['loop a\n  note c4 velocity 200', 2, /1 to 127/],
      ['loop a\n  quantize 120', 2, /0 \(as played\) to 100/],
      ['loop a\n  length 4\n  note c4 at 6', 3, /after the end/],
      ['loop a\n  note c4 at 1025', 2, /Shorten/],
      ['loop a\n  track k\n    length 2\n    phrase v\n      note c4', 3, /inside each phrase/],
    ]) {
      const result = parser.parse(doc);
      expect(result.errors[0]).toMatchObject({ line, message: expect.stringMatching(message) });
    }
  });
});
