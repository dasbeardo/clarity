# Save synth slots when spread and width are inaudible

Apply after [the strike input fix](strike-inputs.md). In the initial fix, a single oscillator with one unison copy, width driven by pressure and spread driven by key used 32 synth slots for 36 notes. The last four fell back to the browser graph.

Rust fixes the copy count at note start. With one copy the pitch offset from spread is zero and the pan is centred for every width. Skip those two inputs when choosing slots for that oscillator. Multiple copies and modulator envelopes still get the required separation. A live edit from one copy to two affects new attacks.

Run `npm test -- test/synth-engine.test.js`. All 36 voices now share one slot. Changing to two copies gives each of the following two strikes a distinct slot while the original chord continues.
