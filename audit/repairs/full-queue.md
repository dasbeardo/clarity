# A full event queue must still release a future note

With a second note scheduled ahead of time and 1,023 events already queued, sending two releases used to apply the second one immediately. Its target had not started yet. The note then started without anything left to release it.

At the 1,024-event limit, a release or stop can reclaim an intermediate glide in a sequence for one note. The host also sends some starts at the previous pitch, followed immediately by a glide to the intended pitch. If either command fills the queue, the synth can merge that pair into a start at the target pitch. Blindly dropping this glide could strand an A4 at A3 for the entire note.

If no such pair is available, the renderer cancels the affected owner's queued start and reports its ID. For an already sounding voice the existing early release is the last resort. An extreme overload can thus skip a slide or a note, or shorten a note. Normal queue operation stays unchanged.

Run `cargo test --manifest-path dsp/Cargo.toml full_queue`. The tests cover off and stop timing, cancellation without a replaceable pair, both queue boundaries for a sliding start and the final audible pitch of a legato line. Rebuild with `npm run build:dsp` when combining Rust picks. Pair with the completion-storage fix for bounded memory during sustained overload.
