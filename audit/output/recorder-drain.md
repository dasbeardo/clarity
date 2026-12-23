# Wait for the last WAV samples

**JS follow-up to [the recording fallback](recorder-fallback.md).** An AudioWorklet posts PCM on the rendering thread. A busy page could join its local list at stop before already-rendered samples had arrived. Even a nonempty WAV could lose the whole last note.

The worklet stops collecting and acknowledges the stop through the same port after all its samples. Wait for that marker before joining blocks. If the processor fails or stays suspended for a second, preserve the parallel compressed recording when available. Compressed saves and taps that finish loading after stop skip the wait and sample copy. The legacy ScriptProcessor path has no render-thread acknowledgement. This change does not recover sound played before PCM capture starts.

Run `npm test -- test/recording-drain.test.js test/recording-fallback.test.js test/topbar-status.test.js`. The test runs the actual worklet source with a delayed message queue. It checks a stereo final block, post-stop silence, the timeout and compressed discard.

## Muted browser check

At 48 kHz, wait 100 ms for a recording tap, then schedule 60 ms of 900 Hz sine with peak 0.25, beginning 40 ms ahead. Keep the page busy for 200 ms and stop in that same task before queued messages are delivered. Route only a zero-gain sink to the speakers. If testing both implementations in one audio context, give the original processor a separate registration name so both versions can load.

Chrome 159 and touch WebKit 27.2 each captured zero marker samples above 0.001 on 1788b75. Both corrected taps returned all 2,844 above that threshold with peak 0.25. In this run the stop acknowledgement took about 0.4 ms and 1 ms respectively. A control with three 60 ms markers half a second apart preserved both gaps exactly at 24,000 samples between onsets. A separate half-second capture returned a 96,300-byte stereo WAV in each. A missing tap yielded WebM and M4A respectively. Results are from macOS, with no physical phone test.
