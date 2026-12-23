# Let an edited note finish

**Independent Rust and Wasm fix** • Refreshed for Hot Mix 1788b75.

Hold a note from a two-oscillator patch, remove the second oscillator, play the edited patch and release both notes. The original voice used to remain allocated silently because its removed envelope stopped advancing while the completion check still waited for it.

A smaller patch now reduces the oscillator and modulator counts of sounding voices in its own slot. Surviving oscillators finish their normal releases. Restoring a removed part affects new notes. A modulation route skips any source the held voice no longer has. Slots remain positional, so this change does not add oscillator identity across reordering.

Run `cargo test --offline --manifest-path dsp/Cargo.toml` and `npm test -- test/synth.test.js`. The tests cover editing during sustain and release, removing and restoring between blocks, fresh strikes, completion IDs and isolation between slots. In the original host audit on 718d366, twelve repeated shrinks each returned to zero active voices.

The commit contains a regenerated `src/engine/dsp/kernel.wasm.js`. When combining Rust changes, resolve generated-file conflicts by running `npm run build:dsp` on the combined sources and staging that result. The synth patch format is unchanged.
