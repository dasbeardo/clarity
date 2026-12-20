# How the combined edition fits together

[Clarity by Nick Pyati](https://github.com/npyati/clarity) · [Compare on Labs](https://labs.bdsg.nl/clarity/compare/) · [Music guide](guide.md)

This edition combines Wire, Parts and Fourths with [Nick’s Clarity at `3b18066`](https://github.com/npyati/clarity/commit/3b18066a94cb0b57297b1099484b14fbc4277e56). For individual fixes on that upstream revision, use `--v3` in the [selection guide](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks) or follow the [Claude Code instructions](https://github.com/dasbeardo/clarity/blob/cbx/clarity-picks/CLAUDE.md). The combined edition already includes those fixes.

The [Labs comparison](https://labs.bdsg.nl/clarity/compare/) keeps three snapshots fixed so two people can review the same behavior. **Nick’s Clarity** is `57c0094`, **Corey’s fork** is `39b6dac` and **Together** is `119b4da`. All three predate the latest Rust changes. See the [comparison source](https://github.com/dasbeardo/clarity/tree/cbx/clarity-compare/design/compare) for the exact revisions and listening test.

## Where to look

| Area | Behavior to preserve | Starting points |
| --- | --- | --- |
| Score | The text owns the instrument. Format keeps unknown lines. Component drops and learned controls write ordinary text. Variables declared on a note class can shadow a global variable. | [Format](../src/editor/format.js), [controller bindings](../src/ui/controller-bind.js), [control edits](../src/editor/control-edits.js) |
| Audio | Nick’s classic and Rust processors share the transport. The new oscillator unison, glide, pressure, combined chord keys and tempo units coexist with the fork’s note gates. The master’s optional limiter follows tremolo. | [Engine](../src/engine/engine.js), [voice](../src/engine/voice.js), [cross-feature tests](../test/voice-compatibility.test.js) |
| Input | The Controller drawing and Learn both write the score. A controller only releases its own MIDI notes. Two owners of one chord button keep it down until both release. | [Controller format](../src/controllers/README.md), [ownership](../src/ui/midi-keys.js), [pickup](../src/ui/midi-controls.js) |
| Instruments | Wire is an original plucked-string model. Separate voice families share the host, scheduling and effects. A note retains the instrument it started with through a chord change. | [Wire](../wire/README.md), [worklet host](../src/engine/worklet-family.js) |
| Parts | A preview leaves the text intact. Keep makes an undoable change. Save part holds one reusable copy in the current browser. Copy score makes a portable document. | [Tape](../design/parts/EDITOR.md), [saved part](../design/parts/SAVED-PART.md), [tests](../test/saved-part.test.js) |
| Playing | Fourths and the expanded piano use the selected instrument. Returning should preserve the selected lines. Hear Selection borrows the transport for a single complete range of events. | [Playing view](../src/ui/play-surface.js), [grid](../src/ui/fourths.js), [selection](../src/editor/selection-audition.js) |
| Drafts | The tab’s current name and score travel together. A failed switch leaves the current document editable. Save to File remains available without browser storage. | [Failure cases](draft-safety.md), [library](../src/instruments.js) |
| Recording | A single take backs the button and commands. Both Stop controls end the take before offering compressed audio or WAV. A separate PCM tap makes the WAV independent of the compressed encoder’s final chunk. | [Recorder](../src/ui/take-recorder.js), [PCM and WAV](../src/recording.js) |

> [!WARNING]
> **Experimental voices only.** Kalimba and Aurora use Jake Handy’s h1 work for the M-VAVE FM-1. Preserve the [MIT notice](../public/h1-LICENSE.txt) with those assets. Daybreak is an original Clarity starter. Wire, the input surfaces and the repair kit have no h1 dependency.

## What changed in the Rust engine

Nick added [band-limited oscillators](../dsp/src/oscillator.rs) and [Tone](../dsp/src/tone.rs) for the native engine. Tone processes one oscillator with its optional filter, envelope, tremolo and level in one pass. The web editor still uses the browser’s oscillators for ordinary voices. The [Rust filter](../dsp/src/filter.rs) now skips the saturation curve when its internal signal is below one tenth of the limit. That change also reaches the browser through WebAssembly.

When merging DSP changes, reconcile the Rust sources first. Regenerate [`kernel.wasm.js`](../src/engine/dsp/kernel.wasm.js) with `npm run build:dsp` using Rust’s `wasm32-unknown-unknown` target. Commit the generated file with its sources. Wire has a separate build, `npm run build:wire`.

The filter optimization changed the expected output in [the guard test](../test/dsp-guards.test.js). To check the reference, run its 256 seeded samples through Nick’s unmodified `3b18066` kernel and the rebuilt kernel at 48 kHz. Compare the filter and drive outputs separately, sample by sample. Both matched exactly. The new reference sum came from Nick’s kernel and the test tolerance stayed the same.

## Reproduce the checks

With Node 22 and the lockfile, run the following from the checkout root.

```sh
npm ci
npm run check
npm run build -- --config vite.unified.config.js
node scripts/check-voices.mjs
npm run preview -- --config vite.unified.config.js --host 127.0.0.1 --port 4863
```

The default build and the isolated build each replace `dist/`. The isolated build serves [the editor](http://127.0.0.1:4863/clarity/unified/) and its docs, uses a separate browser storage prefix and opens Wire on a fresh visit. Rust is needed only to rebuild a changed kernel.

1. Open **First Light · Wire**. Select the melody and enter Fourths. Hold C3, E3 and G3. Lift E3. Check the other two notes remain. Try two pads labelled F3 and release one at a time. Try a register change and the crossed speaker.
2. Return to the score and select the complete G4, rest and A4 events. **Hear 5 steps** should play the two attacks once. Check the selection and text afterwards. Open a different starter with text selected. The new document should start at a valid caret.
3. Preview a part, cancel and compare the text. Keep a choice, then undo it. Try Wire and Daybreak in both directions. The loop should continue through a sound change.
4. Verify the tray, Controller command, guide links and Docs on desktop. Check tablet tabs and open and dismiss the phone starter row. Repeat the [draft checks](draft-safety.md) on a disposable origin.
5. Record a short take in both formats. On hardware, check release timing, expressive control, interruptions, distortion at partial mix and tremolo at matched levels. Muted browser checks establish routing and state changes. They cannot judge feel or tone.

## Pulling future changes

Compare the next upstream revision to `3b18066` on a separate integration branch. Start with parser and engine behavior, then reconcile editor commands, storage, responsive rules and Help. Check for upstream equivalents before reapplying any repair. Rerun both builds and the tests above. Keep Nick’s engine and editor usable without a new voice loaded.
