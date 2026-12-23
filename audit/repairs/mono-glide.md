# Keep the struck key stable through a mono glide

Play C4 into C5 legato with key controlling unison spread. Edit volume from 60 to 70, then schedule and cancel another C4. The volume edit also moved spread from 0 to 100. The cancelled note then reset it to 0. The patch shared the moving voice’s pitch object.

A glide now updates the voice’s own pitch while preserving the original key for settings sampled at the strike. The glide still reaches C5, volume still moves to 70, and spread stays at 0. A fresh attack reads its new key. This costs a shallow copy per mono pitch change. It does not change the Rust renderer or the browser graph.

Run `npm test -- test/synth-engine.test.js`. This correction is independent of the patch slot variation fix, which handles different strikes sharing one sound.
