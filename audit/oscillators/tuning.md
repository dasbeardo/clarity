# Reuse stable tuning and pan values

A single-copy oscillator sends the same signal to both channels. It needs no pan angles. For unison, copy pitch depends on resolved detune and spread. Equal-power pan depends on width. Keep the previous inputs and compute only the changed outputs. The cache stores three numbers and an Option tag per oscillator. It is allocated with the voice pool and adds no allocation during render.

This is an exact comparison with no threshold. Keep evaluating every modulator and route. The note frequency still multiplies each ratio at render time so even a glide between control updates is immediate. A strike invalidates the cache because it can change octave and copy count. An active filter and duty modulation still update at each control step.

This pick stands alone on 1788b75. Rebuild with `npm run build:dsp` and run `cargo test --manifest-path dsp/Cargo.toml unison_tuning`. The regression forces a recalculation every eight frames in a second pass and compares both stereo channels through reuse, overrides, bend, width, spread and detune. The separate comparison with the silence optimization applied preserved all 21 renders exactly. The largest relative gain in the preliminary screen was the 14-note, eight-copy pulse case, about 29% less median block time.
