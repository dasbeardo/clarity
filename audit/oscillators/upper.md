# Upper register · Initial listening experiment

The measurements here describe version 9260202. [Updated results and patch choices](LEAN.md) cover the smaller renderer with the same correction.

Keep this pick separate from the efficiency release. The sawtooth, square and pulse sound changes, and the highest unison tests still cost more than stock. The effect is shared by the Rust oscillator, Tone and Synth. It adds no controls, playback latency, lookup tables or new document fields. Classic Web Audio stays unchanged. No Wire or h1 code is involved.

## What to listen for

Compare a high pulse and a glide. The harsh falling whistle under the rising note should be quieter. Pay attention to whether the high answer loses too much edge. The first three pairs change at 3.5 seconds. The half-speed glide changes at 5 seconds. Each take has a single gain adjustment to −27 dBFS RMS. The values below use untrimmed, unquantized samples.

At 48 kHz with a 3,521 Hz fundamental, the eleventh harmonic reflects to 9,269 Hz. On a pulse at 23% duty it moved from −43.0 to −59.0 dB relative to the fundamental. On saw and square it moved from −46.6 to −62.5 dB. The total energy outside harmonic bins on that pulse improved by 3.14 dB. One especially objectionable component can drop much more than the total.

Of 63 stationary tones at 44.1, 48 and 96 kHz, 24 below the crossover matched exactly. All 39 changed tones had lower nonharmonic energy. The largest measured change to a fundamental was under 0.00012 dB. Higher wanted partials can soften, especially near Nyquist. Tests include 36 moving sweeps with release. Steady tones do not establish modulation quality or a listener preference.

## How it works

The original quadratic step corresponds to triangular smoothing. Widen the correction to two samples either side of a jump. Integrating a cubic B-spline and a scaled second derivative gives two short polynomials on each side. Add both neighboring periods where they overlap. This matters above one quarter of a cycle per sample. The existing silence at and above Nyquist is unchanged.

With f in cycles per sample, the original harmonic gain is sinc(f)², where sinc(f) = sin(πf)/(πf). The new gain at full blend is sinc(f)⁴ × (1 + k(πf)²). Choose k to match the original at the current fundamental. Approximate k as a polynomial in z = (πf)². The first two terms are 1/3 + z/15. The remaining coefficients approximate the residual after those terms over 0…0.5 cycles per sample. Check the fit against the fundamental tests before changing it. Crossfade with smoothstep from 1/22 to 1/16 cycles per sample. The original edge runs below this range.

## Cost and decision

The previous ten-harmonic experiment used 36.88% of a block at p99 in the dense 3,521 Hz pulse case. This version with the four efficiency picks used 4.73% versus 4.85% stock in a fresh comparison. At 7,043 Hz the pulse used 5.68% versus 5.28% and the square 5.52% versus 5.20%. Both have 14 voices and eight copies. The efficiency-only version is faster still. A cached edge adds 24 bytes per oscillator, about 120 KiB across the preallocated 80 × 8 × 8 pool before allocator effects. The combined Wasm grows by 2,135 bytes over the efficiency build. Retain the original waveform in production until the extra CPU and memory are justified.

## Verification

Rebuild Wasm, run Rust tests, then use the stock run directory described in the benchmark README. Run the following from the repository root with the study scripts installed.

```sh
node audit/oscillators/check.mjs stock current edges
node audit/oscillators/spectrum.mjs > audit/oscillators/runs/spectrum.json
node audit/oscillators/listen.mjs
node audit/oscillators/bench.mjs stock current upper 4
```

The oscillator patch includes native tests for the fold, the fundamental, pulse symmetry, both crossover points, overlapping periods and negative frequency. The [listening](listen.mjs) and [spectral](spectrum.mjs) scripts are in this directory. The standalone change is technically applicable without the four efficiency patches, but the timings here apply to the combined build.
