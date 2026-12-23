# Keep simultaneous starts in order when the voice pool fills

The host normally holds at most 64 notes and the renderer has 16 more slots for fades. A burst of 96 same-frame starts with the host stopping the oldest on every start over 64 left 49 audible owners after the fades. With equal timestamps the first slot repeatedly won the age comparison even after its replacement.

The renderer now prefers a released voice to a held note, then selects the oldest frame and breaks ties by actual start order. IDs can arrive out of order. A free slot still wins, and the ordinary 8 ms fade stays in place. A forced steal can still truncate a tail.

Run `cargo test --manifest-path dsp/Cargo.toml` for the descending-ID and held-note regressions. Rebuild with `npm run build:dsp` when combining Rust picks. No changes to commands or saved sounds.
