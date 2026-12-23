# Follow the master while echoes ring

Apply after [the feedback repair](feedback.md). An oscillator delay can still be ringing after the note ends. Switching off the limiter left a 100% feedback loop at unity and a modulated delay’s control curve allowed it back there. The next held-note update cannot reliably reach a released voice.

Each delay in a note or shared effect follows the bus it feeds until disposed. Only a change of cap notifies these delays. It updates the modulation clamp and replaces pending ramps with a smooth target. Master delays are already replaced on a limiter switch. No delay is rebuilt just to change its cap, so its stored audio can finish. This sets the target, with the existing smoothing time for a static feedback gain.

Run `npm test -- test/osc-waves-effects.test.js test/wiring.test.js`. The two tests release a note, turn the limiter off and back on, check the original delay and verify that disposal stops further updates.
