# Play the requested pulse in the two offline helpers

**Standalone JS pick for Hot Mix 1788b75.** The normal synth already encoded pulse as Rust wave 4. The standalone `Oscillator` and `Tone` helpers had an older list and silently used wave 0, a sine, when asked for pulse. That can invalidate listening tests built with those helpers.

The helpers now use the same frozen oscillator map as patch encoding. Both use Rust’s existing 50% default pulse width. The main synth’s adjustable pulse width, tuning and code for each existing wave stay the same. LFO wave names remain separate. No Wasm rebuild, new parameter or spectrum experiment is required.

Run `npm test -- test/dsp-tone.test.js`. The two tests first failed on the original helpers. With a 50% pulse, each helper should produce the same samples as its square wave within numerical tolerance. For other duty settings, use the synth patch path.
