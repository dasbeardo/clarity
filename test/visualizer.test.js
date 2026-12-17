import { describe, expect, it } from 'vitest';
import { nextDisplay, savedDisplay, SignalHistory } from '../src/ui/visualizer.js';
import { displays } from '../src/ui/scope-displays.js';
import { mix } from '../src/ui/themes.js';
import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils,
} from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';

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

// A canvas that records each ridge: the frame it shows (its band 0 level,
// read back from the first point) and the colour it was stroked in.
function recorder() {
  const ridges = [];
  let first = null, u = 0;
  const noop = () => {};
  return {
    ridges, canvas: { width: 400, height: 212 },
    beginPath() { first = null; },
    moveTo(x, y) { first ??= { x, y }; },
    lineTo: noop, quadraticCurveTo: noop, fill: noop, fillRect: noop, ellipse: noop,
    save: noop, restore: noop, translate: noop, scale: noop, fillText: noop,
    stroke() { if (first && first.x !== 6) ridges.push({ x: first.x, y: first.y, stroke: this.strokeStyle, width: this.lineWidth }); },
  };
}

describe('terrain colours', () => {
  const palette = {
    paper: '#000000', ink: '#ffffff', grid: '#111111', center: '#222222', label: '#333333',
    ridge: '#ff00ff', trace: '#ff00ff',
    contours: Array.from({ length: 27 }, () => '#ffffff'),
  };
  // frames[i] heard at tick - i; each frame's level names the tick it was heard
  const framesAt = tick => Array.from({ length: 49 }, (_, i) => ({ ...frame(), fine: Float32Array.of((tick - i) / 1000, 0) }));
  const heardAt = r => {
    const u = (101 - r.x) / 92;
    return Math.round((68 + 84 * u - r.y) / (63 + 21 * u) * 1000);
  };

  it('plain terrain strokes every slice in ink', () => {
    const ctx = recorder();
    displays.terrain(ctx, framesAt(100), { ...palette, slices: [] }, 100);
    expect(ctx.ridges).toHaveLength(27);
    expect(ctx.ridges.every(r => r.stroke === '#ffffff')).toBe(true);
  });

  it('gives each slice the next colour and keeps it as the slice moves back', () => {
    const slices = ['#ff0000', '#00ff00', '#0000ff'];
    const colourOf = new Map();
    for (const tick of [100, 101, 102, 110]) {
      const ctx = recorder();
      displays.terrain(ctx, framesAt(tick), { ...palette, slices }, tick);
      expect(ctx.ridges.length).toBeGreaterThanOrEqual(24);
      for (const r of ctx.ridges) {
        const heard = heardAt(r);
        const u = (101 - r.x) / 92;
        const front = r.width === 3.5;
        // Strip the fade toward the paper to find the slice's own colour
        const own = slices.find(c => (front ? c : mix(palette.paper, c, 0.35 + u * 0.65)) === r.stroke);
        expect(own).toBeDefined();
        if (colourOf.has(heard)) expect(own).toBe(colourOf.get(heard));
        colourOf.set(heard, own);
      }
    }
    // Neighbouring slices differ
    const order = [...colourOf.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
    for (let i = 1; i < order.length; i++) expect(order[i]).not.toBe(order[i - 1]);
  });
});

describe('the display section', () => {
  const parse = text => {
    const store = new InstanceStore();
    const parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
    return { result: parser.parse(text), store };
  };

  it('sets the front colour and slice colours', () => {
    const { result, store } = parse('display\n  front orange\n  slices pink blue #ffcc00');
    expect(result.errors).toEqual([]);
    expect(store.getTriggerAttribute('display', 'front')).toBe('orange');
    expect(store.getTriggerAttribute('display', 'slices')).toBe('pink blue #ffcc00');
  });

  it('explains a slice colour it does not know', () => {
    const { result } = parse('display\n  slices pink mauve');
    expect(JSON.stringify(result.errors)).toMatch(/plain, colors, or colours in order/);
  });
});

