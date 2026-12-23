# Keep tremolo peaks inside the master limiter

Hot Mix at 1788b75 fed the limiter into the volume modulator. A sine at 0.84 with full tremolo at 4 Hz peaked at 1.602 in both browsers at 48 kHz, even with the limiter enabled. Master volume can only reduce the signal. Its modulation can increase it.

Move the limiter after modulation and leave the volume knob where it was. Save the actual first connection so that replacing a tremolo-only input removes the old bus route. The help text no longer promises that the classic compressor catches every peak.

This independent JS change can alter the shape of loud tremolo. With the limiter off or with no tremolo the order is unchanged. A separate optional Rust change replaces the browser compressor on supported engines. Run `npm test -- test/engine.test.js` and check the tremolo fixture in the output study.
