# Evaluate the sine from the oscillator phase

With 64 sustained Linden notes at 96 kHz, a sampling profile of the stock Wasm found 4,753 of 10,182 samples in sine routines and angle reduction. Angle reduction also serves other trig calls. The oscillator already owns a bounded phase. Reflect it into a quarter cycle and evaluate the odd sine series there. No lookup table, extra state, allocations, new API or note timing change. Other uses of sine, including pan and LFO shapes, retain their original behavior.

Past x^19 the largest possible omitted term on that interval is below 3e-16. Floating point evaluation still rounds. The native test checks absolute error below 2e-15 at 65,537 phase points and through changing positive, negative and zero frequencies. The result is an approximation and is not guaranteed bit-identical for every signal. All 3,347,064 compared Float32 channel samples matched on the test machine with the earlier two efficiency picks installed. The exploratory 14-note sine with eight copies used about half the previous median block time.

Independent of the other picks. Rebuild with `npm run build:dsp`, then run `cargo test --manifest-path dsp/Cargo.toml sine_tracks` and the stereo comparisons. A speedup in Node Wasm is not a measurement of native iOS performance.
