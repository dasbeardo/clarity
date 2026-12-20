import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo, undoDepth } from '@codemirror/commands';
import { initializeChordValues } from '../src/dsl/schemas.js';
import { PRESETS } from '../src/presets.js';
import { controlInfo, linkRange, mapControl, unlinkControl, unmapControl } from '../src/editor/control-edits.js';

initializeChordValues();

const document = text => EditorState.create({ doc: text }).doc;
const variable = name => ({ type: 'variable', name });
const voice = (instrument, attribute) => ({ type: 'voice', name: `instrument_${instrument}:voice`, attribute });
const volume = { type: 'master', attribute: 'volume' };
const daybreak = document(PRESETS.find(preset => preset.name === 'Daybreak').doc);

// Keep each complete operation in one ordinary undo step.
function apply(doc, result) {
  expect(result.error).toBeUndefined();
  const state = EditorState.create({ doc, extensions: [history()] });
  const next = state.update({ changes: result.changes }).state;
  expect(undoDepth(next)).toBe(1);
  let restored;
  undo({ state: next, dispatch: tr => { restored = tr.newDoc; } });
  expect(restored.eq(doc)).toBe(true);
  return next.doc;
}

describe('Learning a control', () => {
  it('reuses Dawn from either linked voice and never duplicates a mapping', () => {
    const glow = voice('mist', 'glow');
    const result = mapControl(daybreak, glow, { number: 1 });
    expect(result).toMatchObject({ name: 'dawn', number: 1 });
    const next = apply(daybreak, result);
    expect(next.toString()).toContain('cc 1\n  controls dawn');
    expect(next.toString()).toContain('    glow dawn\n');
    expect(controlInfo(next, voice('lantern', 'mallet'))).toMatchObject({
      linked: true, name: 'dawn', value: 49, from: 25, to: 76, numbers: [1],
    });
    expect(mapControl(next, variable('dawn'), { number: 1 }).changes).toEqual([]);
    expect(apply(next, unmapControl(next, 'dawn', 1)).eq(daybreak)).toBe(true);
  });

  it('turns the winning literal into a named control without moving its modulation or comments', () => {
    const doc = document(`# Play this
variable master_volume = 17 [0, 100]
master
  volume 20
  volume 72  # level
    modulation velocity * 0.2
oscillator body`);
    expect(controlInfo(doc, volume).suggestion).toBe('master_volume2');
    const next = apply(doc, mapControl(doc, volume, { number: 74 }));
    expect(next.toString()).toContain('variable master_volume2 = 72 [0, 100]\ncc 74\n  controls master_volume2');
    expect(next.toString()).toContain('volume 20\n  volume master_volume2  # level\n    modulation velocity * 0.2');
    expect(controlInfo(next, volume).value).toBe(72);
  });

  it('makes the actual slider bounds explicit for a variable with no range', () => {
    const doc = document('variable high = 240   # Hz');
    const target = { ...variable('high'), min: 0, max: 500, step: 2 };
    const next = apply(doc, mapControl(doc, target, { number: 7 }));
    expect(next.toString()).toBe('variable high = 240 [0, 500]   # Hz\ncc 7\n  controls high\n');
    expect(controlInfo(next, target).number).toBe(7);
  });

  it('asks before replacing a different assignment and preserves every comment on removal', () => {
    const doc = document(`variable one = 1 [0, 100]
variable two = 2 [0, 100]
cc 1 # wheel
  # leave the knob alone
  controls one  # shared
cc 74
  controls one`);
    const choose = replace => mapControl(doc, variable('two'), { number: 1, replace });
    expect(choose().conflict).toBe('one');
    expect(choose('stale').conflict).toBe('one');
    const next = apply(doc, choose('one'));
    expect(next.toString()).toBe(doc.toString().replace('controls one  #', 'controls two  #'));
    expect(controlInfo(next, variable('one')).numbers).toEqual([74]);
    expect(unmapControl(next, 'one', 1).error).toBeTruthy();
    expect(unmapControl(next, 'two', '1').error).toBeTruthy();
    const off = apply(next, unmapControl(next, 'two', 1));
    expect(off.toString()).toContain('# wheel\n  # leave the knob alone\n# shared\ncc 74\n  controls one');
    expect(controlInfo(off, variable('two')).numbers).toEqual([]);
  });

  it('fills an empty CC but refuses to guess between repeated blocks or duplicate assignments', () => {
    const doc = document('variable dawn = 42 [20, 70]\ncc 71');
    const next = apply(doc, mapControl(doc, variable('dawn'), { number: 71 }));
    expect(next.toString()).toBe(doc + '\n  controls dawn');
    for (const tail of ['\ncc 71', '\ncc 071', '\n  controls dawn', '\n  other 5']) {
      const ambiguous = document(next + tail);
      expect(mapControl(ambiguous, variable('dawn'), { number: 71 }).error).toBeTruthy();
      expect(unmapControl(ambiguous, 'dawn', 71).error).toBeTruthy();
    }
  });

  it('does not move a local variable into the preceding section on removal', () => {
    const doc = document('variable dawn = 42 [20, 70]\nmaster\n  volume 65\ncc 1\n  controls dawn\n  variable local = 20');
    expect(controlInfo(doc, variable('dawn')).number).toBe(1);
    expect(unmapControl(doc, 'dawn', 1).error).toBeTruthy();
  });

  it('rejects invalid scores, reserved messages, unsafe names and existing components', () => {
    const doc = document('master\n  volume 60\noscillator lead');
    for (const number of [-1, 12.5, 64, 120, 121, 123, 127, 255]) {
      expect(mapControl(doc, volume, { number }).error).toBeTruthy();
    }
    for (const name of ['__proto__', 'lead', '', '1', 'hi fi', 'a\\nb']) {
      expect(mapControl(doc, volume, { name }).error).toBeTruthy();
    }
    expect(mapControl(document('master\n  volume'), volume).error).toBeTruthy();
    expect(mapControl(doc, { type: 'oscillator', name: 'lead', attribute: 'wave' }).error).toBeTruthy();
  });
});

describe('Linking parameters', () => {
  it('refuses a conflicting encoded scope instead of editing the other key', () => {
    const doc = document('key a\n  pitch 45\nkey b\n  pitch 995');
    const target = { type: 'key_a', name: 'b', attribute: 'pitch' };
    expect(mapControl(doc, target, { number: 16 }).error).toBeTruthy();
  });

  it('never freezes a hot oscillator at the slider maximum', () => {
    const doc = document('variable hot = 180 [0, 200]\noscillator bell\n  volume hot');
    const target = { type: 'oscillator', name: 'bell', attribute: 'volume' };
    expect(unlinkControl(doc, target).error).toBeTruthy();
    expect(mapControl(doc, variable('hot'), { number: 16 }).error).toBeUndefined();
  });

  it('keeps an octave-specific control from binding a variable shadowed by note c', () => {
    const doc = document('variable level = 95 [0, 100]\nnote c\n  variable level = 30\nnote c4\n  oscillator bell\n    volume level');
    const target = { type: 'oscillator', name: 'bell', attribute: 'volume' };
    expect(unlinkControl(doc, target).error).toBeTruthy();
    const literal = document(doc.toString().replace('volume level', 'volume 95'));
    expect(mapControl(literal, target, { name: 'level' }).error).toBeTruthy();
  });

  it('leaves a tempo-synced line alone even when its unit names a variable', () => {
    const doc = document('variable bar = 30 [0, 60]\ndelay echo\n  time 1/8 bar');
    const target = { type: 'delay', name: 'echo', attribute: 'time' };
    expect(mapControl(doc, target, { number: 4 }).error).toMatch(/tempo-synced/);
    expect(unlinkControl(doc, target).error).toMatch(/tempo-synced/);
  });

  it('starts a missing unison control at the single copy already playing', () => {
    const doc = document('oscillator bell');
    const target = { type: 'oscillator', name: 'bell', attribute: 'unison' };
    expect(controlInfo(doc, target).value).toBe(1);
    const next = apply(doc, mapControl(doc, target, { number: 2 }));
    expect(next.toString()).toContain('variable bell_unison = 1 [1, 8]');
  });

  it('requires an explicit range to move an already linked destination off an edge', () => {
    const doc = document('variable low = 0 [0, 100]\nvariable mid = 50 [0, 100]\nmaster\n  volume low');
    expect(mapControl(doc, volume, { name: 'mid' }).error).toBeTruthy();
    expect(mapControl(doc, volume, { name: 'mid', from: 0, to: 100 }).error).toBeUndefined();
    expect(mapControl(doc, volume, { name: 'tiny', from: 0, to: 0.0000001 }).error).toBeTruthy();
  });

  it('suggests short endpoints without changing the current sound', () => {
    const ripple = voice('lantern', 'ripple');
    const info = controlInfo(daybreak, ripple);
    expect(linkRange(info, info.variables[0])).toEqual({ from: 1, to: 52 });
    const next = apply(daybreak, mapControl(daybreak, ripple, { name: 'dawn' }));
    expect(next.toString()).toContain('ripple 1 + (dawn - 25)\n');
    expect(controlInfo(next, ripple)).toMatchObject({ linked: true, value: 25 });
  });

  it('uses a direct link when ranges fit and the two current values agree', () => {
    const doc = document('variable dawn = 49 [25, 76]\nmaster\n  volume 49');
    const next = apply(doc, mapControl(doc, volume, { name: 'dawn' }));
    expect(next.toString()).toBe(doc.toString().replace('volume 49', 'volume dawn'));
  });

  it('starts at the inherited master envelope value, including a reference', () => {
    const doc = document('variable slow = 480 [0, 1000]\nmaster\n  attack slow\noscillator bed');
    const attack = { type: 'oscillator', name: 'bed', attribute: 'attack' };
    expect(controlInfo(doc, attack).value).toBe(480);
    const next = apply(doc, mapControl(doc, attack, { number: 16 }));
    expect(next.toString()).toContain('variable bed_attack = 480 [0, 2000]');
    expect(next.toString()).toContain('oscillator bed\n  attack bed_attack');
    const local = document('master\n  attack 400\ninstrument sky\n  attack 380\n  oscillator bed');
    expect(controlInfo(local, attack).value).toBe(380);
  });

  it('keeps the sound while joining a second destination with other units', () => {
    const doc = document('variable air = 25 [0, 100]\nlowpass tone\n  frequency 2520');
    const target = { type: 'lowpass', name: 'tone', attribute: 'frequency' };
    const info = controlInfo(doc, target);
    expect(info).toMatchObject({ min: 20, max: 20000, value: 2520 });
    expect(linkRange(info, info.variables[0])).toEqual({ from: 20, to: 10020 });
    const next = apply(doc, mapControl(doc, target, { name: 'air' }));
    expect(controlInfo(next, target)).toMatchObject({ linked: true, name: 'air', from: 20, to: 10020, value: 2520 });
    const high = document(next.toString().replace('air = 25', 'air = 100'));
    expect(controlInfo(high, target).value).toBe(10020);
    expect(apply(high, unlinkControl(high, target)).toString()).toContain('frequency 10020');
  });

  it('maps a reversed range, reopens it, updates one side and freezes the latest value', () => {
    const sink = voice('lantern', 'sink');
    const next = apply(daybreak, mapControl(daybreak, sink, { name: 'dawn', from: 70, to: 20 }));
    expect(next.toString()).toContain('sink 70 - (dawn - 25) * 50 / 51');
    expect(controlInfo(next, sink)).toMatchObject({ from: 70, to: 20, value: 46 });
    const linked = apply(next, mapControl(next, sink, { from: 40 }));
    const high = document(linked.toString().replace('dawn = 49', 'dawn = 76'));
    const unlinked = apply(high, unlinkControl(high, sink));
    expect(unlinked.toString()).toContain('sink 20');
    expect(controlInfo(unlinked, voice('mist', 'glow')).value).toBe(76);
  });

  it('can reverse even the first target without changing its value', () => {
    const doc = document('master\n  volume 40');
    const next = apply(doc, mapControl(doc, volume, { name: 'fade', from: 90, to: 10 }));
    expect(controlInfo(next, volume)).toMatchObject({ name: 'fade', value: 40, from: 90, to: 10 });
    expect(controlInfo(next, variable('fade'))).toMatchObject({ value: 60, min: 10, max: 90 });
  });

  it('works across negative and fractional source ranges and on scoped key settings', () => {
    const doc = document('variable pitch = 0 [-0.5, 0.5]\nkey a\n  pitch 0 # wheel');
    const target = { type: 'key_a', attribute: 'pitch' };
    const next = apply(doc, mapControl(doc, target, { name: 'pitch', from: -300, to: 300 }));
    expect(controlInfo(next, { type: 'key', name: 'a', attribute: 'pitch' }))
      .toMatchObject({ value: 0, from: -300, to: 300 });
    expect(apply(next, unlinkControl(next, target)).toString()).toBe(doc.toString());
  });

  it('inserts a missing control under the correct voice', () => {
    const doc = document('instrument sky\n  voice kalimba\n    sink 20\ninstrument other\n  voice kalimba');
    const target = voice('sky', 'ripple');
    const next = apply(doc, mapControl(doc, target, { name: 'air', number: 2 }));
    expect(next.toString()).toContain('    sink 20\n    ripple air\ninstrument other');
    expect(controlInfo(next, target).value).toBe(controlInfo(doc, target).value);
  });

  it('refuses to overwrite a calculation or link a shadowed variable', () => {
    const doc = document(`variable amount = 30 [0, 100]
variable x = 1 [0, 2]
master
  volume amount * x
instrument sky
  variable amount = 50
  voice aurora
    halo 10`);
    expect(mapControl(doc, volume, { name: 'x' }).error).toBeTruthy();
    expect(unlinkControl(doc, volume).error).toBeTruthy();
    for (const value of ['100 + 30', '1 / 4', 'amount + 1']) {
      const calculated = document(doc.toString().replace('amount * x', value));
      expect(mapControl(calculated, volume, { number: 3 }).error).toBeTruthy();
    }
    const halo = voice('sky', 'halo');
    expect(controlInfo(doc, halo).variables.map(v => v.name)).toEqual(['x']);
    expect(mapControl(doc, halo, { name: 'amount' }).error).toBeTruthy();
  });

  it('does not jump from the edge without explicit ranges or write invalid endpoints', () => {
    const doc = document('variable air = 50 [0, 100]\nmaster\n  volume 0');
    for (const options of [{}, { from: -1, to: 20 }, { from: 45, to: 45 }, { from: NaN, to: 10 }]) {
      expect(mapControl(doc, volume, { name: 'air', ...options }).error).toBeTruthy();
    }
    const next = apply(doc, mapControl(doc, volume, { name: 'air', from: 0, to: 50 }));
    expect(controlInfo(next, volume).value).toBe(25);
  });
});
