# h1 voices for Clarity

Kalimba and Aurora use Jake Handy’s [h1 at 144e131](https://github.com/jakehandy/h1/tree/144e131c909aeb47dbd3bfa72fbbc2de2a3383e9/core).
Its [MIT notice](../../public/h1-LICENSE.txt) ships in every Clarity build.

- `dsp.h` and `mathx.h` are the original headers.
- `inst_koi.h` and `inst_tide.h` are the sound sections of `inst_koi.c` and `inst_tide.c`. The host supplies their includes. The graphics and instrument registry are omitted.
- `voice.c` adapts the voice, envelope, keyboard pan, velocity, gain and knob smoothing from `synth.c` for one note per WebAssembly instance. Kalimba uses KOI algorithm 2 and Aurora uses TIDE algorithm 3. The host accepts only those two sounds.

Each note owns one 64 KiB memory. Repeated pitches have independent gates, random variation and filter histories. Clarity provides note timing, pitch bend and the master chain. The worklet outputs stereo floats before h1’s shared effects and limiter. It tapers the end of the natural release to bound its duration at 2.5 seconds. Explicit instrument envelopes are handled in Clarity.

## Rebuild

The browser loads the checked-in `src/engine/h1/voices.wasm` only for a score that uses these sounds. Rebuilding is optional and uses a wasm32-capable Clang and wasm-ld. The script can also find the linker bundled with Rust. Run from the Clarity root.

```sh
sh vendor/h1/build.sh
npm test -- test/h1-render.test.js
```

The tests exercise the shipped worklet offline. For reference measurements, h1 ran at the stated sample rate with default envelope settings and Clarity’s four controls set via MIDI CC 20–23. We rendered 9,010 startup frames, played middle C at velocity 127 and took the left channel from the first stereo stem. The test aligns the first complete block after h1’s lookahead and allows one signed 16-bit unit of rounding.
