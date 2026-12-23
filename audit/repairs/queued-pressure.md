# Remember pressure during the wait for a scheduled note

Pressure messages can arrive in the same worklet batch as an attack. Previously only already sounding voices received the value. Store the latest clamped pressure on the queued start with the matching note ID. It is ready before the first control update, with no extra event or orphaned state on cancellation. Active notes still update immediately. There is a bounded scan of pending events on a pressure message, with no new scan on each render.

This covers polyphonic aftertouch by ID. Seeding the first synth host with channel pressure and bend is independent. No patch or C interface change.

Rebuild with `npm run build:dsp`. Run `cargo test --manifest-path dsp/Cargo.toml` and `npm test -- test/synth.test.js`. The tests verify cancellation, ID reuse, unisons, value replacement and a sine whose pressure trims its level before the note starts.
