import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';

const module = new WebAssembly.Module(readFileSync(new URL('../src/engine/wire/wire.wasm', import.meta.url)));
const source = readFileSync(new URL('../src/engine/wire/wire-processor.js', import.meta.url), 'utf8');

// Run the actual processor and Wasm in one worklet scope, as in the browser.
function studio() {
  let Processor;
  const clock = {
    currentFrame: 0, sampleRate: 48000,
    AudioWorkletProcessor: class { port = { postMessage: vi.fn() }; },
    registerProcessor: (id, ctor) => { expect(id).toBe('clarity-wire'); Processor = ctor; },
  };
  runInNewContext(source, clock);
  function strike(options) {
    const gate = { start: 0, seed: 7, midi: 60, velocity: .9, values: [41, 68, 8, 86],
      release: Infinity, silence: Infinity, stop: Infinity, ...options };
    const node = new Processor({ processorOptions: { module, ...gate } });
    function process(at, frames = 128, cents = 0) {
      clock.currentFrame = at;
      const left = new Float32Array(frames), right = new Float32Array(frames);
      const active = node.process([], [[left, right]], { detune: [cents] });
      return { left, right, active };
    }
    function update(changes) {
      Object.assign(gate, changes);
      node.port.onmessage({ data: { ...gate } });
    }
    return { process, update, ended: node.port.postMessage };
  }
  return strike;
}
const peak = samples => Math.max(...samples.map(Math.abs));

describe('Wire on the worklet clock', () => {
  it('schedules fractional blocks, releases through silence and preserves room time', () => {
    const note = studio()({ start: 173, release: 582, silence: 1903, stop: 2200 });
    const { left, right, active } = note.process(0, 2048);
    expect(active).toBe(true);
    expect(peak(left.slice(0, 173))).toBe(0);
    expect(peak(left.slice(173, 582))).toBeGreaterThan(.01);
    expect(peak(right.slice(582, 1903))).toBeGreaterThan(.01);
    expect(peak(left.slice(1903))).toBe(0);
    expect(note.ended).not.toHaveBeenCalled();
    expect(note.process(2048, 256).active).toBe(false);
    expect(note.ended).toHaveBeenCalledOnce();
  });

  it('keeps the strike fixed, follows live controls and bend, then rebooks a gate', () => {
    const strike = studio();
    const note = strike(), same = strike(), bend = strike(), mute = strike();
    for (const n of [note, same, bend, mute]) n.process(0, 128);
    note.update({ values: [90, 4, 8, 86] });
    const unchanged = note.process(128).left;
    expect(unchanged).toEqual(same.process(128).left);
    expect(bend.process(128, 128, 200).left).not.toEqual(unchanged);
    mute.update({ values: [41, 68, 100, 86] });
    const stopped = mute.process(128, 16000);
    expect(peak(stopped.left.slice(-600))).toBeLessThan(.002);
    same.update({ release: 512, silence: 800, stop: 840 });
    same.update({ release: 6500, silence: 8500, stop: 8800 });
    same.update({ values: [41, 68, 8, 0] });
    // Wait ten 12 ms time constants for the paired course to fade.
    const dry = same.process(256, 5760);
    expect(peak(dry.left.slice(-500))).toBeGreaterThan(.02);
    expect(peak(dry.left.map((x, i) => x - dry.right[i]).slice(-500))).toBeLessThan(.002);
  });

  it('never steals a held key for future notes, cancelled notes or a burst of steal fades', () => {
    const strike = studio();
    for (let i = 0; i < 64; i++) {
      const pending = strike({ start: 1024 });
      expect(peak(pending.process(0).left)).toBe(0);
      pending.update({ stop: 1024 });
      expect(pending.process(128, 896).active).toBe(false);
    }
    const chord = Array.from({ length: 32 }, () => strike());
    const reference = chord[0].process(1024).left;
    expect(peak(reference)).toBeGreaterThan(.01);
    for (const n of chord.slice(1)) expect(n.process(1024).left).toEqual(reference);
    const waiting = strike({ start: 1024 });
    expect(peak(waiting.process(1024).left)).toBe(0);
    chord[1].update({ stop: 1160 });
    expect(chord[1].process(1152).active).toBe(false);
    expect(waiting.process(1152).left).toEqual(reference);
    expect(chord[0].process(1152).left).toEqual(chord[2].process(1152).left);
  });

  it('gives a live tap a brief strike without lengthening sequenced gates', () => {
    const strike = studio();
    const gate = { release: 9, silence: 9000, stop: 9100 };
    const live = strike({ ...gate, live: true }).process(0, 1200);
    expect(live.left).toEqual(strike().process(0, 1200).left);
    expect(live.left).not.toEqual(strike(gate).process(0, 1200).left);
  });
});
