# Keep a live sound edit through the next repeat

**Independent JavaScript fix** • Hot Mix 1788b75. No DSP rebuild or file format change.

Play C4 and D4 on a named instrument. While C4 rings, change its oscillator volume from 50 to 90 and replace D4 with G4. The old D4 should still play once at the updated level. Previously the synth restored 50 on D4, then jumped to 90 at the repeat. The same regression could occur on browser voices during a rest.

The active cycle now refreshes its instrument snapshot on a valid queued edit, even if no note is sounding. All named phrases share it. Notes, track volume and instrument assignments still change on the existing boundary. If the instrument disappears, the cycle keeps its previous snapshot. Cancelling a pending pattern on a parse error leaves the last accepted sound intact.

Run `npm test -- test/synth-engine.test.js test/loop-player.test.js`. The tests check successive sound edits, the order C4 D4 C4 G4, a cancelled phrase edit during a rest, and instrument replacement. The original host audit on 718d366 sent just the 50 and 90 patches across that first repeat.
