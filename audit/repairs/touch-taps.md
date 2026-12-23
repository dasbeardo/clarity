# Short touches on the on-screen keyboard

Touch WebKit sent a Filament start and end but produced zero peak when a tap fell inside one audio block. Held notes worked. The previous first-touch path also used a timer that consulted a pointer ID 350 ms later, after a browser could have reused the ID.

Book the release on the specific note handle using the audio clock. A normal pointer tap has a minimum 30 ms gate, matching the existing strum minimum. A press that began before audio was unlocked keeps a minimum of 350 ms from its start. This deliberately lengthens very short taps. Input state clears at lift so another tap can retrigger immediately. Pointer cancellation, MIDI, physical keys, the sequencer clock and recorded note lengths keep their existing paths.

Run `npm test -- test/tap.test.js test/synth-engine.test.js`. In a browser, tap a key after unlocking audio, then strike a three-finger chord and cancel one pointer. Check for a nonzero synth signal, one completion per note and silence after release. Include another strike within 350 ms of the initial gesture.

A second case appeared after switching from Shape and Write to Play. On WebKit the first strike was requested at sample 11,648 but sent at sample 14,208. Its release arrived at 14,336. At 48 kHz the 53 ms of preparation exhausted the entire 30 ms gate before the renderer could start. Use the audio time after the synchronous press work for the gate, including the Shape audition strip. A slow first press does not add a delay before the attack.
