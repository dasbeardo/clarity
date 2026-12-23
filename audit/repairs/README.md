# Hot Mix · Performance and playback repairs

[Hot Mix at 1788b75](https://github.com/npyati/clarity/tree/1788b75201def7782bd0ec53dc6fee18e82955ba) is the common starting point for these 17 repairs and [seven output and recording changes](../output/README.md). Each row links to a decision, its scope and a regression check. Earlier measurements marked `718d366` describe the original diagnosis. The refreshed patches account for recorded note timing, samples, new wave shapes and oscillator effects.

**Start with chord balance.** Try a single note and a four-note chord on the keyboard, in the loop and in preview. Existing chord-heavy arrangements can sound quieter with balance enabled. Compare again with balance off before keeping the change.

## Choose one change

Local IDs refer to the combined branch. The last column counts passing JavaScript and Rust tests for the selected source patch on the common base with its required code dependencies. Each selection also passed the production build. The unchanged base passed 1,055 JavaScript and 27 Rust tests.

| Commit | Change | Take first | Rebuild Wasm | JS / Rust |
|---|---|---|---|---:|
| `4fd6471` | [Use the keyboard’s chord balance for loops and preview](chord-balance.md) | — | No | 1060 / 27 |
| `bf028b3` | [Named instruments keep their key modifiers](named-modifiers.md) | — | No | 1056 / 27 |
| `df5ff90` | [Carry existing wheel and channel pressure into the first note](initial-expression.md) | — | No | 1056 / 27 |
| `da9c265` | [Include nested Rust files in the Wasm freshness check](source-stamp.md) | — | Yes | 1056 / 27 |
| `ca71928` | [Keep simultaneous starts in order when the voice pool fills](same-frame-steals.md) | — | Yes | 1055 / 29 |
| `287ff2c` | [Let an edited note finish](retire-removed-oscillators.md) | — | Yes | 1056 / 29 |
| `ae5998e` | [Remember pressure during the wait for a scheduled note](queued-pressure.md) | — | Yes | 1056 / 28 |
| `aca585b` | [Keep a live sound edit through the next repeat](pending-instrument.md) | — | No | 1057 / 27 |
| `781c4b2` | [Keep the last sound when its instrument is deleted](held-instrument.md) | — | No | 1056 / 27 |
| `78f116b` | [Scheduled notes leave earlier strikes alone](strike-inputs.md) | — | No | 1061 / 27 |
| `86ee3fe` | [Keep the struck key stable through a mono glide](mono-glide.md) | — | No | 1056 / 27 |
| `c8a583c` | [Reserve space for every accepted note's completion](completion-storage.md) | — | Yes | 1056 / 29 |
| `28f1e56` | [Keep sound edits live while an arrangement waits](pending-arrangement.md) | [pending-instrument](pending-instrument.md) | No | 1058 / 27 |
| `f7a6905` | [Save synth slots when spread and width are inaudible](single-copy.md) | [strike-inputs](strike-inputs.md) | No | 1062 / 27 |
| `1d265e3` | [A full event queue must still release a future note](full-queue.md) | — | Yes | 1055 / 31 |
| `4da5ee9` | [Carry a held key’s pressure into later strikes](repeating-pressure.md) | [queued-pressure](queued-pressure.md) for sound | No | 1056 / 27 |
| `1f2e506` | [Account for a cancellation that races the first render](cancelled-start.md) | — | Yes | 1056 / 27 |

## Combine changes

- Use the offline selector to download a single patch for your selection. Apply it once to a clean branch. Follow the [build and review steps](../output/README.md#selection-rules-for-a-maintainer-or-coding-agent). Source patches omit the generated Wasm. Rebuild once after all Rust changes.
- The selector pairs repeating pressure with queued pressure. The former sends held pressure with new strikes. The latter preserves messages that arrive ahead of the scheduled start. The host patch alone passes its message tests.
- For manual ports, queued pressure shares surrounding code with same-frame steals. Completion storage also touches code near queued pressure. Those are context differences rather than functional dependencies. Review the resulting source and rebuild instead of taking a generated kernel from a different selection.

## Verify the combined version

Run `node audit/output/overlap.mjs` in the combined checkout. It drives the real parser, transport, worklet and Wasm on a simulated clock. At 48 kHz, C3 retains velocity 100/127 while a late, partially quantized C major seventh begins at frame 14,400. Each chord tone gets 64/127 divided by two. The probe checks five distinct completions and no remaining host notes. It repeats with a sample sent once and a pulse at 20% duty, each using key and velocity modulation.

The complete selection passed 1,115 JavaScript tests, 39 Rust tests and a production build with the existing Vite chunk-size warning. The engine suite recorded 22 passing controls and 17 previously failing checks now passing (labelled `RECHECK`). Both browsers retained 650 attacks in First Light and 768 in Night Ferry. All 14 live notes released in the worklet test. No physical MIDI controller or phone was tested.

An initial WebKit run reported a suspension time earlier than the current frame. The failing stage was unclear. The verification harness records an exception separately for the moving-clock control. The full repeat completed without an exception. The original error is preserved with the evidence. See the output report for the remaining 96 kHz stress limit and the classic engine’s peak behavior.
