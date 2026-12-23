# Render up to the next event or control update

Apply after the shared cursor and pitch step changes. This final step replaces the persistent pitch cache inside Synth. Each copy now keeps only its cursor. The standalone oscillator and Tone keep their single-sample API. No public settings, files or voice limits change.

A layer can render one copy through the next one to eight frames with the same pitch, wave and pulse width. Prepare the phase increment and edge correction once for that run. Write the cursor back once. The layer and mix each use eight stereo pairs of doubles as temporary scratch. These are fixed local arrays, independent of the number of notes. There is no lookahead, additional queue or wait for a full block.

For any one output frame the order is unchanged. Add copies in order, normalize, filter per channel, apply the envelope and tremolo, add layers in order, then apply voice gain and fade. A permanently silent layer keeps ticking its envelope for completion. Ordinary mutes still advance phase and filters. The scheduler already splits the slice at events. Recompute the step even on a partial slice after an instant glide. If future modulation changes pitch, duty, pan or tuning inside a span, split there too.

Run `npm run build:dsp` and `cargo test --manifest-path dsp/Cargo.toml`. The layered test combines filtered eight-copy pulse with changing width, a looped recording at a different rate, a short saw and two glides. Single-frame and 128-frame renders agree on both channels and the released ID. Other tests cover non-aligned events, silence boundaries, source reuse and the high correction. Recheck the generated Wasm after compiler updates. Inlining the oscillator tick costs code bytes but allows the compiler to reuse the wave and step decisions inside each run.

On the comparison Mac, native requested heap fell from 1,183,664 bytes at 9260202 to 886,704. A fresh Wasm synth grew memory by 14 pages, down from 18. At 48 kHz, 14 pulse notes with eight copies each at 7,043 Hz dropped from 5.61% to 3.85% of the block deadline at p99. The raw Wasm grew from 94,240 to 98,015 bytes. These are isolated engine results.
