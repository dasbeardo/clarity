# Keep sound edits live while an arrangement waits

**JavaScript follow-up** • Apply [the pending pattern repair](pending-instrument.md) first. No DSP rebuild needed.

Play C4 and D4 on a named instrument for two bars. During the first note, change the oscillator volume from 50 to 90 and the song length to three bars in the same edit. The two-bar arrangement still finishes as written. The new sound should stay audible immediately. The synth previously sent 50 again as it booked D4.

Both a deferred arrangement and a parse error cancel unplayed changes. The track player now tells the loop player which cancellations came from a valid, deferred score. Only those can update an instrument snapshot. The same path covers tempo and track-list changes that wait for the next play.

Run `npm test -- test/song-player.test.js test/loop-player.test.js`. The regression test edits a named phrase during a rest, checks the old note at the new level and rejects a subsequent null edit. A 48 kHz worklet replay on the patched 718d366 baseline of the held-note example sent just 50 and 90, with D4 at 0.5 seconds and C4 at 1 second.
