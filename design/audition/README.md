# Trying sounds on Daybreak

An optional, playable design study for the voices branch. Open `/design/audition/` on the localhost URL printed by `npm run dev`. Nothing in `src/` imports this experiment. The normal production build still starts at the editor. The study reads the Daybreak preset and never opens the user's library or writes to storage.

## The listening test

1. Press **play**. In **In place**, choose **glass** on **melody**. Hold **lantern** or press R. Lift to return to Glass. Compare under the same chord. Left and right change the choice. A through K play white keys, with W, E, T, Y and U on the black keys.
2. Choose **chords**. The trial on melody disappears. Try **felt** after the first two beats. The initial switch can strike the sustained chord again. Compare a few times. The original now continues under a closed fader, so comparing does not restart either take.
3. **View score** while listening. The written assignment is unchanged. **Keep** writes the assignment and adds a definition only if needed. **Undo** restores both in a single step. Download the text from **View score** to edit it in Clarity.
4. Compare the other designs. **Keys first** plays a candidate over the old part. Switch **in loop** on to hear the rhythm take it up. **Hold** changes the part for the duration of a press. Releasing restores the original, and Keep applies the last sound you held.

## What belongs in the editor

Start with **In place** on a track's existing instrument name. It leaves two hands free and keeps the original a single press away. Keep the arrow shortcuts. The three tabs are for design review only. On phones keep the proposed change beside the commit action. Retain the short instrument names. An author can call an instrument `lantern` even if its implementation changes.

The track is the unit of change. A second track using the same instrument should sound exactly as before. Keep references an existing instrument by name or inserts a new definition without overwriting the original. A new oscillator definition has no implicit link to Dawn. For real documents use `newInstrument` to avoid name collisions and invalidate any pending trial if the score changes. Escape, switching tracks and cancelling should leave the text byte-for-byte intact.

## Code boundaries

- `session.js` owns the temporary choice and the written score. It uses the existing parser and `changeTrackInstrument`. In the editor dispatch that change to the real CodeMirror history. The demo holds immutable states to make Undo easy to inspect.
- `player.js` uses Clarity’s audio clock, worklets, actual track volumes and shared room. At most one extra part runs. A first listen joins at the current step. A comparison changes two gains before the room. The chosen take stays alive through Keep. The study routes each voice's output with a local adapter. Before adopting it add a supported output destination to the engine and test stealing, tails and CPU cost on a physical phone.
- `study.js`, `study.css` and `index.html` are a review surface. The existing wordmark, landscape and score geometry come from Clarity. Keyboard handles never go through the sequencer's write path. Hiding the tab stops playback. The study has no microphone or network dependency at runtime beyond local assets and optional reference links.
- Run `npm test -- design/audition` for all 25 instrument pairings, exact undo and the simulated held chord. That test replaces the h1 audio node. Use `npm test -- test/h1-render.test.js` for DSP, then listen in a browser.

## Limits and next test

This is one eight-bar loop and five named sounds in the default palette. Levels follow the written patch. Listen for level bias when comparing. Before integration, test a muted track, repeated notes, scheduled rests, theme contrast and First Light's 16-bar Horizon hold. A song needs the same phrase boundaries as `TrackPlayer`. A part may be silent for a whole section. Keys should still work and the chooser should never unmute it.

## References

The [OP–XY preset control](https://assets.teenage.engineering/_img/6a452a3b31b95d1c6dbb44bb_original.pdf#page=56) informed the track entry point. The [EP–133 sound controls](https://teenage.engineering/guides/ep-133/modes) suggested stepping through a short list from a pad. The [PO–33 FX controls](https://teenage.engineering/guides/po-33/en) suggested a momentary comparison. Fable contributed initial design hypotheses and reviewed the rendered studies. Clarity is Nick Pyati’s instrument. See [h1 credits](../../vendor/h1/README.md) for Kalimba and Aurora.
