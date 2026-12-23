# The synth's patch

A patch is one sound, as the Rust synth (`dsp/src/synth`) plays it. The
host resolves it from the document first: every variable, inheritance
(an oscillator's envelope from master or its instrument), key-section
override and note-time modulation is already settled into plain numbers.
The synth never sees the language.

The JavaScript wrapper (`Synth.setPatch` in `src/engine/dsp/kernel.js`)
takes it as a plain object and encodes it as a flat list of numbers for
the C function `synth_set_patch`. Native hosts write the flat list
directly.

## As an object

```js
{
  drift: 3,          // cents: each oscillator of each note is tuned up to this far off
  bendRange: 200,    // cents the bend wheel moves every oscillator at full throw
  oscillators: [{
    wave: 'sawtooth',      // sine | square | sawtooth | triangle | pulse
    duty: 50,              // a pulse's width, percent (1..99)
    octave: 0,             // whole octaves
    detune: 0,             // cents (the voice's detune + pitch + key pitch)
    volume: 100,           // percent (the oscillator's volume x the key's volume)
    unison: 1,             // copies, 1..8
    spread: 20,            // cents from the lowest copy to the highest
    width: 100,            // percent: how far the copies spread left and right
    filter: null,          // or { mode: 'lowpass' | 'highpass' | 'bandpass' | 'notch', cutoff: Hz, resonance }
    envelope: { attack: 0.01, decay: 0.1, sustain: 0.8, release: 0.3 },  // seconds; sustain 0..1
    sample: null,          // or { slot: 0..63 | null, loop: false }: play a recording, not the wave
  }],
  modulators: [
    { kind: 'lfo', wave: 'sine', rate: 5, depth: 10 },
    { kind: 'noise', rate: 2, depth: 25 },
    { kind: 'envelope', attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.2, depth: 100 },
    { kind: 'velocity' }, { kind: 'key' }, { kind: 'bend' }, { kind: 'pressure' },
  ],
  routes: [
    // source: a modulator's index; target: an oscillator's detune, volume,
    // cutoff, resonance or duty, or a modulator's rate or depth
    { source: 0, target: { oscillator: 0, param: 'detune' }, unit: 'cents', amount: 1 },
    { source: 2, target: { modulator: 0, param: 'depth' }, unit: 'absolute', amount: 1 },
  ],
}
```

A modulator's value is its shape times its depth, as in
`src/engine/modulation.js`: an lfo -1..1, noise -1..1, an envelope 0..1;
velocity (0..127 → 0..1), key ((midi − 60) / 12), bend (−1..1) and
pressure (0..1) count as depth 100. A route adds
`deltaFor(unit, value × amount, base)` to its target, where base is the
target's own value (1 for volume, which scales the oscillator's level as
voice.js's tremolo gain does).

Units: `absolute` and `cents` add the value; `percentage` adds value/100 of
the base; `frequency` adds value/100 of the base (440 when the base is 0);
`steps` adds value/100.

## Flat form

All numbers are 32-bit floats. Indices and enums are whole numbers.

| Part | Count | Fields |
| --- | --- | --- |
| Header | 8 | version (1), oscillators, modulators, routes, drift, bendRange, 0, 0 |
| Oscillator | 16 each | wave (0 sine, 1 square, 2 sawtooth, 3 triangle, 4 pulse), octave, detune, volume, unison, spread, width, filter mode (0 lowpass, 1 highpass, 2 bandpass, 3 notch, −1 none), cutoff, resonance, attack, decay, sustain, release, field 14 (a sample: its slot + 1, 0 none; a wave: a pulse's duty in percent, 0 reads as 50), sample flags (0 a wave; 1 a sample, +2 looped) |
| Modulator | 8 each | kind (0 lfo, 1 noise, 2 envelope, 3 velocity, 4 key, 5 bend, 6 pressure), lfo wave (as above), rate, depth, attack, decay, sustain, release |
| Route | 8 each | source, target kind (0 oscillator, 1 modulator), target index, param (oscillator: 0 detune, 1 volume, 2 cutoff, 3 resonance, 6 duty; modulator: 0 rate, 1 depth), unit (0 absolute, 1 cents, 2 percentage, 3 frequency, 4 steps), amount, 0, 0 |

Limits: 8 oscillators, 8 unison copies, 16 modulators, 32 routes, 80
notes at once. A patch past them, or with a route to a part that isn't
there, is refused (`synth_set_patch` returns 0).

## Samples

A sample oscillator plays a recording instead of its wave. The host loads
recordings into the synth's 64 sample slots with `synth_set_sample(slot,
data, len, rate)` (mono floats at their own rate; copied, so the host can
free its buffer) and names a slot in the oscillator's last two fields. A
recording plays at its own speed when the oscillator's frequency is c4
(261.63 Hz: the note's frequency times its octave and detune); other
notes speed it up or slow it down, which moves its length with its pitch,
as tape does. The host folds the sample's root note into detune (100 cents
per semitone the root is below c4) and cuts start and end into the data it
loads. Past the end it is silent, unless looped (from the end back to the
start). A sample oscillator whose slot is empty, or not loaded, is silent.

## Changing a patch while notes sound

Send the whole patch again. Notes already sounding keep what was read
when they started (waves, octaves, envelope times, unison count, filter
mode, lfo waves). The live values (detune, volume, cutoff, resonance,
spread, width, duty, rates, depths, amounts) glide to the new ones over about
20 ms, as a typed number does in the JS engine, when the new patch has the
same number of oscillators, modulators and routes; otherwise they jump.
`synth_set_param` moves one live value the same way.
