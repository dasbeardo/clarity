import { describe, it, expect, vi } from 'vitest';
import { SignalAnalysis } from '../src/ui/signal-analysis.js';

// A controllable pair of sample buffers and a peak at the nearest FFT bin.
function fixture(sampleRate = 48000) {
  const signal = { left: () => 0, right: () => 0, frequency: 0 };
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const master = node(), splitter = node(), gain = node();
  splitter.connect.mockImplementation((target, index) => {
    target.channel = index === 0 ? 'left' : 'right';
  });
  const context = {
    sampleRate,
    createGain: () => gain,
    createChannelSplitter: () => splitter,
    createAnalyser: () => ({
      ...node(),
      get frequencyBinCount() { return this.fftSize / 2; },
      getFloatTimeDomainData(out) {
        const getSample = signal[this.channel];
        for (let i = 0; i < out.length; i++) out[i] = getSample(i / sampleRate);
      },
      getFloatFrequencyData(out) {
        out.fill(-Infinity);
        if (signal.frequency) out[Math.round(signal.frequency * this.fftSize / sampleRate)] = -36;
      },
    }),
  };
  const scope = new SignalAnalysis(context, master);
  return { scope, signal, master, gain, splitter };
}

describe('live signal analysis', () => {
  it('taps the master once and disconnects only the tap', () => {
    const { scope, master, gain, splitter } = fixture();
    const frame = scope.update(1 / 30);
    expect(scope.update(1 / 30)).toBe(frame);
    expect(master.connect).toHaveBeenCalledExactlyOnceWith(gain);
    expect(gain.channelCountMode).toBe('explicit');
    expect(gain.channelCount).toBe(2);
    expect(splitter.connect).toHaveBeenCalledTimes(2);
    scope.disconnect();
    scope.disconnect();
    expect(master.disconnect).toHaveBeenCalledExactlyOnceWith(gain);
    expect(splitter.disconnect).toHaveBeenCalledOnce();
  });

  it.each([44100, 48000, 96000])('stabilizes a held note despite changing phase at %i Hz', rate => {
    const { scope, signal } = fixture(rate);
    const phase = radians => t => 0.1 * Math.sin(2 * Math.PI * 440 * t + radians);
    signal.left = signal.right = phase(0);
    const reference = scope.update(1 / 30).wave.slice();
    expect(reference).toHaveLength(224);
    expect(Math.max(...reference)).toBeGreaterThan(0.3);
    for (let i = 1; i < 10; i++) {
      signal.left = signal.right = phase(i * 1.81);
      const { wave } = scope.update(1 / 30);
      const error = Math.max(...wave.map((v, j) => Math.abs(v - reference[j])));
      expect(error).toBeLessThan(0.01);
    }
  });

  it.each([65, 440, 8500])('places a %i Hz peak at its log position in each bank', frequency => {
    const { scope, signal } = fixture();
    signal.frequency = frequency;
    const { fine, coarse } = scope.update(1 / 30);
    expect(fine).toHaveLength(64);
    expect(coarse).toHaveLength(24);
    for (const bins of [fine, coarse]) {
      const peak = Math.max(...bins);
      const target = Math.log(frequency / 45) / Math.log(12000 / 45) * (bins.length - 1);
      expect(peak).toBeGreaterThan(0.3);
      expect(Math.abs(bins.indexOf(peak) - target)).toBeLessThan(1);
    }
  });

  it('measures each channel separately, limits peaks, and resets to silence', () => {
    const { scope, signal } = fixture();
    signal.left = () => 2;
    signal.frequency = 220;
    const frame = scope.update(1);
    expect(frame.leftPeak).toBe(1);
    expect(frame.leftRms).toBeCloseTo(1);
    expect(frame.rightPeak).toBe(0);
    expect(frame.rightRms).toBe(0);
    expect(Math.max(...frame.wave)).toBeLessThanOrEqual(1);
    scope.reset();
    signal.left = () => 0;
    signal.frequency = 0;
    scope.update(1 / 30);
    expect(frame.leftPeak).toBe(0);
    expect(frame.leftRms).toBe(0);
    for (const values of [frame.wave, frame.fine, frame.coarse]) {
      expect(values.every(v => v === 0)).toBe(true);
    }
  });

  it('uses elapsed time for decay, with slower release in Pocket', () => {
    function decay(fps) {
      const { scope, signal } = fixture();
      signal.right = () => 0.1;
      signal.frequency = 440;
      const frame = scope.update(1);
      signal.right = () => 0;
      signal.frequency = 0;
      for (let i = 0; i < fps / 5; i++) scope.update(1 / fps);
      return [Math.max(...frame.fine), Math.max(...frame.coarse), frame.rightPeak, frame.rightRms];
    }
    const slow = decay(15), fast = decay(60);
    expect(slow[1]).toBeGreaterThan(slow[0]);
    slow.forEach((v, i) => expect(v).toBeCloseTo(fast[i], 5));
  });

  it('handles an exact crossing at the last search sample, then falls silent', () => {
    const { scope, signal } = fixture();
    // The final candidate crosses exactly at the midpoint of the newest window.
    signal.left = signal.right = t => t * 48000 < 4096 - 112 * 4 ? -0.1 : 0;
    signal.frequency = 100;
    const frame = scope.update(1 / 30);
    expect(frame.wave.every(Number.isFinite)).toBe(true);
    expect(frame.wave[111]).toBeLessThan(0);
    expect(frame.wave[112]).toBe(0);
    signal.left = signal.right = () => 0;
    signal.frequency = 0;
    scope.update(3);
    expect(frame.leftPeak + frame.rightRms).toBe(0);
    expect(frame.wave.every(v => v === 0)).toBe(true);
    expect(frame.coarse.every(v => v === 0)).toBe(true);
  });
});
