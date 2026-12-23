# Rest silent oscillator layers

Linden has eight oscillator layers. Five have decayed to zero sustain by 173 ms. While a key stays held, a layer with an irreversibly silent amplitude envelope needs no oscillator, filter or control work. Each new strike resets those states.

Advance the amplitude envelope for every sample so that a silent release ends on schedule. The last sample of decay can be nonzero even when the stage already says sustain. A release triggered then starts from that last value. The last release sample can also be nonzero. Both must play. A muted volume, zero tremolo, zero attack sample or missing sample buffer is temporary, so none of these is a reason to stop tracking phase.

This pick stands alone on 1788b75. Run `npm run build:dsp`, then `cargo test --manifest-path dsp/Cargo.toml`. The boundary tests use 288 and 289 frames and check a reused voice and a muted, filtered wave. The offline comparison found no differing values across 21 stereo renders at three rates, with matching completion blocks. A preliminary M4 Max comparison reduced the 64-note Linden sustain cost at 96 kHz by about 40% at the median. The attack still had all eight layers and remained over budget at p99. Measure both sections separately.
