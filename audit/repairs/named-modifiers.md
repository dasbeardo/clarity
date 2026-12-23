# Named instruments keep their key modifiers

**Independent host fix for 1788b75.** The keyboard and sequencer may play one named sound at the same time. A key section can transpose it, trim its volume or add routes. Booking an unmodified note used to replace that shared patch immediately, changing an earlier held note.

The patch key now keeps both the instrument and key section. Two notes with the same combination still share a patch and a deliberate edit still reaches each held combination. Distinct combinations use the existing slot pool and its normal graph fallback if every slot is busy. No DSL or Rust changes are required.

Run `npm test -- test/synth-engine.test.js`. The new case uses two different modifiers and an unmodified scheduled note. All three originally shared a slot. The fixed host keeps them independent and updates all three after a volume edit. In the original 48 kHz audit on 718d366, the held-note waveform matched the control for the entire 80 ms before the next attack.
