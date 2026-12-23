# Reuse full Wasm views in the synth wrapper

This independent JavaScript change applies to the Rust synth wrapper. A full 128-frame render already has an exact-size Float32Array for each channel. Pass those views directly to the stereo copies. Only a shorter tail needs a subarray. Keep reading the views after the Wasm call because a previous view can become detached when memory grows. For a note, copy its encoded overrides directly if they fit the fixed buffer. Still cap oversized input and pass the actual field count to Rust.

At 96 kHz with continuous 128-frame renders this removes 1,500 calls to subarray per second per synth, plus one per strike with fitting overrides. The audio copies still happen. The call counts do not establish a reduction in heap allocations, garbage collection pauses or missed deadlines. The runtime can optimize temporary views, and timing depends on other work on the audio thread. Rust, waveform math, file format and public API are unchanged.

Run `npm test -- test/synth-views.test.js`. The tests inspect individual arrays, compare both output channels across a forced Wasm memory growth and exercise partial, full and oversized overrides. No Wasm rebuild is needed for this change alone.
