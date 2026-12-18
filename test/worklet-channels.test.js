import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const processors = new Map();
const block = () => new Float32Array(128);

beforeAll(async () => {
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('AudioWorkletProcessor', class { port = {}; });
  vi.stubGlobal('registerProcessor', (name, ctor) => processors.set(name, ctor));
  await import('../src/engine/dsp/worklet.js');
});
afterAll(() => vi.unstubAllGlobals());

function renderer(kind) {
  const Processor = processors.get('clarity-' + kind);
  const fx = new Processor();
  const params = Object.fromEntries(Processor.parameterDescriptors.map(
    ({ name, defaultValue }) => [name, Float32Array.of(defaultValue)],
  ));
  return (input, channels = input.length) => {
    const output = Array.from({ length: channels }, block);
    fx.process([input], [output], params);
    return output;
  };
}

describe.each(['filter', 'drive'])('%s channel changes', kind => {
  it('keeps the continuing channel but discards the history of a dropped channel', () => {
    const render = renderer(kind);
    const impulse = block();
    impulse[127] = 0.5;
    render([impulse, impulse]);
    const [mono] = render([block()]);
    expect(mono.some(sample => sample !== 0)).toBe(true);
    const [, right] = render([block(), block()]);
    expect(right).toEqual(block());
  });

  it('can feed both outputs from a single input channel', () => {
    const render = renderer(kind);
    const impulse = block();
    impulse[0] = 0.5;
    const [left, right] = render([impulse], 2);
    expect(left.some(sample => sample !== 0)).toBe(true);
    expect(right).toEqual(left);
  });
});
