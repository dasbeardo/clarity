# Carry a held key’s pressure into later strikes

**JavaScript companion to the queued-pressure Rust repair.** The host change applies independently. Include the Rust change for audible results when the transport books notes ahead.

Polyphonic aftertouch previously reached only the notes the engine had already created. If a controller sent one pressure value and held it, the next arpeggio or rhythmic bass strike started at zero pressure. New synth voices now inherit nonzero pressure from the key immediately after their start command. Releasing pressure leaves later strikes at the default.

Run `npm test -- test/synth-engine.test.js` to check message order and reset. With both repairs on 718d366, a seeded 48 kHz sine arpeggio at 120 bpm and `modulation pressure * -1` under volume produced 30% of the unpressed RMS on each of the next three eighth notes after a single pressure update of 0.7.
