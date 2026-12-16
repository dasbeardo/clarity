import { describe, expect, it } from 'vitest';
import { nextDisplay, savedDisplay, SignalHistory } from '../src/ui/visualizer.js';

function frame(level = 0) {
  return {
    wave: Float32Array.of(-level),
    fine: Float32Array.of(level),
    coarse: Float32Array.of(level),
    leftPeak: level, rightPeak: level / 2,
    leftRms: level / 2, rightRms: level / 4,
  };
}

describe('live visualizer', () => {
  it('defaults to terrain and restores only known views', () => {
    for (const name of ['terrain', 'pocket', 'trace', 'memory']) expect(savedDisplay(name)).toBe(name);
    for (const bad of [null, '', 'constructor', 'unknown']) expect(savedDisplay(bad)).toBe('terrain');
  });

  it('cycles once per tap and wraps back to terrain', () => {
    const order = ['terrain', 'pocket', 'trace', 'memory'];
    expect(order.map(nextDisplay)).toEqual(['pocket', 'trace', 'memory', 'terrain']);
    expect(nextDisplay('unknown')).toBe('terrain');
  });

  it('preserves past samples even as the analyser rewrites its buffers', () => {
    const history = new SignalHistory(frame());
    const signal = frame(1);
    history.advance(1, signal);
    signal.wave[0] = signal.fine[0] = signal.coarse[0] = signal.leftPeak = 0;
    history.advance(2, signal);
    expect(history.rows[1]).toEqual(frame(1));
    expect(history.rows[0].fine[0]).toBe(0);
  });

  it('keeps 4.8 seconds and places a 1.6-second-old peak at row 48', () => {
    const history = new SignalHistory(frame());
    history.advance(0, frame(1));
    for (let i = 1; i <= 48; i++) history.advance(i, frame());
    expect(history.rows[48].leftPeak).toBe(1);
    for (let i = 49; i <= 144; i++) history.advance(i, frame());
    expect(history.rows).toHaveLength(144);
    expect(history.rows.every(r => r.leftPeak === 0)).toBe(true);
  });

  it('holds the last sample over a missed repaint and drops stale sound after a hidden tab', () => {
    const history = new SignalHistory(frame());
    history.advance(4, frame(1));
    history.advance(6, frame(0.5));
    expect(history.rows.slice(0, 3).map(r => r.leftPeak)).toEqual([0.5, 1, 1]);
    history.advance(9999, frame(0.25));
    expect(history.rows[0]).toEqual(frame(0.25));
    expect(history.rows.slice(1).every(r => r.leftPeak === 0)).toBe(true);
  });
});
