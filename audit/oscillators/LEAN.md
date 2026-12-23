# Hot Mix · The upper register

**I’d keep the faster renderer and audition the new high notes separately.** On a 7,043 Hz pulse the new renderer buys back more time than the cleaner sound costs. The combined build uses 3.64% of a block at p99, down from 5.20% in Nick’s original. The same renderer with the original treatment of waveform jumps takes 2.39%. That last comparison isolates the price of the correction.

## Render time

Each cell gives the share of one 128-frame deadline used by the synth at the 99th percentile. Lower is better. At 48 kHz the whole block lasts 2.67 ms. At 96 kHz it lasts 1.33 ms. A row marked 14 × 8 runs 14 notes with eight copies per note. Moving pulses glide in pitch and change width. The 96 kHz test doubles the sweep frequencies to preserve the same fraction of the sample rate.

| Workload | Stock | Efficiency | First highs | New renderer, old edges | New highs |
|---|---:|---:|---:|---:|---:|
| Saw 7,043 Hz · 14 × 8 | 4.66% | 3.07% | 4.50% | 2.08% | **3.33%** |
| Square 7,043 Hz · 14 × 8 | 4.96% | 3.65% | 5.38% | 2.57% | **3.79%** |
| Pulse 7,043 Hz · 14 × 8 | 5.20% | 3.77% | 5.37% | 2.39% | **3.64%** |
| Pulse 3,521 Hz · 14 × 8 | 4.83% | 3.36% | 4.72% | 2.08% | **3.12%** |
| Pulse 3,521 Hz · 14 × 1 | 1.05% | 0.95% | 1.09% | 0.64% | **0.71%** |
| Moving pulse · 14 × 8 | 5.33% | 4.07% | 5.97% | 2.85% | **3.83%** |
| Moving pulse · 64 × 8 | 22.26% | 16.28% | 24.27% | 11.72% | **16.33%** |
| Moving pulse · 64 × 8 · 96 kHz | 43.57% | 31.43% | 47.65% | 23.64% | **32.58%** |
| Linden · 14 notes | 11.63% | 4.92% | 5.14% | 3.79% | **4.06%** |
| Linden sustain · 64 notes · 96 kHz | 98.78% | 40.08% | 41.58% | 31.78% | **32.31%** |
| Linden attack · 64 notes · 96 kHz | 95.87% | 67.71% | 70.99% | 50.91% | **52.70%** |

All unmarked rows use 48 kHz. Each column ran in each timing position once. Values are medians of five trial p99s with 600 timed blocks per trial and 192 warmups for sustained notes. Attack measures the first 24 blocks of each of 25 fresh strikes per trial. The timer includes Wasm rendering, stereo copies and collecting ended IDs. It excludes instrument construction, host scheduling, effects and device output. These are desktop Node 22.23.2 and Rust 1.93.1 measurements on Apple M4 Max. Percentages measure the audio deadline, not overall system CPU.

## Memory and code

| Per synth unless marked | Stock | Efficiency | First highs | New renderer, old edges | New highs |
|---|---:|---:|---:|---:|---:|
| Native heap bytes | 1,040,304 | 1,060,784 | 1,183,664 | 886,704 | **886,704** |
| Construction allocations | 727 | 727 | 727 | 87 | **87** |
| Allocations during 64-note probe | 0 | 0 | 0 | 0 | **0** |
| Fresh Wasm growth, KiB | 1,024 | 1,024 | 1,152 | 896 | **896** |
| Raw Wasm module bytes | 90,092 | 92,105 | 94,240 | 92,764 | **98,015** |

The updated synth saves 290 KiB of native heap against the first highs and 150 KiB against stock. Fresh Wasm growth falls by four and two 64 KiB pages respectively. Native heap and Wasm growth describe separate builds. Do not add them. The former counts requested bytes after construction. The latter measures linear memory added by a single synth in a fresh module. Neither measures device RAM. The raw module is 3,775 bytes larger than the first highs. The high correction now costs 5,251 raw code bytes over the same renderer with old edges and adds no measured persistent synth memory.

## Sound

These are individual unwanted tones relative to the fundamental, at 48 kHz. More negative means quieter. The last column accounts for the energy outside **all** wanted harmonic bins, including DC. An individual whistle can drop much more than the total.

| Source | Unwanted tone | Stock | First highs | New highs | Total residual reduction |
|---|---:|---:|---:|---:|---:|
| Saw 3,521 Hz | 9,269 Hz | −46.6 dBc | −62.5 dBc | **−62.5 dBc** | 3.64 dB |
| Square 3,521 Hz | 9,269 Hz | −46.6 dBc | −62.5 dBc | **−62.5 dBc** | 3.23 dB |
| Pulse 3,521 Hz | 9,269 Hz | −43.0 dBc | −59.0 dBc | **−59.0 dBc** | 3.14 dB |
| Pulse 7,043 Hz | 5,742 Hz | −47.1 dBc | −70.9 dBc | **−70.9 dBc** | 5.61 dB |

Across 63 steady tones, the 24 below the crossover matched stock exactly and all 39 changed tones reduced residual energy. The largest measured fundamental change was below 0.00012 dB. The correction can soften higher harmonics near Nyquist. Whether that suits an existing patch is a listening decision.

The first high-register build and the optimized version agreed on **5,514,408 channel values** across 39 comparisons at 44.1, 48 and 96 kHz, with matching note completion. The 21 general cases cover five waves, Linden, a recording, edits, glides and retriggers. The 18 additional cases exercise both crossover points, overlapping edges, Nyquist, bend, unison and width edits. The 63-tone and 36-sweep results and all four regenerated listening files matched the first high-register study byte for byte. A faster approximation that changed five values was discarded.

## Under sustained stress

**The median CPU time improved in every paired run, but late blocks remain a concern.** At 96 kHz, the engine has 1.33 ms before the next block. With 64 simultaneous Linden attacks, one run of ten trials saw 82 late blocks in the new version versus eight in the first high-register version. Of the 82, 76 occurred in one trial. The five-build table above saw one late attack block in 3,000 on the new version, zero on the first highs and 11 on stock. All its moving pulse blocks met their deadline.

To check that discrepancy, I alternated versions on each corresponding block. Each row below measures 12,000 blocks per version after warm-up. The two orders reverse which engine goes first on the first measured block. Fresh runs construct the instrument before each strike. Reuse runs keep it alive, stop the previous notes and check all 64 releases between strikes.

| Attack test | Median thread CPU, first → new | p99 elapsed, first → new | Late blocks, first → new |
|---|---:|---:|---:|
| Fresh · A | 0.845 → 0.649 ms | 0.953 → 0.836 ms | 19 → 38 |
| Fresh · B | 0.860 → 0.664 ms | 1.019 → 0.791 ms | 47 → 25 |
| Reuse · A | 0.852 → 0.656 ms | 1.023 → 0.792 ms | 27 → 13 |
| Reuse · B | 0.856 → 0.662 ms | 2.572 → 2.176 ms | 497 → 352 |

The runs vary too much to attribute every late block to the renderer. In the slower reuse run thread CPU itself crossed the deadline for both builds, so scheduling delays alone cannot explain it. Treat 64 simultaneous attacks at 96 kHz as unresolved. Before releasing, measure a sustained session in the actual worklet on a physical phone with effects and normal UI activity.

**Browser checks.** Muted Chrome 159 and touch WebKit 27.2 on the Mac each ran 14 notes of Linden and a moving pulse at 48 kHz. Each run had 1,462 measured sustain blocks with no silent blocks or nonfinite values on the monitored channel. All 14 notes ended, and the final block was silent. The silent meter cannot see hardware dropouts.

## With the earlier 24 changes

A separate three-way test used three rotations and 600 timed blocks per trial. The middle column includes 17 playback and performance fixes plus seven output and recording picks at local 4a8b21c. The last column adds the full oscillator series on top. Only the synth is timed, so these numbers exclude master processing and recording.

| Workload | Stock | Earlier 24 | Earlier 24 + new highs |
|---|---:|---:|---:|
| Pulse 7,043 Hz · 14 × 8 | 4.60% | 4.87% | **3.45%** |
| Moving pulse · 64 × 8 · 48 kHz | 22.66% | 21.54% | **16.00%** |
| Moving pulse · 64 × 8 · 96 kHz | 43.46% | 42.55% | **31.56%** |
| Linden · 14 notes · 48 kHz | 12.06% | 11.68% | **3.67%** |
| Linden sustain · 64 notes · 96 kHz | 99.43% | 99.66% | **32.78%** |
| Linden attack · 64 notes · 96 kHz | 97.75% | 97.34% | **54.67%** |
| Native heap bytes | 1,040,304 | 1,052,288 | **898,688** |
| Fresh Wasm growth, KiB | 1,024 | 1,088 | **960** |

With the 24 changes installed, the first and new highs again matched all 5,514,408 channel values and note completions. The full build passed 1,055 JavaScript and 37 Rust tests on stock, or 1,115 JavaScript and 49 Rust tests with the earlier 24. Both production builds passed with Vite’s large chunk advisory.

## Which code to take

The original baseline is Nick Pyati’s Hot Mix at `1788b75`. Efficiency ends at `782a667` and includes silent layers, cached tuning, folded sine and bounded smoothing. First highs adds the four-sample edge at `371947a` with listening tests through `9260202`. The new renderer with old edges is a control build of that efficiency series plus the renderer, without the edge correction. It still uses Rust. New highs includes the same renderer and the correction.

| Local commit | Change | What to check |
|---|---|---|
| `ffd47bb` | [Share unison settings and storage](cursors.md) | Switch a voice between a loop and a high pulse, then change unison count. |
| `d1ed853` | [Prepare pitch on a control or event boundary](steps.md) | Jump pitch partway through a control step. This is an intermediate implementation. |
| `e9f6448` | [Render each copy up to that boundary](spans.md) | One sample versus 128, with filters, moving duty and a loop. Only the cursor persists per copy. |

Use the three commits in order on the first highs branch. They include generated kernels for their own parent. On another branch, follow the [source-only porting notes](../PORTING.md) and regenerate Wasm there. Keep the high correction a separate choice if exact recall of existing patches matters. This work changes no editor controls, .mix format, public API, external dependencies or playback limits.

[Reproduction instructions](README.md) · [How the high correction works](upper.md)
