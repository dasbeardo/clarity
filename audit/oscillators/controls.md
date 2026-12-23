# Advance only configured controls

Every 128-frame render used to smooth all 3,840 potential values, including slots with no patch at all. Bound the three loops by the installed patch shape. Adding an oscillator, modulator or route changes the shape and initializes the new values immediately. No extra flags, lists or memory are needed.

This change applies even when the keyboard is idle. A configured patch still receives live edits in the silence before a note. A regression checks the expected 20 ms glide for all three control kinds, the last patch slot and a removed and restored oscillator.

Independent pick on 1788b75. Rebuild with `npm run build:dsp`, then run `cargo test --manifest-path dsp/Cargo.toml configured_controls`. Compare idle and one-voice runs as well as dense chords. The initial M4 Max screen measured about 1.7 to 0.3 microseconds per idle call at the median. Absolute savings are small and mostly fixed. The combined output matched the reference across all 21 stereo cases.
