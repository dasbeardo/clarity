# Reserve space for every accepted note's completion

The 320-ID buffer grew during a render with 401 same-frame starts. Natural releases could also disappear if it filled exactly. The original patched 718d366 native allocator probe reported zero allocations and reallocations during render at 14, 64, 80, 96, 400, 401 and 512 starts. This check covers Rust rendering only. JavaScript still constructs messages.

Each synth preallocates 1,104 IDs (80 voices plus 1,024 queued starts), adding 3,136 bytes of ID storage. Every accepted note owns one place until its completion is read or its pending start is explicitly unscheduled. Cancelled starts remain the caller's responsibility. A full event queue or exhausted completion storage refuses new starts. This can omit notes during overload.

Rust `note_on` and JS `noteOn` report acceptance. The C export `synth_try_note_on` returns 1 or 0. Existing `synth_note_on` keeps its void ABI and cannot report refusal. Hosts should handle refusal immediately and drain completions after every render. The worklet returns refused IDs through the host's normal cleanup path and reads all pending IDs in batches of 64.

Run `cargo test --manifest-path dsp/Cargo.toml`, `npm run build:dsp` and `npm test -- test/worklet-lifetime.test.js`. Keep the Rust, Wasm and JS changes together. Pair with the full-queue repair to protect releases when the queue fills.
