# Carry existing wheel and channel pressure into the first note

Standalone host change. The synth is created lazily. Moving a controller before the first voice set the browser controls and the engine fields but the synth still began at neutral. On host creation send the last nonzero positions once, before its first attack. Zero is already the default. Subsequent changes follow the existing path.

Run `npm test -- test/synth-engine.test.js`. The regression moves the wheel twice, sets channel pressure, checks that this creates no node, then starts two notes. The original fixed-seed render on 718d366 checked bend and pressure separately against the same values sent after host creation. Per-key pressure between booking and attack is a separate Rust case.
