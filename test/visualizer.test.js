import { describe, expect, it } from 'vitest';
import { nextDisplay, savedDisplay, SignalHistory } from '../src/ui/visualizer.js';
import { displays } from '../src/ui/scope-displays.js';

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
  it('has only Terrain and Trace', () => {
    expect(Object.keys(displays)).toEqual(['terrain', 'trace']);
  });

  it('defaults to terrain and restores only known views', () => {
    for (const name of ['terrain', 'trace']) expect(savedDisplay(name)).toBe(name);
    for (const bad of [null, '', 'constructor', 'unknown', 'pocket', 'memory']) expect(savedDisplay(bad)).toBe('terrain');
  });

  it('toggles between terrain and trace on each tap', () => {
    expect(nextDisplay('terrain')).toBe('trace');
    expect(nextDisplay('trace')).toBe('terrain');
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

  it('keeps 1.6 seconds, with a 1.6-second-old peak at the last row', () => {
    const history = new SignalHistory(frame());
    history.advance(0, frame(1));
    for (let i = 1; i <= 48; i++) history.advance(i, frame());
    expect(history.rows).toHaveLength(49);
    expect(history.rows[48].leftPeak).toBe(1);
    history.advance(49, frame());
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
