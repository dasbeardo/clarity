# Wire

An original plucked-string voice for the Clarity fork. Wire has its own Rust source and Wasm binary. It shares Clarity’s note scheduling, gain, MIDI and effects. It has no samples, h1 dependencies or third-party DSP libraries.

## How to play it

Start with `voice wire` inside a named instrument. The defaults match the paired strings from the First Light study. Each control accepts 0–100. Try a low, sustained note and raise **damp** while it rings. Lowering your palm stops the vibrations. Lifting it leaves the string quiet until you play again.

| Sound | Point | Hardness | Damp | Pair |
| --- | ---: | ---: | ---: | ---: |
| Muted | 74 | 31 | 76 | 0 |
| Near the bridge | 13 | 78 | 48 | 14 |
| Paired | 41 | 68 | 8 | 86 |

- **Point** sets the next pluck position from bridge toward center. A mode receives little energy when you pick near one of its nodes.
- **Hardness** sets the next strike’s attack, brightness and stiffness. MIDI velocity shapes the strike as well as its level.
- **Damp** changes how quickly the string loses energy. Upper modes die faster. This changes held notes and sets the damping used when you release the key.
- **Pair** adds a slightly delayed, detuned string and widens the image. At zero the output is dual mono. The second string keeps vibrating so it can join a held note without starting a new attack.

The engine sums up to 32 decaying modes per string, three short body resonances and a brief burst of pick noise. Changing pitch rotates the stored vibration at a new rate. Upper modes fade near Nyquist. Turning Damp and Pair changes the sound smoothly over a 12 ms time constant. Point and Hardness are properties of the strike, so the renderer only samples them at note-on.

## Build and check

The app loads [the compiled module](../src/engine/wire/wire.wasm) when needed. Rebuild only after changing [wire.rs](wire.rs). From the repo root, with Rust and the `wasm32-unknown-unknown` target installed, run the following.

```sh
sh wire/build.sh
npm test -- test/wire-dsp.test.js
node wire/measure.mjs
```

The build uses `rustc` directly. Keep a source change with its regenerated binary. The [tests](../test/wire-dsp.test.js) exercise that exact Wasm, including reference samples from the three original offline settings at a live gain of 0.26, every control corner across six pitches and three rates, live controls, pitch, release and slot isolation. The [benchmark](measure.mjs) renders into memory under Node. Its timings omit the graph, worklets, effects and speakers. Check real-time performance on target devices separately.

## Host contract

[The processor](../src/engine/wire/wire-processor.js) shares one non-threaded Wasm instance and its fixed 320 KiB memory across active notes. The worklet owns 32 slot indices (0–31), including space for fading voices. The kernel never grows memory. Neither strike nor render allocates on the heap.

1. Call `strike(slot, sampleRate, midi, velocity, point, hardness, damp, pair, seed)` to replace the state of that slot. Velocity is a fraction from 0 to 1. The unsigned 32-bit seed gives deterministic variation between attacks.
2. Call `render(slot, frames, held, cents, damp, pair)` for 1–128 frames at a time. Split the call at gate boundaries. Pass 1 while held, 0 for natural release. Pitch bend is in cents. The controls use the same order and units as the strike.
3. The return value is a byte offset in `memory.buffer`. Copy the first `frames` floats from each plane. Left begins at the returned address and right begins **128 floats** later, including short blocks. Copy before rendering the next slot because all notes share the scratch output.
4. The host handles note fades, steals, end times and reusing the slot. No free call is needed.

## Playing in Clarity

Open **Wire** from **starters** to play one instrument. Select **First Light · Wire** for a four-bar trio at 100 bpm. Its three tracks use the same melody, chords and bass as the original First Light loop. The live score uses Clarity’s per-track levels and timing. The original offline studio sketch included note-by-note dynamics and slight chord spreads.

- Tap high on a piano key to play softly, low to play firmly. In **try**, slide across the lower ends of the white keys. In **write**, one touch adds one note. An external MIDI keyboard supplies velocity and bend. A computer key plays at full strength.
- Choose **+ muted** or **+ bridge** in the sound picker. Play while trying a patch, hold the original to compare, then cancel or keep. Keeping writes a regular instrument definition and track assignment as one undoable change.
- Each mark in the string drawing corresponds to a pitch class. The pick follows point, the curve follows hardness, damping narrows the spread and pair opens the colored lines. Moving a control redraws the print without extinguishing held notes.

A minimal score needs just the first two lines below. A named instrument owns the sound so different tracks can reuse it or have their own settings. The four optional lines are plain numbers, variables or expressions. Keeping them inside the voice gives each model an appropriate vocabulary. The label **point** means the position of the pluck. A lower value puts the pick closer to the bridge.

```text
instrument wire
  voice wire
    point 41
    hardness 68
    damp 8
    pair 86
```

A single slider can move two settings. This example turns a muted single string into an open pair. Map the variable to a knob with the existing MIDI learn control. The gesture changes the remaining energy of a held note. A string already damped to silence needs another strike.

```text
variable open = 72 [0, 100]

instrument silver
  voice wire
    damp 100 - open
    pair open
```

## Integration boundaries

[The shared loader](../src/engine/worklet-family.js) owns absolute gate times, asynchronous startup, cancellation and error recovery. Each family keeps its own download, registration and retry state. A Wire score works independently of the optional h1 ports. The h1 notice remains in builds that offer Kalimba and Aurora. Effects selection changes the master graph. Wire itself needs WebAssembly and AudioWorklet in a secure context, even with classic effects selected.

The engine budgets 24 Wire notes including booked attacks and releases. Eight more slots let outgoing notes finish a fade. A full bank prefers a silent comparison or a releasing Wire note. In an extreme burst the worklet can defer a strike while waiting for a free slot. If none is free after 25 ms it lets that strike pass. The model stops spending CPU on quiet releases while the graph retains downstream effects. The native release is bounded at 2.5 seconds.

For local development use `npm run dev` and open `/#starter=wire`. Run `npm run check` for the unit suite, normal production build and shipped binary checks. Use `npm run build:study` in a clean build directory for the isolated Labs variant, then `node scripts/check-voices.mjs`. Serve its output at `/clarity/wire/`. This variant keeps the main editor’s storage separate, uses `clarity.wire.*`, defaults to Wire on first visit and resumes the saved score thereafter. Explicit starter links retain Clarity’s normal save-and-switch behavior.

### Listening checks before treating this as finished

Try a fast repeated bass note, a wide sustained chord and a bend high on the keyboard. Compare dry with the room off, then in the trio. Try muting the strings while they ring. Test an actual phone for first tap, multi-finger response, interruptions, heat and latency, and listen on headphones and a small speaker. The automated tests do not establish those qualities.
