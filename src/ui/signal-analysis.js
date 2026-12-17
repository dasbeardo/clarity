// Shared by all four displays. Only the audio tap touches Web Audio, and
// none of its outputs go to the speakers or back into the instrument.
const WAVE_SAMPLES = 224;
const SCOPE_RATE = 12000; // 18.67 ms visible, with another 30 ms for trigger search
const SEARCH = 360;
const MIN_HZ = 45;
const MAX_HZ = 12000;
const clamp = x => Math.max(0, Math.min(1, x));
const response = (dt, seconds) => -Math.expm1(-dt / seconds);

function follow(value, target, attack, release) {
  const next = value + (target - value) * (target > value ? attack : release);
  return next < 0.0005 ? 0 : next;
}

function analyser(context, fftSize) {
  const node = context.createAnalyser();
  node.fftSize = fftSize;
  node.smoothingTimeConstant = 0; // Our smoothing uses elapsed seconds.
  return node;
}

function spectrum(context, size) {
  const node = analyser(context, size);
  return { node, bins: new Float32Array(node.frequencyBinCount), hz: context.sampleRate / size };
}

// The bass needs finer frequency resolution. For highs, a shorter FFT
// tracks attacks more closely. Precompute the raised-cosine weights once.
function bands(count, bass, treble) {
  const step = Math.log(MAX_HZ / MIN_HZ) / (count - 1);
  return Array.from({ length: count }, (_, index) => {
    const center = MIN_HZ * Math.exp(step * index);
    const { bins, hz } = center < 340 ? bass : treble;
    const first = Math.max(1, Math.ceil(center * Math.exp(-step) / hz));
    const last = Math.min(bins.length - 1, Math.floor(center * Math.exp(step) / hz));
    const weights = new Float32Array(Math.max(0, last - first + 1));
    for (let j = 0; j < weights.length; j++) {
      const distance = Math.log((first + j) * hz / center) / step;
      // One-sided power, corrected for the analyser's Blackman window.
      weights[j] = (1 + Math.cos(Math.PI * distance)) / 0.3046;
    }
    return { bins, first, weights, shelf: 2 * Math.max(0, Math.log2(center / 1000)) };
  });
}

function readBands(bank, out, attack, release) {
  for (let i = 0; i < out.length; i++) {
    const { bins, first, weights, shelf } = bank[i];
    let power = 0;
    for (let j = 0; j < weights.length; j++) {
      power += weights[j] * 10 ** (bins[first + j] / 10);
    }
    const level = clamp((10 * Math.log10(power + 1e-14) + shelf + 78) / 64);
    out[i] = follow(out[i], level, attack, release);
  }
}

// Choose a rising crossing whose surrounding waveform most closely matches
// the previous trace, independent of volume. Interpolate the crossing to
// keep high notes steady between samples. Silence clears the reference.
function trigger(input, previous) {
  const mid = WAVE_SAMPLES / 2;
  let norm = 0;
  for (let j = 0; j < previous.length; j++) norm += previous[j] ** 2;
  let start = SEARCH / 2, best = -Infinity;
  for (let i = 0; i < SEARCH; i++) {
    const a = input[i + mid], b = input[i + mid + 1];
    if (a >= 0 || b < 0) continue;
    const fraction = -a / (b - a);
    let dot = 0, energy = 0;
    for (let j = 0; j < WAVE_SAMPLES; j++) {
      const sample = input[i + j] + fraction * (input[i + j + 1] - input[i + j]);
      dot += sample * previous[j];
      energy += sample * sample;
    }
    const match = dot / Math.sqrt(norm * energy + 1e-12);
    const score = match - 0.04 * (2 * i / SEARCH - 1) ** 2;
    if (score > best) {
      best = score;
      start = i + fraction;
    }
  }
  return start;
}

class ChannelMeter {
  constructor(context, size) {
    this.node = analyser(context, size);
    this.data = new Float32Array(size);
    this.window = Math.round(context.sampleRate / 30);
    this.peak = this.rms = 0;
  }

  read(dt) {
    this.node.getFloatTimeDomainData(this.data);
    let peak = 0, sum = 0;
    for (let i = this.data.length - this.window; i < this.data.length; i++) {
      const v = this.data[i];
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
    this.peak = follow(this.peak, clamp(peak / 0.58), response(dt, 0.01), response(dt, 0.168));
    this.rms = follow(this.rms, clamp(Math.sqrt(sum / this.window) / 0.2), response(dt, 0.035), response(dt, 0.192));
  }
}

export class SignalAnalysis {
  constructor(audioContext, masterGain) {
    this.master = masterGain;
    // Keep time windows similar across sample rates (including 96 kHz).
    const scale = Math.min(4, 2 ** Math.ceil(Math.log2(audioContext.sampleRate / 48000)));
    this.bass = spectrum(audioContext, 8192 * scale);
    this.treble = spectrum(audioContext, 2048 * scale);
    this.fine = bands(64, this.bass, this.treble);
    this.coarse = bands(24, this.bass, this.treble);
    this.left = new ChannelMeter(audioContext, 4096 * scale);
    this.right = new ChannelMeter(audioContext, 4096 * scale);
    this.stride = audioContext.sampleRate / SCOPE_RATE;
    this.input = new Float32Array(WAVE_SAMPLES + SEARCH);
    this.frame = {
      wave: new Float32Array(WAVE_SAMPLES),
      fine: new Float32Array(this.fine.length),
      coarse: new Float32Array(this.coarse.length),
    };
    this.reset();

    // Speakers upmix mono to both channels before the discrete splitter.
    this.tap = audioContext.createGain();
    this.tap.channelCountMode = 'explicit';
    this.tap.channelCount = 2;
    this.splitter = audioContext.createChannelSplitter(2);
    this.tap.connect(this.splitter);
    this.splitter.connect(this.left.node, 0);
    this.splitter.connect(this.right.node, 1);
    this.tap.connect(this.bass.node);
    this.tap.connect(this.treble.node);
    masterGain.connect(this.tap);
  }

  readWave(dt) {
    const { input, stride, frame: { wave } } = this;
    const l = this.left.data, r = this.right.data;
    // Average the mid signal into 12 kHz cells to suppress high-frequency
    // aliasing. Anchor at the most recent end of each time-domain buffer.
    for (let i = 0; i < input.length; i++) {
      const start = l.length - (input.length - i) * stride;
      const end = l.length - (input.length - i - 1) * stride;
      let sum = 0;
      for (let j = Math.floor(start); j < end; j++) {
        const overlap = Math.min(j + 1, end) - Math.max(j, start);
        sum += (l[j] + r[j]) * overlap;
      }
      input[i] = sum / (2 * stride);
    }
    const start = trigger(input, wave);
    const offset = Math.min(SEARCH - 1, Math.floor(start)), f = start - offset;
    let peak = 0;
    for (let i = 0; i < wave.length; i++) {
      const v = input[offset + i] + f * (input[offset + i + 1] - input[offset + i]);
      wave[i] = v;
      peak = Math.max(peak, Math.abs(v));
    }
    this.envelope = follow(this.envelope, peak, response(dt, 0.12), response(dt, 0.48));
    const gain = 0.94 / Math.max(0.245, peak, this.envelope * 1.5);
    for (let i = 0; i < wave.length; i++) wave[i] *= gain;
  }

  // dt is in seconds. Reuse one frame, so history consumers copy what they keep.
  update(dt) {
    this.left.read(dt);
    this.right.read(dt);
    const { frame, bass, treble } = this;
    frame.leftPeak = this.left.peak;
    frame.leftRms = this.left.rms;
    frame.rightPeak = this.right.peak;
    frame.rightRms = this.right.rms;
    this.readWave(dt);
    bass.node.getFloatFrequencyData(bass.bins);
    treble.node.getFloatFrequencyData(treble.bins);
    readBands(this.fine, frame.fine, response(dt, 0.018), response(dt, 0.158));
    readBands(this.coarse, frame.coarse, response(dt, 0.026), response(dt, 0.268));
    return frame;
  }

  reset() {
    this.envelope = 0;
    const { frame, left, right } = this;
    frame.wave.fill(0);
    frame.fine.fill(0);
    frame.coarse.fill(0);
    frame.leftPeak = frame.rightPeak = left.peak = right.peak = 0;
    frame.leftRms = frame.rightRms = left.rms = right.rms = 0;
  }

  disconnect() {
    if (!this.master) return;
    this.master.disconnect(this.tap);
    this.tap.disconnect();
    this.splitter.disconnect();
    this.master = null;
  }
}
