# Prepare pitch at control and event boundaries

Take the shared cursor change first. Each copy already holds the step used for the four-sample correction. Store the signed phase increment there for all waves. Frequency and copy ratios stay fixed through a control span. Preparing their quotient once removes a division and a cache check from the inner loop. The cache keeps the exact multiplication and division order so the phase does not slowly drift. The edge radius uses the magnitude of the step.

A scheduled instant glide can split that eight-frame span. Refresh the steps when a render resumes partway through it, without advancing the modulator clock. Samples still use their original source rate and cursor. Standalone oscillators and Tone continue accepting per-sample changes. No additional state is required. This assumes the per-voice pitch can only change at a control update or event boundary. Revisit if adding audio-rate pitch modulation inside Synth.

Run `npm run build:dsp` and `cargo test --manifest-path dsp/Cargo.toml an_instant_glide`. The test compares against an independent per-sample clock across three off-grid jumps into and out of high notes. A separate three-rate comparison with 18 moving-wave cases checked 2,167,344 stereo channel values against 9260202. None differed.
