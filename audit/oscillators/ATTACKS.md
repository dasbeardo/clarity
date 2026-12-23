# Hot Mix · Attack timing

**The updated engine can play the same Linden strike in about 37% less median thread CPU time.** One of 48,000 timed blocks still missed its deadline. Both builds were late in that same pair. All four paired runs on this Mac were steadier than the previous session, including the unchanged control. This leaves a device question open.

## What changed

The reference here is the smaller high-register build through local 35382ce. These changes touch the Rust synth and its JavaScript wrapper. They keep the wave equations, phase precision, sample rate, voice count, controller resolution and document format.

| Local pick | Purpose | How to combine |
|---|---|---|
| 14cfa9b · [Full views](views.md) | Reuse the exact-size typed arrays for full blocks and fitting overrides | Independent of Rust. No Wasm rebuild for this pick alone. |
| 7734a74 · [Single waves](mono.md) | Skip intermediate stereo treatment for one unfiltered oscillator | Needs the control span renderer at e9f6448. |
| 7b22988 · [Route index](routes.md) | Use each modulation link only at its destination | Independent of the single-wave path on the span renderer. Keep the earlier retired-source guards when combining. |
| d1092d2 · [Envelope runs](envelopes.md) | Avoid stage checks inside a stable run and discarded intermediate levels | Take the single-wave change first. |

## Time and space

Each timing column gives median trial p99 as a percentage of one 128-frame deadline. Four trials per engine, 600 timed blocks per trial, rotating order. The single-wave and later columns include the wrapper change. At 96 kHz the whole deadline is 1.333 ms. The CPU trials below are separate. Rebuild each kernel with the same Rust toolchain. Never combine generated files from different picks.

| Workload | Previous | Single waves | + Route index | + Envelopes |
|---|---:|---:|---:|---:|
| Linden, 14 notes, 48 kHz | 3.59% | 3.23% | 2.66% | **2.24%** |
| Linden, 64 notes, 96 kHz sustain | 30.85% | 27.35% | 22.58% | **19.16%** |
| Linden, 64 notes, 96 kHz attack | 53.27% | 41.90% | 35.10% | **34.52%** |
| Moving pulse, 64 × 8, 96 kHz | 31.40% | 31.38% | 32.33% | **31.24%** |
| Pulse 7,043 Hz, 14 × 8, 48 kHz | 3.50% | 3.48% | 3.58% | **3.51%** |
| Wasm module, raw bytes | 98,015 | 101,907 | 102,069 | **103,318** |

Dense unison pulse did not benefit materially. Both endpoint builds retained 886,704 native requested heap bytes and grew fresh Wasm memory by 896 KiB. Both made 87 construction allocations and zero native allocations in the note probe. The new scratch is stack-local. The 5,303-byte increase in the raw module is mostly the second specialized wave-writing loop. Persistent heap and module bytes are different costs.

## Inspecting the late blocks

Paired runs alternate which build goes first on corresponding blocks of 500 64-note attacks, 24 blocks per attack, after 25 warmups. Each row shows the previous build followed by the new one. Fresh instruments are constructed outside the timer. Reused instruments stop the notes and verify every completion between strikes. A and B reverse the initial order.

| Run | Median thread CPU in ms | p99 elapsed in ms | Late blocks out of 12,000 |
|---|---:|---:|---:|
| Reuse A | 0.608 → 0.386 | 0.716 → 0.457 | 1 → 1 |
| Reuse B | 0.611 → 0.387 | 0.723 → 0.460 | 3 → 0 |
| Fresh A | 0.611 → 0.386 | 0.696 → 0.451 | 0 → 0 |
| Fresh B | 0.609 → 0.386 | 0.709 → 0.457 | 1 → 0 |

In Reuse A, strike 240, block 5, the previous and new versions took 2.042 and 1.864 ms of elapsed time. Their thread CPU times were 0.937 and 0.731 ms. This is consistent with time off CPU. It cannot establish the cause of earlier clusters. The independent six-trial attack run saw one late call in 7,200 on each build and median trial p99 of 52.63% → 33.33%. The earlier [stress measurements](LEAN.md) had runs in which thread CPU itself exceeded the deadline.

Each Rust step passed the two [numerical comparisons](README.md) against 35382ce. All 5,514,408 channel values and completion blocks matched per step. The six [musical phrases](../music/README.md) compare another 5,424,000 channel values with the previous build.

## Reproduce

Use the [existing benchmark setup](README.md). Place clean exports of 35382ce, 7734a74 and 7b22988 in the ignored runs directory as lean, single and indexed. Build each Wasm module from its own source. Run the following on d1092d2 or its descendant. This run used Apple M4 Max, Node 22.23.2 and Rust 1.93.1.

```sh
npm run build:dsp
dir=audit/oscillators
node "$dir/check.mjs" lean current exact
node "$dir/high-check.mjs" lean current
node "$dir/memory.mjs" lean current
node "$dir/bench.mjs" lean current timeline 4 single indexed
node "$dir/bench.mjs" lean current attack 6
for mode in reuse fresh; do
  node "$dir/attack-pairs.mjs" lean current "$mode"
  node "$dir/attack-pairs.mjs" current lean "$mode"
done
```

For the muted worklet checks, serve locally with Vite. Run `/audit/oscillators/browser/probe.html?attack`, then `?pulse`, then the same page without a query. At 96 kHz the attack case plays six 400 ms chords at half-second intervals and caps releases at 20 ms. A 128-frame meter sees at least 299 fully held blocks per chord, excluding the leading zero. Both Chrome and touch WebKit on the Mac returned all 384 IDs and 1,794 complete held blocks per run. Each 48 kHz check returned 14 IDs and 1,462 held blocks per browser. No monitored block went silent unexpectedly or contained a nonfinite sample. The meter discards both outputs. It cannot detect device underruns. The remaining check is sustained playback with effects and normal UI activity on real hardware.

## From the original engine to today

A separate six-trial run rotated all three builds together twice. This run had more timing variability than the four-build comparison above. Read across each row within this run. The table reports median trial p99 as a share of one deadline, except for the last four rows. Stock is 1788b75, previous is 35382ce and updated is d1092d2.

| Workload | Stock | Previous | Updated |
|---|---:|---:|---:|
| Linden, 14 notes, 48 kHz | 13.21% | 4.31% | 2.64% |
| Linden, 64 notes, 96 kHz sustain | 116.73% | 43.31% | 25.96% |
| Linden, 64 notes, 96 kHz attack | 109.82% | 77.09% | 40.21% |
| Saw 7,043 Hz, 14 × 8, 48 kHz | 7.64% | 5.98% | 4.91% |
| Square 7,043 Hz, 14 × 8, 48 kHz | 10.20% | 7.10% | 7.22% |
| Pulse 7,043 Hz, 14 × 8, 48 kHz | 8.42% | 6.89% | 5.72% |
| Moving pulse, 64 × 8, 48 kHz | 29.88% | 21.29% | 21.43% |
| Moving pulse, 64 × 8, 96 kHz | 52.43% | 38.67% | 37.40% |
| Native bytes retained by one synth | 1,040,304 | 886,704 | 886,704 |
| Construction allocations | 727 | 87 | 87 |
| Fresh Wasm growth in KiB | 1,024 | 896 | 896 |
| Raw Wasm module in bytes | 90,092 | 98,015 | 103,318 |

The 96 kHz Linden attack missed 232, 41 and 0 deadlines respectively in 3,600 blocks per build. The corresponding 48 kHz moving-pulse counts were 49, 0 and 52. Both the stock and updated late blocks clustered in the final two trials. At 96 kHz the moving-pulse counts were 17, 0 and 1. The medians hide these clusters.

Repeating the longer moving suite produced no late 64 × 8 pulses in 7,200 blocks per build at each rate for previous and updated. Some 14 × 8 gliding saw and square trials did run late, with 1 → 20 misses for saw and 7 → 0 for square. The moving suite doubles the sweep duration, so it is a second workload. Investigate these tails under real playback before drawing a reliability conclusion. No single cause has been established.

```sh
dir=audit/oscillators
node "$dir/bench.mjs" stock current timeline 6 lean
node "$dir/memory.mjs" stock lean current
node "$dir/bench.mjs" lean current moving 6
```
