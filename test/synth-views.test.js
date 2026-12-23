import { describe, expect, it, vi } from 'vitest';
import { Synth, encodeOverrides, kernel, SYNTH_MAX_OSCS } from '../src/engine/dsp/kernel.js';

function strike(overrides) {
  const s = new Synth(96000, 37);
  s.setPatch({ oscillators: [{ wave: 'sine', unison: 2, spread: 50, width: 100 }] });
  s.noteOn(1, 880, { overrides });
  return s;
}

function render(s, frames) {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  s.render(left, right);
  return [left, right];
}

describe('synth buffer views', () => {
  it('reuses both full channel views and limits only the final partial copy', () => {
    const s = strike();
    try {
      const slices = s.buffers.slice(0, 2).map(b => vi.spyOn(b.view, 'subarray'));
      const [left, right] = render(s, 257);
      expect(left).not.toEqual(right);
      for (const slice of slices) {
        expect(slice).toHaveBeenCalledTimes(1);
        expect(slice).toHaveBeenCalledWith(0, 1);
      }
    } finally {
      s.free();
    }
  });

  it('keeps stereo output across memory growth and short or multiple blocks', () => {
    const s = strike();
    const reference = strike();
    try {
      const lengths = [127, 128, 129, 256, 257];
      const expected = render(reference, lengths.reduce((n, length) => n + length, 0));
      let start = 0;
      for (const n of lengths) {
        if (n === 128) kernel().memory.grow(1);
        const channels = render(s, n);
        channels.forEach((channel, i) => {
          expect(channel).toEqual(expected[i].subarray(start, start + n));
        });
        start += n;
      }
    } finally {
      s.free();
      reference.free();
    }
  });

  it('copies fitting overrides directly and still caps oversized input', () => {
    const short = encodeOverrides([{ octave: 1 }]);
    const full = encodeOverrides(Array.from({ length: SYNTH_MAX_OSCS }, () => ({ octave: 1 })));
    const large = new Float32Array(full.length + 1);
    large.set(full);
    const renderStrike = data => {
      const slice = vi.spyOn(data, 'subarray');
      const s = strike(data);
      try {
        expect(slice).toHaveBeenCalledTimes(data === large ? 1 : 0);
        return render(s, 128);
      } finally {
        s.free();
      }
    };
    const expected = renderStrike(full);
    expect(renderStrike(short)).toEqual(expected);
    expect(renderStrike(large)).toEqual(expected);
  });
});
