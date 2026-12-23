import { describe, expect, it } from 'vitest';
import * as schemas from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine, midiToFrequency } from '../src/engine/engine.js';
import { LoopPlayer } from '../src/engine/loop-player.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { Transport } from '../src/engine/transport.js';
import { PRESETS } from '../src/presets.js';
import { voiceChord } from '../src/engine/voicing.js';

schemas.initializeChordValues();

// Real parser, transport and voices with a manually advanced Web Audio clock.
function playerFor(extra = '', Player = LoopPlayer) {
  const param = () => ({
    value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {},
    setTargetAtTime(value) { this.value = value; },
  });
  const node = { connect() {}, disconnect() {} };
  const clock = {
    currentTime: 0, state: 'running', destination: node,
    createGain: () => ({ ...node, gain: param() }),
    createBiquadFilter: () => ({ ...node, frequency: param(), Q: param() }),
    createStereoPanner: () => ({ ...node, pan: param() }),
    createConstantSource: () => ({ ...node, offset: param(), start() {}, stop() {} }),
    createOscillator: () => ({
      ...node, frequency: param(), detune: param(), start() {}, stop(at) { this.stopTime = at; },
    }),
  };
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  function parse(doc) {
    const result = parser.parse(doc);
    expect(result.errors).toEqual([]);
    return result.loop;
  }
  function score(...rows) {
    return parse([
      'oscillator lead', '  release 10', 'master', '  release 10', extra,
      'loop dusk', ...rows.map(row => '  ' + row),
    ].join('\n'));
  }
  const engine = new AudioEngine(clock, store);
  const transport = new Transport(clock);
  engine.setTransport(transport);
  const player = new Player(engine);
  const voices = () => [...engine.voices.values()];
  function tick(time) {
    clock.currentTime = time;
    for (const v of voices()) {
      if (v.endTime <= time) v.oscillators[0].osc.onended();
    }
    transport._tick();
  }
  return { player, engine, clock, transport, parse, score, tick, voices };
}

describe('LoopPlayer', () => {
  it('plays the written pitches through each chord oscillator group, independent of live harmony', () => {
    const { player, engine, score, tick, voices } = playerFor([
      '  chord minor',
      'play', '  mode arp', 'play pulse', '  mode strum',
      'oscillator overtone', '  play pulse', '  release 10',
      'oscillator low', '  part bass', 'bass', '  mode root',
    ].join('\n'));
    const loop = score('note c4', 'rest', 'note g3 chord major for 2');
    player.start(loop, 120);
    expect(voices().map(v => v.playGroup)).toEqual(['', 'pulse']);
    expect(voices().every(v => v.frequency === midiToFrequency(60))).toBe(true);
    tick(0.375);
    expect(player.position()).toMatchObject({ step: 1.5, tempo: 120 });
    expect(player.position().event).toBe(loop.events[1]);
    expect(voices()).toHaveLength(0);
    tick(0.42);
    const chord = voices().filter(v => v.playGroup === '');
    expect(chord.map(v => v.frequency)).toEqual([55, 59, 62].map(midiToFrequency));
    expect(chord.map(v => v.isSynthetic)).toEqual([false, true, true]);
    expect(voices()).toHaveLength(6);
    // Each play group covers the same three tones.
    for (const v of voices()) expect(v.voiceGain.gain.value).toBeCloseTo(1 / Math.sqrt(3));
    expect(voices().every(v => v.noteScope === 'note_g3' && v.releaseAt === 1)).toBe(true);
    expect(engine._lastChord).toBeNull();
    expect(engine.handles.size).toBe(0);
  });

  it.each([
    ['major7', 'on', 4, 0.5],
    ['major', 'on', 3, 1 / Math.sqrt(3)],
    ['major', 'off', 3, 1],
    ['none', 'on', 1, 1],
  ])('balances %s with balance %s equally on keys, preview and playback', (chord, balance, size, gain) => {
    const { player, engine, score, voices } = playerFor(`  chord ${chord}\n  balance ${balance}`);
    const loop = score(chord === 'none' ? 'note c4' : `note c4 chord ${chord}`);
    const levels = () => voices().slice(-size).map(v => v.voiceGain.gain.value);
    engine.noteOn(60);
    const live = levels();
    expect(live).toHaveLength(size);
    for (const level of live) expect(level).toBeCloseTo(gain);
    player.audition(loop, loop.events[0]);
    expect(voices()).toHaveLength(2 * size);
    expect(levels()).toEqual(live);
    player.start(loop);
    expect(voices()).toHaveLength(2 * size);
    expect(levels()).toEqual(live);
  });

  it('spaces score chords by master voicing and leads them near the written octave', () => {
    const chordOf = (extra, ...rows) => {
      const { player, score, tick, voices } = playerFor(extra);
      player.start(score(...rows), 120);
      const midi = v => Math.round(69 + 12 * Math.log2(v.frequency / 440));
      const heard = [voices().map(midi)];
      tick(0.2);
      heard.push(voices().filter(v => v.noteScope === 'note_f4').map(midi));
      return heard.map(notes => [...notes].sort((a, b) => a - b));
    };
    const [closeC] = chordOf('', 'note c4 chord major');
    expect(closeC).toEqual([60, 64, 67]);
    const [dropC] = chordOf('  voicing drop2', 'note c4 chord major');
    expect(dropC).toEqual(voiceChord(60, [0, 4, 7], { voicing: 'drop2' }).sort((a, b) => a - b));
    expect(dropC).not.toEqual(closeC);
    const [first, second] = chordOf('  leading on', 'note c4 chord major', 'note f4 chord major');
    expect(first).toEqual([60, 64, 67]);
    // F major led from C major moves by small steps rather than jumping to root position.
    expect(second).toEqual([60, 65, 69]);
  });

  it('ties common pitches within a held root and reattacks them at a new root', () => {
    const { player, score, tick, voices } = playerFor();
    const loop = score('note g3', '  chord sus4 for 2', '  chord major',
      '  chord dominant7', 'note g3 chord major');
    player.start(loop, 120);
    expect(voices().map(v => v.releaseAt)).toEqual([1, 0.5, 1]);
    tick(0.42);
    expect(voices().filter(v => v.startTime === 0.5).map(v => v.frequency)).toEqual([midiToFrequency(59)]);
    tick(0.67);
    expect(voices().filter(v => v.startTime === 0.75).map(v => v.frequency)).toEqual([midiToFrequency(65)]);
    // Just the seventh is new, but it joins three held tones.
    expect(voices().find(v => v.startTime === 0.75).voiceGain.gain.value).toBe(0.5);
    expect(voices().find(v => v.startTime === 0).voiceGain.gain.value).toBeCloseTo(1 / Math.sqrt(3));
    tick(0.92);
    expect(voices().filter(v => v.startTime === 1)).toHaveLength(3);
  });

  it('replaces a change during lookahead but shows the old score until the audible boundary', () => {
    const { player, score, tick, voices, transport } = playerFor();
    const original = score('note c4 for 2');
    player.start(original, 120);
    tick(0.43);
    const stale = voices().find(v => v.startTime === 0.5);
    player.queue(score('note d4'), 120);
    const replaced = voices().at(-1);
    const edited = score('note e4 for 2');
    player.queue(edited, 100);
    expect(stale.releaseAt).toBe(0.43);
    expect(replaced.releaseAt).toBe(0.43);
    expect(player.pending).toBe(true);
    expect(player.position().loop).toBe(original);
    tick(0.5);
    expect(player.pending).toBe(false);
    expect(player.position().loop).toBe(edited);
    expect(player.position().event).toBe(edited.events[0]);
    expect(player.position().step).toBe(0);
    expect(player.position().tempo).toBe(100);
    expect(voices().at(-1).releaseAt).toBeCloseTo(1.1);
    tick(1.05);
    expect(voices().at(-1).startTime).toBeCloseTo(1.1);
    expect(transport.queue).toHaveLength(1);
  });

  it('rebinds unchanged text, cancels pending edits and preserves the current phase', () => {
    const { player, score, tick, voices } = playerFor();
    player.start(score('note c4', 'note e4'), 120);
    tick(0.18);
    const second = voices().at(-1);
    const shifted = score('# shifted lines', 'note c4', 'note e4');
    player.queue(shifted, 120);
    expect(player.position().event).toBe(shifted.events[0]);
    expect(player.pending).toBe(false);
    tick(0.43);
    player.queue(score('note f4'), 100);
    player.queue(shifted, 120);
    expect(player.pending).toBe(false);
    expect(voices()).toContain(second);
    expect(second.releaseAt).toBe(0.5);
    tick(0.5);
    expect(voices().filter(v => v.startTime === 0.5).map(v => v.frequency)).toEqual([midiToFrequency(60)]);
    player.queue(shifted, 140);
    expect(player.pending).toBe(true);
    player.queue(null);
    expect(player.pending).toBe(false);
  });

  it('keeps a live voice when rapid edits replace several short cycles in lookahead', () => {
    const { engine, player, score, voices } = playerFor();
    const a = score('step 1/32', 'note c4 chord major7');
    const b = score('step 1/32', 'note f4 chord major7');
    engine.noteOn(57);
    const live = voices()[0];
    player.start(a, 240);
    for (const edit of [b, a, b, a]) player.queue(edit, 240);
    expect(live.releaseAt).toBe(Infinity);
    expect(voices().filter(v => v.startTime < v.releaseAt)).toHaveLength(17);
  });

  it('stops only its own sound and callbacks, including booked attacks and release tails', () => {
    const { player, engine, score, tick, voices, transport } = playerFor();
    const loop = score('note c4');
    const live = engine.noteOn(60);
    const external = transport.schedule(1, () => live.off());
    player.start(loop, 120);
    tick(0.17);
    const [manual, sounding, future] = voices();
    player.stop();
    expect(sounding.endTime).toBeCloseTo(0.18);
    expect(future.oscillators[0].osc.stopTime).toBeLessThan(future.startTime);
    expect(transport.queue).toEqual([external]);
    expect(player.position()).toBeNull();
    expect(player.running).toBe(false);
    tick(0.75);
    expect(voices()).toEqual([manual]);
    expect(manual.releaseAt).toBe(Infinity);
  });

  it('skips missed attacks across a tempo change and resumes at the correct pitch', () => {
    const { player, score, tick, voices } = playerFor();
    player.start(score('note c4 for 2'), 120);
    player.queue(score('note g4', 'note a4', 'rest'), 100);
    tick(2.32);
    expect(voices()).toHaveLength(0);
    expect(player.position().step).toBeCloseTo(0.02 / 0.3);
    tick(2.53);
    expect(voices()).toHaveLength(1);
    expect(voices()[0].startTime).toBeCloseTo(2.6);
    expect(voices()[0].frequency).toBe(midiToFrequency(69));
  });

  it('books each fast cycle once and keeps a bounded number of voices and callbacks', () => {
    const { player, score, tick, voices, transport } = playerFor();
    player.start(score('step 1/32', 'note c4'), 240);
    const hits = new Map();
    for (let i = 0; i <= 400; i++) {
      tick(i / 40);
      for (const v of voices()) hits.set(v.id, v.startTime);
      expect(transport.queue).toHaveLength(1);
      expect(player._voices.size).toBeLessThan(8);
    }
    expect([...hits.values()]).toEqual(Array.from({ length: 324 }, (_, i) => i / 32));
  });

  it('previews only the selected event when stopped and cancels it on Play', () => {
    const { player, score, voices, tick } = playerFor();
    const loop = score('rest', 'note d4 chord minor for 6');
    player.audition(loop, loop.events[0], 100);
    expect(voices()).toHaveLength(0);
    player.audition(loop, loop.events[1], 100);
    expect(voices().map(v => v.frequency)).toEqual([62, 65, 69].map(midiToFrequency));
    expect(voices().every(v => v.releaseAt <= 0.6)).toBe(true);
    expect(player.running).toBe(false);
    tick(0.12);
    player.start(loop, 100);
    player.audition(loop, loop.events[1], 100);
    tick(0.15);
    expect(voices()).toHaveLength(0);
  });
});

describe('Track instruments', () => {
  const setup = () => playerFor('', TrackPlayer);
  const layers = [
    'master', '  attack 50', '  decay 180', '  sustain 75', '  release 160',
    'variable level = 90', 'oscillator base', '  wave triangle',
    'note c4', '  oscillator overtone', '    wave square', '  lowpass onlynote', '    frequency 2300',
    'key 1', '  chord minor', '  pitch 35', '  oscillator modifier', '    wave sine',
    'instrument bright', '  attack 20', '  sustain 40', '  variable level = 24',
    '  oscillator bell', '    wave sine', '    volume level', '    detune 23',
    '    pitch 0', '      modulation vib', '  lfo vib', '    rate 3.5', '    depth 12',
    '  lowpass mellow', '    frequency 980',
    'instrument warm', '  release 95', '  oscillator body', '    wave sawtooth', '  pan right', '    position 10',
    'loop together', '  track keys', '    instrument bright', '    note c4 for 16',
    '  track bass', '    instrument warm', '    note c4 for 16', '  track plain', '    note c4 for 16',
  ].join('\n');
  const waves = voice => voice.oscillators.map(o => o.osc.type);

  it('isolates two timbres on the same pitch alongside an unassigned part', () => {
    const { player, parse, voices } = setup();
    player.start(parse(layers), 120);
    const [keys, bass, plain] = voices();
    expect(voices().map(v => v.instrument)).toEqual(['bright', 'warm', null]);
    expect(voices().map(waves)).toEqual([['sine'], ['sawtooth'], ['triangle', 'square']]);
    expect(voices().map(v => v.scopedProcessors.map(p => p.name))).toEqual([['mellow'], ['right'], ['onlynote']]);
    expect(voices().map(v => v.modulators.length)).toEqual([1, 0, 0]);
    // Each oscillator's envelope takes the instrument's stages, then master's
    const env = voice => voice.oscillators[0].tracker;
    expect(env(keys).valueAt(0.02)).toBe(1);
    expect(env(keys).valueAt(0.2)).toBeCloseTo(0.4);
    expect(keys.oscillators[0].release).toBe(0.16);
    expect(bass.oscillators[0].release).toBe(0.095);
    expect(env(bass).valueAt(0.05)).toBe(1);
    expect(env(plain).valueAt(0.3)).toBeCloseTo(0.75);
  });

  it('keeps the instrument on preview, live chord keys, mute and rejoin', () => {
    const { engine, player, parse, voices, tick } = setup();
    const loop = parse(layers);
    const [keys] = loop.tracks;
    player.audition(keys, keys.events[0], 120);
    expect(voices().map(waves)).toEqual([['sine']]);
    const live = engine.noteOn(60, { instrument: 'bright', keyScope: 'key_1' });
    expect(live.notes).toEqual([60, 63, 67]);
    const chord = voices().slice(1);
    expect(chord.map(waves)).toEqual([['sine'], ['sine'], ['sine']]);
    for (const v of chord) {
      expect(v.oscillators[0].osc.detune.value).toBe(58);
      expect(v._liveOscs[0].levelGain.gain.value).toBe(0.24);
    }
    player.start(loop, 120);
    tick(0.3);
    player.setMuted('keys', true);
    tick(0.6);
    player.setMuted('keys', false);
    expect(voices().at(-1)).toMatchObject({ instrument: 'bright', startTime: 0.6, releaseAt: 4 });
    player.stop();
    expect(voices()).toEqual(chord);
    live.off();
  });

  it('replaces a deleted instrument only at the edited track’s repeat, including late corrections', () => {
    const { player, engine, parse, voices, tick } = setup();
    const doc = (name, wave) => [
      'instrument ' + name, '  oscillator tone', '    wave ' + wave,
      'instrument sky', '  oscillator air', '    wave triangle',
      'loop pair', '  track pulse', '    instrument ' + name, '    note c4', '    note d4',
      '  track horizon', '    instrument sky', '    note g4 for 32',
    ].join('\n');
    player.start(parse(doc('old', 'sine')), 120);
    const held = voices()[1];
    const change = (name, wave) => {
      const score = parse(doc(name, wave));
      engine.applySnapshot();
      player.queue(score, 120);
    };
    tick(0.1);
    change('next', 'square');
    expect(player.pendingFor('pulse')).toBe(true);
    expect(player.pendingFor('horizon')).toBe(false);
    tick(0.21);
    expect(waves(voices().at(-1))).toEqual(['sine']);
    tick(0.43);
    expect(waves(voices().at(-1))).toEqual(['square']);
    change('last', 'sawtooth');
    tick(0.5);
    expect(voices().filter(v => v.startTime === 0.5).map(waves)).toEqual([['sawtooth']]);
    expect(voices().filter(v => v.instrument === 'sky')).toEqual([held]);
    expect(held.releaseAt).toBe(8);
  });

  it('keeps the last good instrument when an invalid edit cancels a queued phrase during a rest', () => {
    const { player, engine, parse, voices, tick } = setup();
    const doc = (volume, note) => [
      'instrument lead', '  oscillator body', '    volume ' + volume,
      'song', '  2 bars verse: keys', 'loop test', '  track keys', '    instrument lead',
      '    phrase verse', '      rest', '      note ' + note,
    ].join('\n');
    player.start(parse(doc(50, 'd4')), 120);
    tick(0.1);
    expect(voices()).toHaveLength(0);
    const edit = parse(doc(90, 'g4'));
    engine.applySnapshot();
    player.queue(edit, 120);
    expect(player.pending).toBe(true);
    player.queue(null);
    expect(player.pending).toBe(false);
    for (const onset of [0.25, 0.75]) {
      tick(onset - 0.04);
      const voice = voices().at(-1);
      expect(voice.startTime).toBeCloseTo(onset);
      expect(voice.frequency).toBe(midiToFrequency(62));
      expect(voice._liveOscs[0].levelGain.gain.value).toBe(0.9);
    }
  });

  it('updates named oscillator, variable and filter controls on the held voice after a reparse', () => {
    const { player, engine, parse, voices, tick } = setup();
    player.start(parse(layers), 120);
    const [keys, bass] = voices();
    const bus = engine.busIn;
    tick(0.4);
    const next = parse(layers.replace('level = 24', 'level = 48').replace('detune 23', 'detune 15')
      .replace('frequency 980', 'frequency 640').replace('master', 'lowpass mix\nmaster\n  filter mix'));
    engine.applySnapshot();
    player.queue(next, 120);
    expect(player.pending).toBe(false);
    expect(voices()[0]).toBe(keys);
    expect(keys._liveOscs[0].levelGain.gain.value).toBe(0.48);
    expect(keys.oscillators[0].osc.detune.value).toBe(15);
    expect(keys._procs[0].params.frequency.value).toBe(640);
    expect(bass.oscillators[0].osc.detune.value).toBe(0);
    expect(engine.busIn).toBe(bus);
  });
});

describe('TrackPlayer', () => {
  const setup = () => playerFor('', TrackPlayer);

  it('plays all 48 bars of First Light, changing only the lead in the last chorus', () => {
    const { player, parse, voices, tick, transport } = setup();
    const score = parse(PRESETS.find(p => p.name === 'First Light · Full Song').doc);
    expect(score.song.beats).toBe(192);
    player.start(score, 100);
    const heard = new Set(voices());
    const phrases = () => score.tracks.map(t => player.position(t.name)?.loop.phraseName);
    for (let i = 1; i <= 2304; i++) {
      tick(i / 20);
      if (i === 576) expect(phrases()).toEqual(['chorus', undefined, 'chorus', 'chorus', 'chorus']);
      if (i === 1728) expect(phrases()).toEqual(['chorus', undefined, 'chorus', 'lift', 'chorus']);
      for (const voice of voices()) heard.add(voice);
    }
    const opening = [...heard].filter(v => v.instrument === 'haze' && v.startTime < 38.4);
    expect(opening).toMatchObject([{ noteName: 'g4', startTime: 0, releaseAt: 38.4 }]);
    expect(heard.size).toBe(650);
    expect(player.running).toBe(false);
    expect(transport.queue).toHaveLength(0);
  });

  it('plays First Light from the score, including the break and the single 16-bar G', () => {
    const { player, parse, voices, tick, transport } = setup();
    const score = parse(PRESETS.find(p => p.name === 'First Light').doc);
    player.start(score, 100);
    const heard = new Set(voices());
    for (let i = 1; i <= 768; i++) {
      tick(i / 20);
      for (const voice of voices()) heard.add(voice);
    }
    const part = name => [...heard].filter(v => v.instrument === name);
    expect(part('haze')).toMatchObject([{ noteName: 'g4', startTime: 0, releaseAt: 38.4 }]);
    expect(part('round')[0].startTime).toBeCloseTo(4.8);
    expect(part('reed')[0].startTime).toBeCloseTo(9.9);
    expect(part('tines').some(v => v.startTime >= 19.2 && v.startTime < 24)).toBe(false);
    expect(heard.size).toBe(150);
    expect(player.running).toBe(false);
    expect(transport.queue).toHaveLength(0);
  });

  it('makes room for a live key from a release tail before stealing the held track', () => {
    const { player, engine, score, tick, voices } = setup();
    engine.maxVoices = 2;
    player.start(score('track held', '  note g4 for 128', 'track pulse', '  note c4', '  rest'), 120);
    const [held, pulse] = voices();
    tick(0.26);
    expect(voices()).toContain(pulse);
    engine.noteOn(55);
    expect(voices()).not.toContain(pulse);
    expect(voices()).toContain(held);
    expect(held.releaseAt).toBe(32);
  });

  it('holds G4 for 38.4 seconds as piano and bass repeat, including a corrected piano edit', () => {
    const { player, score, tick, voices } = setup();
    const phrase = note => score(
      'track horizon', '  note g4 for 128',
      'track piano', '  note c4', '  rest', '  note ' + note, '  rest',
      'track bass', '  step 1/4', '  note f2 for 2', '  note g2 for 2',
    );
    player.start(phrase('e4'), 100);
    const held = voices()[0];
    expect(held.frequency).toBe(midiToFrequency(67));
    expect(held.releaseAt).toBeCloseTo(38.4);
    const starts = new Map();
    for (let i = 0; i < 38.4 * 40; i++) {
      tick(i / 40);
      if (i === 22) {
        player.queue(phrase('d4'), 100);
        expect(player.pendingFor('piano')).toBe(true);
        expect(player.pendingFor('horizon')).toBe(false);
        player.queue(null);
        expect(player.pending).toBe(false);
        player.queue(phrase('f4'), 100);
      }
      for (const v of voices()) if (v.startTime < 38.4) starts.set(v.id, v);
    }
    const attacks = midi => [...starts.values()].filter(v => v.frequency === midiToFrequency(midi));
    expect(attacks(67)).toEqual([held]);
    expect(held.releaseAt).toBeCloseTo(38.4);
    expect(attacks(60)).toHaveLength(32);
    expect(attacks(64)).toHaveLength(1);
    expect(attacks(65)).toHaveLength(31);
    expect(attacks(65)[0].startTime).toBeCloseTo(1.8);
    expect(attacks(41)).toHaveLength(16);
    expect(attacks(43)).toHaveLength(16);
    tick(38.4);
    expect(player.position('horizon').step).toBe(0);
  });

  it('places exactly 64 three-step pulses against twelve bars and meets the downbeat every three bars', () => {
    const { player, score, tick, voices, transport } = setup();
    const loop = score('step 1/16',
      'track pulse', '  note g3 for 2', '  rest',
      'track beat', '  step 1/4', '  note c3', '  rest for 3',
    );
    player.start(loop, 100);
    const hits = new Map();
    for (let i = 0; i < 28.8 * 40; i++) {
      tick(i / 40);
      for (const v of voices()) if (v.startTime < 28.8 - 1e-8) hits.set(v.id, v);
    }
    const times = midi => [...hits.values()].filter(v => v.frequency === midiToFrequency(midi))
      .map(v => Math.round(v.startTime * 1000));
    const pulse = times(55);
    expect(pulse).toEqual(Array.from({ length: 64 }, (_, i) => i * 450));
    expect(times(48).filter(t => pulse.includes(t))).toEqual([0, 7200, 14400, 21600]);
    tick(28.8);
    expect(player.position('pulse').step).toBe(0);
    expect(player.position('beat').step).toBe(0);
    expect(transport.queue).toHaveLength(2);
  });

  it('mutes only its own G and rejoins a held chord in phase, including previously tied notes', () => {
    const { player, engine, score, tick, voices, transport } = setup();
    const loop = score(
      'track held', '  note g3', '    chord sus4 for 2', '    chord dominant7 for 2',
      'track other', '  note g3 for 8',
    );
    engine.noteOn(55);
    const live = voices()[0];
    player.start(loop, 120);
    const other = voices().at(-1);
    tick(0.42);
    player.setMuted('held', true);
    expect(voices()).toEqual([live, other]);
    tick(0.62);
    expect(player.position('held').event.chord).toBe('dominant7');
    player.setMuted('held', false);
    expect(voices().slice(2).map(v => v.frequency)).toEqual([55, 62, 59, 65].map(midiToFrequency));
    // Rejoining restores each tone at its original attack level.
    expect(voices().slice(2).map(v => v.chordSize)).toEqual([3, 3, 4, 4]);
    expect(voices().slice(2).every(v => v.startTime === 0.62 && v.releaseAt === 1)).toBe(true);
    player.setMuted('held', true);
    player.stop();
    expect(transport.queue).toHaveLength(0);
    expect(voices()).toEqual([live]);
    expect(live.releaseAt).toBe(Infinity);
    player.start(loop, 120);
    expect(voices()).toHaveLength(2);
    player.clearMutes();
    expect(voices()).toHaveLength(5);
  });

  it('restarts all parts at the next bar on a tempo change, including a held note and a non-aligned pulse', () => {
    const { player, score, tick, voices } = setup();
    const loop = score('track long', '  note g4 for 64', 'track pulse', '  note c3 for 3');
    player.start(loop, 120);
    const long = voices()[0];
    tick(0.2);
    player.queue(loop, 100);
    expect(player.tempoPending).toBe(true);
    for (let i = 9; i <= 78; i++) tick(i / 40);
    expect(long.releaseAt).toBe(2);
    expect(voices().find(v => v.startTime === 1.5).releaseAt).toBe(2);
    expect(player.position('long').tempo).toBe(120);
    tick(2);
    expect(player.tempoPending).toBe(false);
    expect(player.pending).toBe(false);
    expect(voices().filter(v => v.startTime === 2)).toHaveLength(2);
    tick(2.3);
    for (const part of loop.tracks) {
      expect(player.position(part.name)).toMatchObject({ step: 1, tempo: 100 });
    }
  });

  it('preserves the original long voice if a tempo change is cancelled inside lookahead', () => {
    const { player, score, tick, voices } = setup();
    const loop = score('track high', '  note g4 for 24', 'track low', '  note c3 for 8');
    player.start(loop, 120);
    const high = voices()[0];
    const stop = high.endTime;
    tick(1.94);
    player.queue(loop, 100);
    expect(high.releaseAt).toBe(2);
    player.queue(null);
    expect(player.pending).toBe(false);
    expect(player.tempoPending).toBe(false);
    tick(2);
    expect(voices().filter(v => v.startTime === 2).map(v => v.releaseAt)).toEqual([4]);
    expect(voices().filter(v => v.frequency === midiToFrequency(67))).toEqual([high]);
    expect(high.releaseAt).toBe(6);
    expect(high.oscillators[0].osc.stopTime).toBe(stop);
    expect(player.position('high')).toMatchObject({ step: 8, tempo: 120 });
  });

  it('undoes repeated last-moment tempo changes without doubling chords or retriggering a live key', () => {
    const { player, engine, score, tick, voices } = playerFor([
      'envelope sweep', '  attack 3500',
      'oscillator air', '  attack 3000', '  pitch 0', '    modulation sweep',
    ].join('\n'), TrackPlayer);
    const loop = score('track high', '  note g4 chord major7 for 24', 'track low', '  note c3 chord minor7 for 32');
    engine.maxVoices = 17; // two four-note chords, their booked replacements and one live note
    engine.noteOn(67);
    const live = voices()[0];
    player.start(loop, 120);
    const held = voices().slice(1);
    const gates = () => held.map(v => [v.releaseAt, v.endTime,
      ...v.oscillators.map(o => o.tracker.points.slice()), v.modulators[0].tracker.points.slice()]);
    const before = gates();
    tick(1.94);
    for (let i = 0; i < 4; i++) {
      player.queue(loop, 80);
      player.queue(loop, 90);
      expect(voices()).toHaveLength(17);
      expect(held.every(v => v.releaseAt === 2)).toBe(true);
      player.queue(loop, 120);
      expect(voices().map(v => v.id)).toEqual([live, ...held].map(v => v.id));
    }
    tick(2.01);
    expect(live.releaseAt).toBe(Infinity);
    expect(gates()).toEqual(before);
    tick(2.4);
    expect(voices()).toHaveLength(9);
    expect(held.every(v => v.startTime === 0 && v.oscillators.every(o => o.osc.stopTime === v.endTime))).toBe(true);
  });

  it('retires old sustains if a stall skips the tempo boundary entirely', () => {
    const { player, score, tick, voices } = setup();
    const loop = score('track high', '  note g4 for 128', 'track low', '  note c3');
    player.start(loop, 120);
    const high = voices()[0];
    player.queue(loop, 100);
    tick(2.53);
    expect(high.releaseAt).toBe(2);
    expect(player.position('low').tempo).toBe(100);
    expect(voices().filter(v => v.startTime > 0).map(v => v.startTime)).toEqual([2.6]);
  });

  it('preserves a promoted or renamed part, joins new parts on a beat, and removes them without ghost attacks', () => {
    const { player, score, tick, voices, transport } = setup();
    const flat = score('note d3 for 16');
    const together = score('track pad', '  note d3 for 16', 'track high', '  note c5');
    player.start(flat, 120);
    const old = voices()[0];
    tick(0.45);
    player.queue(together, 120);
    expect(player.position('pad').step).toBeCloseTo(1.8);
    expect(player.position('high')).toBeNull();
    expect(player.pendingFor('high')).toBe(true);
    expect(voices().at(-1).startTime).toBe(0.5);
    player.queue(null);
    expect(voices()).toEqual([old]);
    player.queue(together, 120);
    tick(0.5);
    expect(player.position('high').step).toBe(0);
    expect(player.pendingFor('high')).toBe(false);
    tick(0.7);
    player.queue(score('track bass', '  note d3 for 16', 'track high'), 120);
    expect(voices()).toEqual([old]);
    expect(player.position('bass').step).toBeCloseTo(2.8);
    expect(player.position('pad')).toBeNull();
    expect(player.position('high')).toBeNull();
    expect(transport.queue).toHaveLength(1);
    player.queue(score('track bass', 'track high'), 120);
    expect(player.running).toBe(false);
    expect(voices()).toHaveLength(0);
    expect(transport.queue).toHaveLength(0);
  });

  it('applies track volume to previews and every chord tone with changes on the next wrap', () => {
    const { player, score, tick, voices } = setup();
    const parts = volume => score('track keys', '  volume ' + volume, '  note c4 chord major',
      'track bass', '  note c3 for 8');
    const original = parts(50);
    const track = original.tracks[0];
    player.audition(track, track.events[0], 120);
    expect(voices().map(v => v.velocity)).toEqual([64, 64, 64]);
    for (const v of voices()) expect(v.voiceGain.gain.value).toBeCloseTo(64 / 127 / Math.sqrt(3));
    player.start(original, 120);
    player.audition(track, track.events[0], 120);
    expect(voices().map(v => v.velocity)).toEqual([64, 64, 64, 127]);
    tick(0.2);
    player.queue(parts(25), 120);
    expect(player.pendingFor('keys')).toBe(true);
    expect(player.pendingFor('bass')).toBe(false);
    tick(0.25);
    expect(voices().filter(v => v.startTime === 0.25).map(v => v.velocity)).toEqual([32, 32, 32]);
    player.queue(parts(0), 120);
    tick(0.46);
    expect(voices().some(v => v.startTime === 0.5)).toBe(false);
    tick(0.5);
    expect(player.position('keys').loop.volume).toBe(0);
  });

  it('keeps flat tempo changes on their own wrap and skips missed notes after a stall', () => {
    const { player, score, tick, voices } = setup();
    const loop = score('note c4', 'rest');
    player.start(loop, 120);
    tick(0.1);
    player.queue(loop, 100);
    expect(player.pending).toBe(true);
    expect(player.tempoPending).toBe(false);
    tick(0.5);
    expect(player.position('dusk')).toMatchObject({ step: 0, tempo: 100 });
    tick(3.44);
    expect(voices().map(v => v.startTime)).toEqual([3.5]);
  });
});

describe('Recorded timing in a loop', () => {
  it('balances the recorded chord independently of an overlapping note and its timing', () => {
    const { player, score, tick, voices } = playerFor('  balance on');
    const loop = score('quantize 50', 'note c3 for 4 velocity 100',
      'note c4 chord major7 at 2 late 0.4 for 1.5 velocity 64');
    const checkChord = notes => {
      expect(notes).toHaveLength(4);
      for (const note of notes) {
        expect(note.velocity).toBe(64);
        expect(note.voiceGain.gain.value).toBeCloseTo(64 / 127 / 2, 6);
      }
    };
    player.audition(loop, loop.events[1], 120);
    checkChord(voices());
    player.start(loop, 120);
    tick(0.23);
    const [bass, ...chord] = voices();
    expect(bass.voiceGain.gain.value).toBeCloseTo(100 / 127, 6);
    checkChord(chord);
    for (const note of chord) {
      expect(note.startTime).toBeCloseTo(0.3, 6);
      expect(note.releaseAt).toBeCloseTo(0.7375, 6);
    }
  });

  it('plays late offsets, overlapping "at" notes and velocity; quantize pulls them onto the grid', () => {
    const run = (...rows) => {
      const { player, score, tick, voices } = playerFor();
      const loop = score(...rows);
      player.start(loop, 120);
      const heard = [];
      // At 120 bpm a 1/8 step lasts 0.25 s. Collect each new voice once.
      const seen = new Set();
      for (let t = 0; t <= 1.0; t += 0.005) {
        tick(t);
        for (const v of voices()) if (!seen.has(v)) {
          seen.add(v);
          heard.push({ at: Math.round(v.startTime * 1000), velocity: v.velocity, end: Math.round(v.releaseAt * 1000) });
        }
      }
      return heard;
    };
    // c4 on step 1 for 4 steps; e4 starts at step 2, 0.4 of a step late, overlapping.
    const loose = run('note c4 for 4', 'note e4 at 2 late 0.4 for 1.5 velocity 64');
    expect(loose[0]).toMatchObject({ at: 0, end: 1000 });
    expect(loose[1]).toMatchObject({ at: 350, end: 725 });
    expect(loose[1].velocity).toBeLessThan(loose[0].velocity);
    const snapped = run('quantize 100', 'note c4 for 4', 'note e4 at 2 late 0.4 for 1.5 velocity 64');
    expect(snapped[1]).toMatchObject({ at: 250, end: 750 });
    const half = run('quantize 50', 'note c4 for 4', 'note e4 at 2 late 0.4 for 1.5 velocity 64');
    expect(half[1].at).toBe(300);
  });

  it('plays a note written early on the downbeat at the end of the loop', () => {
    const { player, score, tick, voices } = playerFor();
    player.start(score('length 4', 'note c4 at 1 late -0.2'), 120);
    for (let t = 0; t <= 0.96; t += 0.02) tick(t);
    expect(voices().map(v => v.startTime)).toEqual([expect.closeTo(0.95)]);
  });
});
