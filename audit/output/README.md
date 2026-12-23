# Hot Mix · Output and recording

**Start with the master order change and the two recording fixes.** They correct audible or lost audio while preserving the browser compressor. Listen to the optional lookahead limiter separately. A quieter passage can stay lower for a moment after a loud chord.

Local review for Nick Pyati’s [Hot Mix at 1788b75](https://github.com/npyati/clarity/tree/1788b75201def7782bd0ec53dc6fee18e82955ba). Tested through `4a8b21c` on `cbx/hot-mix-levels`. The first 17 picks end at `1f2e506`. Each change includes its own tests and notes. The files in this study do not run in the app.

| Local commit | Change | Requirements and tradeoffs |
|---|---|---|
| `92ecd3b` | [Put tremolo before the limiter](order.md) | JS. Changes peaks when master volume has modulation and limiting is enabled. |
| `84ee44c` | [Keep the feedback cap on live edits](feedback.md) | JS. Preserve the 100% option with the limiter on. |
| `6c17a70` | [Update delays while they ring](tails.md) | JS. Take `84ee44c` first. Covers modulation and released notes. |
| `ccd6fbc` | [Stereo lookahead limiter](limiter.md) | Optional Rust and JS. Take `92ecd3b` first. Rebuild Wasm. |
| `39637c3` | [Retain the compressed backup](recorder-fallback.md) | JS. A fallback can be lossy. The saved extension and status reflect the actual format. |
| `466eb3d` | [Wait for the final PCM samples](recorder-drain.md) | JS. Take `39637c3` first. A one-second timeout recovers the backup when available. |
| `4a8b21c` | [Pulse in offline tools](pulse-wrapper.md) | JS. The synth already supported pulse. This fixes two helper classes. |

## Selection rules for a maintainer or coding agent

Use the offline **Hot-Mix-Repairs.html** for a selection, or consult [the 17 refreshed repairs](../repairs/README.md). Changes to timing, samples, choice variables and effects in this upstream revision require the refreshed patches. Earlier bundles target `718d366`. Preserve historical measurements in their original notes.

1. Start from a clean test branch on the listed base. On a newer revision check which problems are already fixed. Apply only changes you want. The selector includes dependencies and composes adjacent Rust changes in the tested order.
2. Read the selected patch. Use `git apply --stat path/to/file.patch`, then `git apply --check path/to/file.patch`. If clean, use `git apply path/to/file.patch`. Stop and inspect any failure before porting a change.
3. Install the locked packages. For a rebuild selection use Rust with `wasm32-unknown-unknown`, run `npm run build:dsp`, then `cargo test --manifest-path dsp/Cargo.toml`. Keep the regenerated `src/engine/dsp/kernel.wasm.js` with the corresponding source change. Avoid copying this file from a later commit since it contains every earlier Rust pick.
4. Run `npm test` and `npm run build`. Verify against the listening examples. For a separate downstream commit per selection, apply in the order in the manifest. For adjacent changes use the correct context for the already selected picks. The guide handles this when generating a combined patch.

## Results and decisions

Chrome 159 and touch WebKit 27.2 on an Apple M4 Max. Offline stereo output at 44.1, 48 and 96 kHz. The same buffer enters the real master bus at unity volume in each run. One sample above unity means a channel value outside ±1 before encoding. No speaker, microphone, physical phone or MIDI hardware was involved.

| 48 kHz peak, linear | Stock | Routing alone | With lookahead |
|---|---:|---:|---:|
| 0.84 sine with full tremolo | 1.602 | 0.882 | 0.891 |
| 1 ms transient | 1.454 | 1.454 | 0.891 |
| 100% feedback | 0.917 | 0.917 | 0.891 |
| Four-chord phrase | 0.970 | 0.970 | 0.891 |
| Transient with limiter off | 5.000 | 5.000 | 5.000 |

The routing fix removed all 3,148 samples over unity in the tremolo test. The compressor still let 29 through on the transient. With lookahead, all 52 enabled worklet cases in the two browsers stayed at or below −1 dBFS within float rounding. The quiet tests matched every input sample after removing the delay. At 48 kHz the delay changed from 288 to 240 frames. No unprotected signal is silently normalized. The normal WAV encoder still clamps out-of-range input.

In a separate end-to-end test with two stacked chords, the synth and graph worklets both peaked at 0.891 with zero overs. Classic peaked near 1.072 and had 150 over-range left samples. The fallback during worklet startup is also classic. The sample ceiling does not cover reconstruction between samples, losses from encoding, or a transition from an unprotected chain.

The 200 ms recorder stall lost a 60 ms test marker before repair. Both corrected browsers kept all 2,844 marker samples above the test threshold. Capture starts when the PCM tap is connected. There is no recovery of earlier PCM. The legacy ScriptProcessor fallback cannot acknowledge the last block.

### Work per block

Node 22.23.2 and Rust 1.93.1. Three 6,000-block trials per limiter setting, warmed up for 512 stereo blocks. Median p99 for the loud case at 48 kHz was 0.00221 ms, about 0.083% of a 128-frame deadline. The limiter module added 3,366 bytes to the same-toolchain Wasm build of the refreshed picks, from 91,658 to 95,024. When limiting is off no limiter instance processes the audio.

The first broad run showed 8 over-budget calls at 48 kHz. To check the synth separately, alternate stock and repaired versions using the same compiler, input patch, 192 warm-up blocks and 1,200 timed blocks per trial. Each workload below has four trials per version and 4,800 timed calls. The synth benchmark excludes the limiter, master bus, hosting, device and browser scheduling.

| Linden voices | Rate | Stock median p99 / block | Repaired | Calls over budget, stock → repaired |
|---|---|---:|---:|---:|
| 14 | 48 kHz | 12.22% | 12.84% | 0 → 0 |
| 64 | 48 kHz | 55.25% | 55.78% | 0 → 0 |
| 64 | 96 kHz | 105.24% | 104.09% | 324 → 337 |

Treat the 96 kHz result as an unresolved shared limit. The small differences at 48 kHz need repetition under controlled load before drawing a performance conclusion. These measurements do not establish physical dropouts.

## Reproduce

From the checkout root, use a clean tree for each candidate and copy this study directory into each. `measure.sh` records the current short commit in the output path. Set PWCLI to a Playwright CLI wrapper if needed. The optional second argument is an absolute browser config path. Vite binds to loopback on port 4878. Audio is offline. Run the browsers one at a time.

```sh
sh audit/output/measure.sh chrome
sh audit/output/measure.sh webkit
node audit/output/compare.mjs PATH_TO_STOCK_RUN PATH_TO_FIXED_RUN PATH_TO_EVIDENCE
node audit/output/overlap.mjs
node audit/output/cost.mjs
```

Each run directory contains chrome and webkit folders. The comparison exports a stereo WAV and JSON. The original compressor plays at 0 seconds and the candidate at 3.5 seconds. The phrase is a deterministic diagnostic signal. Each take has one stereo gain, aligned to the onset and matched to −23 dBFS RMS. The raw measurements precede this trim.

For the paired synth benchmark, use a fresh ignored reference directory and the same installed compiler for both builds.

```sh
mkdir -p audit/output/runs/stock
git archive 1788b75 dsp scripts src/engine/dsp package.json | tar -xf - -C audit/output/runs/stock
(cd audit/output/runs/stock && npm run build:dsp)
npm run build:dsp
node audit/output/compare-cost.mjs
```

The separate upper-register study at local commit `0eb23d1` is excluded from the production selection. Its 23% pulse experiment reduced the measured 9,269 Hz reflection from −43 dB to below −110 dB at a 3,521 Hz fundamental, but median p99 rose from 4.94% to 36.88% of a block for 14 eight-copy voices. Listen to the matched takes before investigating a cheaper implementation.
