# Use the keyboard’s chord balance for loops and preview

Independent JS repair. Reproduced against 718d366 with a single sine, master balance on, and Cmaj7. The four notes were each twice as loud on playback or preview as on the keyboard. A triad differed by √3. The loop passed the default chord size of one to both renderers.

The scheduler now retains the resolved voicing size before removing ties and supplies it to every play group. Preview counts the pitches it will play. The existing voice gain function still owns the calculation. Neither velocity nor the patch changes.

- Carry a tied note at its original level, as the keyboard does for a held common tone. Balance new attacks against the entire new voicing. Rejoining after mute restores each attack at its original gain.
- Existing balanced loops with chords will play more quietly. Single pitches and balance off keep their level. Compare existing arrangements before releasing.
- Run `npm test -- test/loop-player.test.js`. Cases cover single notes, chords, balance off, track volume, play groups, a tied seventh and mute/rejoin. The original fixed-seed Wasm check on 718d366 matched the live signal for preview and loop in all 12 cases (one, three or four notes × velocity 64 or 127 × balance off or on).

No Rust, generated assets, new syntax or other repair required.

On 1788b75, playback retains each recorded note’s velocity, timing and quantized duration. The overlap test plays a late Cmaj7 above a sustained single note. The single keeps its own level. Preview uses the chord’s recorded velocity immediately.
