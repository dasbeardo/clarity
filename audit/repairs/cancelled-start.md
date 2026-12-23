# Account for a cancellation that races the first render

On `718d366`, calling `allOff` with a cut just before the note's start can cancel a note the page clock considers due. The worklet removes its pending start and has nothing to stop. The host then waits forever for a completion, retaining its note and patch slot. Ordinary key-up goes through the release path.

The queue now reports whether it actually removed a start. The worklet then returns that ID through the existing completion message. A sounding voice still owns the slot until its fade ends. The host ignores the acknowledgement if it has already cleaned up a future note. Release-only edits never acknowledge a start.

The old C export stays intact. Use `synth_unschedule_checked` for the result. Pick the Rust, Wasm and worklet together, rebuilding with `npm run build:dsp` when combining patches. Run `cargo test --manifest-path dsp/Cargo.toml` and `npm test -- test/synth-engine.test.js` to cover cancellation before and after the first block, silence, and host cleanup.
