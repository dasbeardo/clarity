# Mix a single unfiltered wave once

On the first strike seven of Linden’s eight layers have one oscillator copy and no filter. They used to write the same value into an intermediate stereo pair, then scale and mix both sides separately. Only this case now renders into eight or fewer scalar samples, computes a single result per frame and adds it to each side. Filters, unison and recordings stay on the general path. Both paths share oscillator math, event boundaries, tremolo and envelope timing.

The generic Rust writer compiles into two loops. The measured raw Wasm cost over e9f6448 is 3,892 bytes. The temporary mono array is local and there is no new persistent state. This trades some binary size for lower attack cost on layered instruments. The JavaScript buffer change is independent.

Run `cargo test --manifest-path dsp/Cargo.toml a_single_unfiltered_wave` for all five waves against the standalone oscillator, including a release partway through a span. Rebuild with `npm run build:dsp`. Against the original e9f6448 renderer all 5,514,408 compared channel values and the completion blocks matched. Use the comparison scripts in README.md before changing the single-copy rule, especially if adding per-copy pan.
