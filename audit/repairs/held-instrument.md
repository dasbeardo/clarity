# Keep the last sound when its instrument is deleted

**Independent JavaScript fix** • Hot Mix 1788b75. Applies to the synth host, including live keys. No DSP rebuild needed.

Hold a note from a named instrument, change its oscillator volume from 50 to 90 and remove the instrument. The host used to send 50 again because its store had been reparsed and the lookup fell back to the original oscillator. The slot now keeps the patch it was playing. If the same name returns, edits reach the held note again.

Run `npm test -- test/synth-engine.test.js`. Restoring the name with volume 65 produces three patch levels in order (50, 90, 65) and a single note attack. This fix can be picked separately from the scheduler correction for notes that have yet to play.
