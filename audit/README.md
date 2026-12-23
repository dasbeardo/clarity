# Hot Mix engine review

Hot Mix by **Nick Pyati** · Experiments and notes by **Corey Bricker** · 23 December 2026

**[Read and listen on Labs](https://labs.bdsg.nl/clarity/engine/)** · [Play the instruments](https://labs.bdsg.nl/clarity/play/) · [Blind A/B](https://labs.bdsg.nl/clarity/six-voices/) · [Choose a change](PORTING.md) · [Earlier Clarity work](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks)

Nick, I’d start with chord balance in your existing Rust engine and its player. With balance on, a four-note chord uses half gain per note at the keyboard and full gain in the loop. The same chord can jump in level the moment someone records it. The next two changes I’d try are carrying the wheel and pressure into the first note and waiting for the last block of a WAV recording.

## Two revisions, two questions

| Revision | What we checked |
| --- | --- |
| [1788b75](https://github.com/npyati/hotmix/tree/1788b75201def7782bd0ec53dc6fee18e82955ba) | Starting point for the 17 playback repairs, seven output and recording changes, oscillator work and the baseline for speed comparisons. |
| [418f2e2](https://github.com/npyati/hotmix/tree/418f2e25214cabecd154bbe7eabdc0325c98cb0f) | A separate, newer upstream snapshot. It includes FM, routing and a [new fast path](https://github.com/npyati/hotmix/commit/a4a8ac84ad54be99d138696b4e101c10e42a9d4e). All 1,417 original JS and 49 Rust tests passed. We added [21 targeted checks](recheck/README.md) without changing production code. The two controls passed and 19 assertions differed, including seven cases for chord gain alone. Some propose overload policy. |
| [9907ba9](../labs/play/README.md) | The combined playable branch. All 1,131 JS and 52 Rust tests passed. This version predates the newer upstream snapshot. Port changes individually and measure the newer engine on its own terms. |

## What got faster

The original (`1788b75`), lean high-register (`35382ce`) and final renderer (`d1092d2`) builds rotated through six trials of 600 blocks each on an Apple M4 Max in Node. Each entry is the median of the trials’ 99th-percentile render times as a percentage of one 128-frame deadline. **100% spends the entire block.** The measurement includes stereo copy and note completions. Effects, UI, browser scheduling and device output are outside the timer.

| Workload | Original | Lean highs | Final renderer |
| --- | ---: | ---: | ---: |
| Linden, 14 notes at 48 kHz | 13.21% | 4.31% | 2.64% |
| Linden, 64 sustaining at 96 kHz | 116.73% | 43.31% | 25.96% |
| Linden, 64 attacking at 96 kHz | 109.82% | 77.09% | 40.21% |
| Moving pulse, 64 × 8 at 48 kHz | 29.88% | 21.29% | 21.43% |
| Native heap requested at rest | 1,040,304 B | 886,704 B | 886,704 B |
| Construction allocations | 727 | 87 | 87 |
| Fresh Wasm growth | 1,024 KiB | 896 KiB | 896 KiB |
| Raw Wasm module | 90,092 B | 98,015 B | 103,318 B |

Linden’s eight layers made the cost visible. Five decay to permanent silence by 173 ms. The renderer stops spending work on those layers, shares unison settings, reuses tuning, indexes modulation routes and processes consecutive samples up to the next event or control boundary. Moving eight-copy pulses save less. Native heap and Wasm growth are separate measurements. The combined player including the other changes uses a 108,251-byte module and 960 KiB fresh growth.

One paired 64-note attack run still had a late block in 48,000. In the rotating trial above, 48 kHz moving pulses missed 49 deadlines on stock and 52 on the final renderer out of 3,600 each. Longer sweeps had no misses in 7,200 per candidate, while a gliding saw deteriorated. These results justify a device test, especially with effects and active editing. [Trials](evidence/render-timing.json) · [Memory](evidence/render-memory.json) · [Tail behavior and methods](oscillators/ATTACKS.md)

## What changed in the sound

The four-sample correction for high saw, square and pulse reduces reflected tones. On a 7,043 Hz pulse at 48 kHz, the unwanted 5,742 Hz component fell from −47.1 to −70.9 dBc. Total nonharmonic energy fell by 5.61 dB. All 39 affected stationary tones improved on this measure. The other 24 matched. Higher harmonics can soften, and the correction itself costs time. [Listen and decide](https://labs.bdsg.nl/clarity/six-voices/) · [Isolation measurements](oscillators/LEAN.md)

The master routing repair catches peaks from volume modulation. The optional 5 ms lookahead limiter can reduce the level of the following note. It is off by default. Its ceiling applies to sample peaks in the enabled worklet path. Classic startup and intersample peaks are outside that guarantee. [Output and capture measurements](output/README.md)

## What 10,938,408 exact comparisons mean

We compared the merged player’s dry synth to **35382ce**, which already had the new high-register sound. We counted each left or right Float32 value once, before level matching or WAV conversion.

| Suite | Cases | Channel values | Different |
| --- | ---: | ---: | ---: |
| [Waves, samples, live edits and retriggers](oscillators/check.mjs) | 21 | 3,347,064 | 0 |
| [High notes, glides, overlapping edges and bend](oscillators/high-check.mjs) | 18 | 2,167,344 | 0 |
| [Six dry phrases, 135 notes in 56.5 seconds](music/phrases.mjs) | 6 | 5,424,000 | 0 |
| **Total** | **45** | **10,938,408** | **0** |

That is 5,469,204 stereo frames. The first two suites cover 44.1, 48 and 96 kHz and also compare note completions by block. The phrases run at 48 kHz. Against the original 1788b75, four phrases matched and **Filament** and **First Light · Lift** differed. No repeat runs, spectral tests or WAV files are added to the total. Exact agreement on these inputs cannot prove equivalence for every patch.

Run `node audit/replay.mjs` from a full Git clone with Node 22 and tar. It uses the committed Wasm for three pinned revisions in a fresh temporary folder. [Recorded output](evidence/exact.json) · [Runner](replay.mjs) · [Music and routing](music/README.md)

## What I’d do next

1. Agree on the chord behavior and the WAV stop sequence. Try the [new revision probes](recheck/README.md) in isolation. Recover any take possible before discarding its compressed backup.
2. Measure Nick’s plain and FM render paths separately with linked oscillators, noise, glides, effects and 15 minutes of live editing on a physical phone. Check late blocks, missing releases, latency and heat alongside listening.
3. Port one optimization at a time with an unchanged-sound reference. Keep the edge correction and limiter as independent listening decisions. Check older chord-heavy mixes at matched levels.
4. Keep writing ordinary .mix instruments. [Wire Native](https://labs.bdsg.nl/clarity/play/#play=wire) is a patch. Wire 05’s separate physical model and h1 are outside this branch. Revisit an optional, separately loaded instrument engine only when a specific musical need survives the newer FM and modulation tools.

[Commit map, dependencies and instructions for Claude](PORTING.md)
