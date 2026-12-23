# Preserve a take when WAV capture fails

**Standalone JS repair for 1788b75.** Start recording and choose WAV before the PCM tap loads or on a browser where the tap has failed. The original stop path threw away the parallel compressed recording, even if it already contained music.

Keep the compressed chunks until a real WAV is ready. If the tap has no frames or fails, wait for the browser’s final chunk and stop event, save the actual compressed format once, and tell the player which file they received. An empty recording reports no audio. A silent PCM frame is still valid. WAV encoding, sample level, the palette and the choice of formats stay unchanged. The compressed take may use lossy encoding. If both captures are empty there is nothing to recover.

Run `npm test -- test/recording-fallback.test.js test/topbar-status.test.js`. Check a working WAV, a delayed final browser chunk, an unavailable or failed tap and a recorder stopped by the browser. This repair does not recover late PCM blocks by itself.
