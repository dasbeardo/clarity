# Optional features

[Selection guide](../README.md) · [Fixes](../fixes/README.md) · [Complete app](../LIVE.md) · [Experimental voices](#experimental-voices) · [About h1 and the FM‑1](../H1.md)

Choose the name in the first column. The [picker](../pick.mjs) includes the dependencies in the middle column, including their own prerequisites. A dash means the file applies directly to Nick’s `fad9ae3`. Numbers count passing tests on the base plus that selection. Each of these selections also passed a production build.

| Patch | Needs | What it adds | Tests |
| --- | --- | --- | ---: |
| [engine-tests](engine-tests.patch) | — | Adds real worklet loading and a second Plain Lead strike after silence to the browser test page. Use with 01 and 11 for eight passing checks on each engine. | 650 |
| [track-audition](track-audition.patch) | — | Adds the playback API for preview, compare, cancel and keep. The picker UI lives in Live. | 658 |
| [beat-mutes](beat-mutes.patch) | `10`, `track-audition` | Tap a speaker twice to withdraw the change. Bring a held note back for the remainder of its gate. | 666 |
| [section-repeat](section-repeat.patch) | `14`, `beat-mutes` | Repeat adjacent rows that share a label and leave on the boundary. The written bars stay intact. | 674 |
| [held-keys](held-keys.patch) | — | Release one owner while another holds C4. The final release ends it. Includes pointer cancellation and Mac shortcut handling. | 659 |
| [compact-layout](compact-layout.patch) | — | Keeps the original keys, pages eight at a time and lifts number fields above the phone keyboard. The large piano is in Live. | 652 |
| [pickup](pickup.patch) | `08`, `09` | Keep the current value until the physical knob reaches it. Track positions independently for each input, channel and CC. | 679 |
| [midi-learn](midi-learn.patch) | `06`, `07`, `pickup` | Use existing oscillators. Capture an absolute CC, set or reverse each range, unlink or undo. The assignment stays in the text. | 712 |
| [emergency-stop](emergency-stop.patch) | — | Clear keys, pedal, playback and effect tails with the crossed speaker or double Escape. Resume from an interruption. | 658 |
| [recording](recording.patch) | — | Adds the record button, elapsed time and save tray. Keeps the native file type and never requests the microphone. | 658 |
| [wake-lock](wake-lock.patch) | `recording` | Coordinate playback and recording. Release the screen when both end and show a warning if the browser declines. | 663 |
| [music-guide](music-guide.patch) | `12` | Adds Help and command palette access, ten chapters, eight editable examples and a First Light listening map. Uses Nick’s existing sounds. | 666 |

## Experimental voices

> [!WARNING]
> **Only Kalimba and Aurora use third-party sound code** from [Jake Handy’s h1 firmware](../H1.md). Nick’s engine, all 16 fixes and the features above work without h1.

Corey Bricker created [**Daybreak** and its **dawn** control](https://github.com/dasbeardo/clarity/blob/57997ddccd1105722f6fd9c1d3ed5bcfcdf57449/src/presets.js#L72-L157) for Clarity. Both `h1-renderer` and `h1-daybreak` include the voices. The audition study uses Daybreak as its demo. The standalone `track-audition` patch works without h1.

| Patch | Needs | What it adds | Tests |
| --- | --- | --- | ---: |
| [h1-renderer](h1-renderer.patch) | — | Includes the worklet, checked-in WebAssembly, sources, rebuild steps, retry logic and Jake Handy’s MIT notice. No editor controls. | 666 |
| [h1-daybreak](h1-daybreak.patch) | — | Contains the renderer, voice syntax, controls, starter and load retry. Open Daybreak, press Play and move dawn. | 702 |
| [audition-study](audition-study.patch) | `h1-daybreak` | Adds a separate local design study at /design/audition/ with In place, Keys first and Hold. The regular editor stays unchanged. | 708 |

## A few useful combinations

Run these previews in the Clarity checkout. Use the [selection guide](../README.md#make-one-patch) to save a patch when you like what you see.

```sh
node ../clarity-picks/pick.mjs held-keys compact-layout
node ../clarity-picks/pick.mjs emergency-stop wake-lock
node ../clarity-picks/pick.mjs section-repeat
node ../clarity-picks/pick.mjs midi-learn
node ../clarity-picks/pick.mjs h1-daybreak
node ../clarity-picks/pick.mjs 01 11 engine-tests
```

- **Experimental voices.** Corey’s [FM‑1 experiment](../H1.md) uses two sounds from Jake Handy’s h1 firmware. Skip `h1-renderer`, `h1-daybreak` and `audition-study` to leave them out. `h1-daybreak` includes the renderer. If it is already installed, use [the editor-only upgrade](daybreak-after-h1.patch) directly. Both paths produced identical files. Keep the [source and rebuild notes](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/vendor/h1/README.md) and [MIT notice](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/public/h1-LICENSE.txt) together. The new voices need AudioWorklet and WebAssembly on HTTPS or localhost.
- **Control.** Start with `pickup` for handwritten CC mappings. `midi-learn` adds the panel, one-step undo and ranges. It works with ordinary oscillators. Try `variable sun = 50 [0, 100]` and set an oscillator’s volume to `sun`. Learn CC 74. Moving from 0 to 5 should leave 50 untouched. Cross the midpoint and continue to the end to reach 100.
- **Arrangement.** `section-repeat` pulls in 10, 14, track audition and beat mutes. The tools share a scheduler. Shortening an envelope must move the source stop too. Listen for a held note across the boundary, then leave the repeat in time.
- **Comparison.** A running `TrackPlayer` takes `previewInstrument(trackName, patch)`. Hold `compareInstrument(true)` for the original and use `false` to return. Finish with `cancelInstrument()` or `keepInstrument()`. When keeping, update the written assignment and queue the matching parsed score. The [integrated chooser](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/ui/instrument-audition.js) shows the UI side.
- **Learning.** `music-guide` covers the original app, including a listening map for First Light. [Live’s full guide](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/docs/guide.md) adds chapters for its voices and performance controls.
- **Listening tests.** Run `npm run dev` and visit `/test/playback.html?engine=new` and `/test/playback.html?engine=classic`. The test page renders in memory. With 01 and 11 each engine passed all eight checks in Chrome and WebKit. With the original processors or scheduler the page can deliberately expose failures.

## Shared files

Three pairs use different edits to the same code. The picker stops early for **Daybreak with MIDI Learn**, **Daybreak with track audition**, and **engine tests with track audition**. This includes indirect requests such as Daybreak with section repeat. For those combinations see [Live](../LIVE.md). Other selections can overlap on later branches too. Always inspect the generated diff and run the tests. Passing a context check only means the source lines match.
