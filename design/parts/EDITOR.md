# Tape inside Clarity

This editor experiment grew out of the [standalone comparison](README.md). Nick Pyati’s Clarity editor, Daybreak, the sequencer and the piano are live in both layouts. The study has a separate working document. It starts silently.

The preferred placement is the inline strip. Tape temporarily takes the step ruler’s place. The panel remains available for comparison. The local [saved part prototype](SAVED-PART.md) adds one portable copy alongside the six dial stops. The hosted links below describe the earlier six-stop study.

## Five minutes with Daybreak

1. Start with [the resting editor](https://labs.bdsg.nl/clarity/parts/editor/). Look for **parts** beside **edit**. Closing it should leave the normal step ruler, the editor and the original keyboard controls exactly where you expect.
2. [Open the strip](https://labs.bdsg.nl/clarity/parts/editor/?view=strip). Press **play** and tap **tines** on the dial. On melody you should hear the same notes on a new instrument. Hold **original** for the two sounds back to back. Release to return to the preview.
3. Press **notes**. Lantern now plays the keys pattern from First Light. Choose **both** to hear those chords on Tines. The bass and melody stops are worth hearing too. Try dragging the needle or sliding sideways from the hub.
4. Choose **cancel**. Neither browsing nor comparison writes text. Switch to the chords track and repeat. **Keep** changes the text in one operation. Focus the editor and undo once. Ordinary edits end the current trial, including moving Dawn, since that writes a new variable value.
5. Compare [the controls layout](https://labs.bdsg.nl/clarity/parts/editor/?view=panel). On a wide screen it leaves the step ruler visible and moves the dial above Dawn. On phones and short windows it uses the strip with a solid action key. Both links resume the same study draft. [Explicitly reopen Daybreak](https://labs.bdsg.nl/clarity/parts/editor/?view=strip#starter=daybreak) to return to the starter.

The dial accepts arrow keys, Home and End. Space auditions. Enter keeps a ready preview. Shift on the dial or piano temporarily restores the written part. Escape cancels there. Typing in the editor retains the editor’s normal shortcuts. When stopped, audition plays one example attack. Play the loop to hear the actual timing, rests and relationship to the other track.

## What the ink means

Each dial position has a small index in Clarity’s existing palette. The needle and the source pattern take that ink. Yellow belongs to Lantern and blue to Mist in Daybreak. Tines, Round, Reed and Haze have green, red, pink and orange marks in this bank. These are temporary identifiers. Keep respects Clarity’s own section colors and writes no palette settings.

| Choice | What to look for | What Keep writes |
| --- | --- | --- |
| sound | A split dot and a changed instrument name. The original contour stays put. | The instrument assignment and a definition if needed. |
| notes | The borrowed shape, timing and ink. The instrument name stays put. | The events and step size. |
| both | The new name and the new contour together. | Both sets of changes as a single undo. |

The source and destination each span one complete pattern, which can have different lengths. The moving line belongs to the audible result. The written track miniatures and source lines stay anchored in the document. On a phone the selected track itself shows the result while browsing. Muting and changing tracks remain available. The status beside the transport flags sound links such as a patch that will no longer follow Dawn.

## Design references

- [Clarity’s sequencer study](https://labs.bdsg.nl/clarity/design/) and the live app set the typography, color, baseline rhythm and native text actions. The dial borrows its geometry from the earlier Parts comparison.
- [Teenage Engineering OP-1 tape](https://teenage.engineering/guides/op-1/original/tape-mode) informed keeping transport and audition available at the same time. The color next to the part tells you what the dial changes.
- [Braun T3, Dieter Rams and HfG Ulm](https://www.moma.org/collection/works/4134/) informed the scale, the wide spacing at each stop and the single pivot.
- [Orion CD player](https://www.behance.net/gallery/217486149/CD-player-Orion) suggested letting the recording supply the brightest area. [Jorge Paez’s RYTM](https://hypebeast.com/2023/12/jorge-paez-rytm-modern-record-player) suggested revealing controls in the place already occupied by the instrument.
- [Burmester 069](https://burmester.de/wp-content/uploads/2023/01/Burmester-Ref-069.pdf) informed the separation of small status information from direct controls.

For a first-use test, ask someone which lines Keep will change before they press it. Then have them recover the original without stopping the band and find another destination. The two layouts test whether keeping the ruler visible earns the space above Dawn. On a phone compare how quickly someone locates Keep with each treatment.

## Implementation map

| Files | Responsibility |
| --- | --- |
| `src/editor/part-choice.js` | Build the small bank, propose changes against a CodeMirror document, validate the resulting music in a private store. |
| `src/engine/loop-player.js` and `track-player.js` | Optionally compile a different pattern on the same downbeat, keep the written take running, expose preview position. No oscillator or effect changes. |
| `src/ui/instrument-audition.js` and `sequencer.js` | Share the sound picker’s preparation, cancellation and comparison, transport and one-step Keep. Refresh on track switch. Report audible notes while retaining written editor offsets. |
| `src/ui/tape.js` and `tape.css` | Present the dial and the two tapes. The phone reuses the selected track’s space. |
| `test/part-choice.test.js` | Two destinations × six sources × three scopes. Check no-ops, clock continuity, undo, comment retention and unsupported structures. |
| `vite.parts.config.js` | Isolate browser storage, base URL, preview metadata and robots directives. Use this config for the study build. |

The two optional player arguments default to the original behavior. Changes to the audition controller depend on both the UI and editor modules. For a port, run the tests against the target engine and check the audible take and cancel paths before enabling the entry point.

### Boundaries

- Four patterns come from First Light. Two Daybreak stops appear when the score defines Lantern and Mist. A same-named instrument uses its current local definition. Importing a missing First Light instrument adds an editable template. The dial bank is fixed. **Saved** opens one browser-local copy with its own import rules. Collections, rearrangement and individual-part links remain separate questions.
- Notes require a nonempty plain track. A song, named phrases or grouped chord changes allow sound trials only. No track level, tempo, master effect or unrelated instrument definition travels with the pattern. The preview uses the destination’s chord settings.
- Daybreak uses experimental Kalimba and Aurora voices from [Jake Handy’s h1](https://jakehandy.com/h1). Keep the accompanying MIT notice with those files.
- Isolation covers persisted Clarity settings and drafts on the shared Labs origin. Anyone with the link can open the study. Search exclusion is not access control.

### Reproduce locally

```sh
npm ci
npm run check
VITE_CLARITY_STARTER=daybreak npm run build -- --config vite.parts.config.js --outDir dist/clarity/parts/editor
node scripts/check-voices.mjs dist/clarity/parts/editor
python3 -m http.server 4413 --bind 127.0.0.1 --directory dist
```

Open `http://127.0.0.1:4413/clarity/parts/editor/?view=strip`. The unqualified build in `npm run check` is the normal project smoke test. Only the subdirectory produced with the study config is suitable for the isolated path. Confirm the headers and compare every other deployed file to the prior snapshot independently.
