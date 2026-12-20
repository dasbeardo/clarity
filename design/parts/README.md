# Clarity Parts

**Can I hear one part of First Light in Daybreak and get back to where I was with one key or touch?** Try the same musical decision three ways. The study lives in its own page. It uses the Live editor's existing parser, instruments and audio engine. The four engine experiments are independent.

## Desktop is the primary instrument

The desktop study is built around reading and changing music while it plays. The left side is the receiving score, the middle is the comparison and the right side holds all six available parts. The same page adapts to touch. It has one transport, one set of choices, one undo history and one share format across layouts. The browser stores kept choices locally. To move between devices, share a copy.

**First minute on a keyboard.** Open [Tape](https://labs.bdsg.nl/clarity/parts/?view=tape), press Space and hold 1 for a phrase. Release to return to Lantern. Tap 1 to leave Tines playing. Hold C to compare it with the score. Press K to keep the new sound, then Z to undo. Try B followed by 3 on the chords. Choose **notes** and listen for what stayed behind.

| Key or gesture | Result |
| --- | --- |
| Space | Start or stop playback. A keyboard-focused button keeps its native activation. |
| 1–6 | Try the corresponding source in the selected scope. A tap latches. Holding longer than 320 ms returns to the previous choice on release. |
| A / B | Select the receiving melody or chords. These choose destinations. C is the comparison control. |
| C | Compare with the written score. Tap to switch sides or hold temporarily. |
| K / Z | Keep the audible trial or undo the last kept change. Cancel a pending trial before undoing. |
| Escape | Stop and silence playback. A dialog or active volume edit handles Escape first. |
| Drag | Pull a source strip onto either track. In Margin drag an excerpt to choose what travels. Selecting the target and clicking the source works without dragging. |

Follow the highlighted line in the left score. Change its underlined instrument or type a volume from 1 to 100. Press Enter or leave the volume field to preview. A changed instrument shows the old name crossed out. **Edit in Clarity** opens a complete copy of the audible arrangement, including any active trial. Use that editor for free-form writing. These views deliberately keep uncommitted edits separate from the editor document.

The small rolls on the right show the original patterns, including rest spacing and held chords. Their orange cursors identify the patterns currently supplying the notes. When only a sound changes the playhead stays on the original notes. In Dial, the dashed hand marks the receiving choice and the solid hand marks the source. Hovering never starts music.

## Phone and touch

In portrait, the two rolls are stacked so the comparison and the controls stay near one thumb. In a wide, short landscape viewport the rolls sit side by side, with scope and level directly below. Swipe across the upper Tape roll to browse sources and across the lower roll to switch the receiving track. The names give the same choices by tap. Vertical gestures remain available to scroll. Short screens may scroll to the remaining controls. A larger touch device can use the wide layout with no keyboard.

## Try all three views

1. Open [Tape](https://labs.bdsg.nl/clarity/parts/?view=tape). In a fresh browser, press **play**. If you've been here before, **reset study** restores the original arrangement and leaves your saved parts intact.
2. With **sound** selected, hold **try tines** over a phrase and release. Listen for the same melody on two instruments. The other track should carry on. A quick tap leaves the trial on. Hold **back to score** to hear the original underneath your thumb. Watch **score** and **trial** next to play.
3. Select **notes** and try again. This time Lantern plays the chords from Keys. **Both** brings the pitches and Tines together. Change the level. **Keep in score** remembers this take in the study. **Cancel** discards a trial. **Undo** goes back one kept change.
4. Switch to [Margin](https://labs.bdsg.nl/clarity/parts/?view=margin). Drag the instrument line onto a track, or tap the line and then its destination. Try moving just the step and notes. The short lines are excerpts. **Score** shows the complete text.
5. In [Dial](https://labs.bdsg.nl/clarity/parts/?view=dial), sweep the scale. Try **Haze** with **both** for a single note lasting 16 bars. In the other track, short notes continue independently. Try **solo** to hear the source in isolation. **Daybreak** restarts the arrangement.
6. **Save to parts** collects the source in the current scope. **Saved** also lets you collect the receiving track with its notes. **Share** offers the selected source or the two-track arrangement, including an active preview. **Score → edit in Clarity** opens an editable document using the normal Clarity share flow. Use **copy text** for a portable plain-text version.

## What moves

| Choice | Travels | Stays in Daybreak |
| --- | --- | --- |
| Sound | Instrument definition and its local oscillators, envelopes, filters, pan or voice settings | Pitches, rests, chords and timing |
| Notes | Step size, event order, pitch, chord, rest and duration | Instrument and its local settings |
| Both | Instrument plus the complete pattern | Destination name, level, tempo, master settings and room |

In every case the receiving track keeps its role and level. The level control lets you adjust the result before keeping it. A complete shared score carries both track levels. The two original instruments share one `dawn` variable. Swapping one out leaves the other connected. Swapping both out removes that control. Clarity's existing `instrument`, `track`, `step`, `note`, `rest`, `chord` and `for` syntax tells the whole story. A separate `part` keyword would add a second way to describe the same music.

**Daybreak is an original Clarity starter.** Its Lantern and Mist patches use Kalimba and Aurora from Jake Handy’s [h1 project for the M-VAVE FM-1](https://jakehandy.com/h1). The study needs those experimental voice assets for Daybreak. First Light’s Tines, Round, Reed and Haze use native Clarity oscillators. Clarity is by Nick Pyati. Parts is a study by Corey Bricker.

## Why these three

| View | Decision it tests | What to watch for |
| --- | --- | --- |
| Tape | Can you hear the difference while seeing both patterns? | The original stays in time. Ghost notes show which material would change. Can a player say which version is playing with a thumb covering the button? |
| Margin | Does a musician who writes scores want to take a line straight from the page? | Can they tell that picking up a step brings the complete phrase? Can they do it without dragging? |
| Dial | Does choosing by ear benefit from a continuous gesture? | Can a player stop on the sound they liked and get back to it? Are the six positions clear in notes mode? |

The integrated edition pairs Tape with the dial. The score stays visible during a preview, and a single transport keeps both versions in time. **Save part** stores a reusable copy. **Keep** writes the preview into the score.

The paper, section ink, type, wordmark and thin rules come from Clarity. In the default palette, yellow marks the borrowed material, blue the receiving score and dark ink the sounding notes. Text and the crossed-out instrument carry the change without relying on colour. **Ink** cycles four study palettes independently of the editor. There are no decorative meters. The paper rolls plot event positions and pitches, the needle points to a discrete choice, and the playhead comes from the audio clock.

### References that changed the controls

- The [OP-1 synthesizer guide](https://teenage.engineering/guides/op-1/original/synthesizer-mode) describes lifting a snapshot. This inspired taking a copy that remains usable when its source changes.
- The [OP–XY arrange guide](https://teenage.engineering/guides/op-xy/arrange) separates kinds of material you can copy. Clarity names the musical distinction in three everyday words, **sound**, **notes**, **both**.
- The [Ableton Note manual](https://www.ableton.com/en/note/manual/) describes auditioning presets as you browse. We wanted that immediacy inside the receiving song. [Live’s file and set guide](https://www.ableton.com/en/live-manual/12/managing-files-and-sets/) suggested offering a saved combination alongside a single part.
- [GarageBand for iPhone](https://support.apple.com/guide/garageband-iphone/save-custom-sounds-chs07932d159/ios) makes a custom sound available in other songs. In Clarity we keep the receiving room and tempo so one instrument cannot change the whole mix.
- [W3C’s guidance on dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) informed the two-tap equivalent in Margin. Tape works by tap alone as well as hold. Dial has an ordinary select and keyboard-operable range.

## Run and verify

Use a clean checkout of this branch with Node 22. With dependencies installed you can skip `npm ci`. From the repository root run

```sh
npm ci
npm test -- design/parts
npm run check
npm run dev -- --host 127.0.0.1
```

Visit `/design/parts/` on the local Vite server. For a phone use HTTPS. The study needs AudioWorklet and WebAssembly for the two h1 voices. The editor's new/classic engine preference is read on load. Append `?engine=classic` or `?engine=new` for a single visit. Playback starts only on a gesture. The page stops transport and calls panic when hidden.

The ordinary editor build excludes the study. To make an isolated static build for a `parts/` folder immediately below the editor, run

```sh
study=$(mktemp -d)
./node_modules/.bin/vite build design/parts --base ./ --outDir "$study/parts"
cp public/h1-LICENSE.txt "$study/parts/"
node scripts/check-voices.mjs "$study/parts"
cmp src/engine/dsp/worklet.js "$study"/parts/assets/worklet-*.js
```

The Labs favicon is at `/clarity/favicon.png`. The relative link to `../` expects an editor with Daybreak and the h1 voices. Vite development uses the site root instead. These commands create local files only.

### Browser checks

Use a clean, disposable Playwright session on a local Vite server. The browser check opens a test document and resets this study. It routes Web Audio through an analyser and a silent gain stage. The same function adapts to a 1366 × 768 keyboard viewport and a 390 × 844 touch viewport. Check both using the printed Vite port.

```sh
playwright-cli -s:parts open http://127.0.0.1:5173/design/parts/
playwright-cli -s:parts resize 1366 768
playwright-cli -s:parts run-code "$(cat design/parts/smoke.js)"
playwright-cli -s:parts close
```

Also check drag and click alternatives, loss of pointer capture, long key release, field entry, small landscape controls and changing viewport size during a held note. Do a separate listening pass on real hardware. Browser automation only verifies the signal path and state.

## Maintenance map

- `desk.js` projects both tracks and all six source strips from the shared state. It uses the same `textOf` writer as export and annotates the music with the current event. `desk.css` lays out the score and source list at 960 CSS pixels and above. Keep that breakpoint in sync with `desk.js`. The desktop score edits the instrument and volume only. The outer page owns preview, keeping and transfer.
- `parts.css` owns common controls, the compact stack and the two-column landscape layout for windows 650–959 pixels wide and at most 539 pixels tall. A breakpoint change must never reconstruct audio or start playback.

- `score.js` parses the two presets into six fixed choices, constructs the receiving tracks and writes native Clarity text. `score.test.js` checks the original layout, dependency removal, fragment validation and all 6⁴ sound and note arrangements at the level boundaries. The preview catalogue contains all six definitions. The exported score includes each used definition once.
- `player.js` uses the standard AudioEngine, Transport and LoopPlayer. One origin keeps tracks in phase. A trial shares that clock with the written take. For a level change the lane stays alive, applies a smoothed gain ratio to held voices and uses the new velocity at the next attack. h1 attack brightness remains a property of that strike. Recheck this adapter after changes to velocity curves, voice stealing or the voice gain node.
- `parts.js` owns source, target, scope, preview, comparison, undo and sharing. A tap latches, a press over 320 ms returns to the prior take. `draw.js` paints the rolls and calibrated dial. `index.html` and `parts.css` contain the three layouts.
- `clarity.parts.study.v1` stores the pair, up to 30 undo steps, 36 recent saved parts and the study palette in this browser. A preview is transient. Reset preserves the collection. If storage fails the current session can still play. There is no account or sync.
- The link grammar is `#part=0-0-48&scope=sound` or `#pair=0-4-79_5-5-42`. A triplet is sound index, note index and integer level 1–100. The index order is Tines, Round, Reed, Haze, Lantern, Mist. Treat order and musical meanings as stable for this version. An incoming part is a trial. A shared pair opens with the previous local pair available via undo. A fragment is consumed once. The normal editor uses its own `#doc=` encoder for the full text.

## Scope of the study

These are working comparisons on a fixed set of scores. They cannot yet collect arbitrary user text, resolve conflicting names across documents, reorder whole song sections or round-trip an edit from Clarity back into the study. Source solo is a separate listen at the source tempo using Daybreak’s room. The display normalizes each roll to its own time range. The Margin excerpts show the first event of each pattern. Transferring notes always takes the entire pattern.

For the next experiment, start with one selection in a real editor document. Identify referenced definitions and variables, show what will come with the selection and what stays behind, rename only conflicts, then insert one undoable text change. Verify the actual diff, preserved comments, equivalent playback and cross-document sharing. Keep the editor usable throughout.
