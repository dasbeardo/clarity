# Include nested Rust files in the Wasm freshness check

The helper stamped only the top level of dsp/src. Changing synth/voice.rs left the stamp unchanged. Walk regular files recursively, use slash-separated relative paths and sort them before hashing. The regression changes only a nested fixture and confirms a different stamp. Run `npm test -- test/dsp-kernel.test.js`.

No sound code changes. Regenerate with `npm run build:dsp` on the target checkout. The initial stamp changes even if none of the Rust files changed. Compiler differences can also change the encoded payload. On this Mac the stock Rust rebuild produced the same deterministic audio as the committed module in the baseline fixtures.

This check covers Cargo.toml and Rust files under src. It does not capture toolchain or build options. Other Rust picks can use the old helper or this one, provided the final module is rebuilt against the chosen sources.
