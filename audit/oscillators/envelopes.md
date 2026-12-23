# Keep envelope work inside a single stage

When the next short run fits inside a stage, evaluate its samples without checking transitions on every frame. Near a boundary the existing tick handles the full span, including the fractional remainder. Both paths call the same level formula. Silent layers and control envelopes can advance to the last requested value without calculating discarded intermediate levels. Their clocks still increment one frame at a time to preserve rounding.

This follows the mono change. The local envelope buffer holds at most eight doubles. A release still starts at the last output value, even if its stage has just changed. No new persistent fields, coefficient tables or per-render allocations. On the comparison Mac the full 64-note, 96 kHz Linden sustain went from 22.58% to 19.16% of a block at p99 after this step. Its attack went from 35.10% to 34.52%. Treat small differences as indicative.

Run `cargo test --manifest-path dsp/Cargo.toml spans_and_silent_advances` and rebuild Wasm with `npm run build:dsp`. The test checks sample values, clocks, stage and release completion against one tick at a time at three rates, including noninteger lengths and a one-frame release. The two stereo comparisons with 35382ce matched on 5,514,408 channel values.
