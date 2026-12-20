# One saved part in Tape

An extension to [Tape in the editor](EDITOR.md). Clarity is by Nick Pyati. Parts is a study by Corey Bricker. Daybreak is an original Clarity starter. Its experimental Kalimba and Aurora voices use Jake Handy’s h1 for the M-VAVE FM-1. Keep the existing h1 license with those assets.

## Try it

1. Open Daybreak in the study. Select two note lines in melody. Choose **parts → saved**. Verify the length, step, Lantern and Dawn before choosing **save part**. With a cursor alone, the whole selected track travels. A preview always leaves the written selection intact.
2. Use **copy score** or expand **score text**. The copy is a short Clarity document you can paste into a fresh editor. It contains the selected music and its sound. Source comments and other tracks stay private. Replacing the single saved part offers **undo replacement** while the dialog remains open.
3. In a different draft, try a copy of Daybreak with Dawn changed from 49 to 35. Select the receiving track and open **parts → saved**. Review the proposed names. Even though the Lantern lines match, the variable value differs. The imported voice needs its own Lantern2 and Dawn2. Other tracks keep following the existing Dawn.
4. Choose **try on** the receiving track. **Sound** brings the instrument and its dependencies. **Notes** takes only events and step size. **Both** does both. The top row names the source. The destination shows the proposed result. A split dot indicates a sound change. The borrowed contour indicates a pattern change.
5. Hold **original** to compare, then **cancel**. Check the text. Repeat and **keep**. Focus the score and undo once. Reload and reopen **saved**. Try the same copy on a second track and check that previously imported definitions are reused.

## What can travel

The selection covers complete event lines touched by the selection, excluding a following line reached only at its start. Capture needs plain notes or rests in one track with a named instrument. An inline chord on a note is fine. Named phrases, grouped changes and dependencies owned by another instrument cannot be transferred as a complete part. Existing restrictions on receiving notes still apply. A song can receive a sound alone.

The copy carries instrument-local components, voice settings, referenced variables and supported global modulators. The receiving score supplies its own tempo, levels, master processing and chord playback settings. This captures editable music, so a different room or control setting can change what you hear. There is no upload or account. Storage uses `clarity.parts.editor.saved-part.v1` in the isolated study and `clarity.saved-part.v1` in an ordinary development build. Only the copy survives a reload. Browser storage can be cleared or unavailable.

## Review and adoption

Keep the existing Tape baseline separate from this optional addition. The change needs the track picker, instrument preview and one-transaction Keep from that baseline. There are no new packages, language keywords, audio engine changes or deployment requirements.

| Review together | Responsibility |
| --- | --- |
| `src/editor/saved-part.js`, `src/editor/part-choice.js`, `test/saved-part.test.js` | Capture, rebuild a portable score, fit dependencies and prepare a private preview. This layer can be tested without enabling a UI. |
| `src/ui/saved-part.js`, `src/ui/tape.js`, `src/ui/tape.css` | One saved copy, explicit replacement, copy fallback, original and proposed names, return to dial. |
| `src/ui/sequencer.js`, `src/ui/instrument-audition.js` | Pass the current document and primary selection to Tape. Existing invalidation and undo paths remain authoritative. |

The importer reads the parser’s source map and resolved `parser.context.pending` entries. Check that internal interface when porting across parser revisions. Instruments have a separate namespace. Components and variables share a registry. Reuse requires matching code after reference mapping and comment removal. Formatting differences can produce a fresh copy. A prepared import belongs to one immutable editor document. Keep reparses the proposal before applying the edit. Never overwrite an existing definition to resolve a conflict.

## Local verification

Run `npm test -- test/saved-part.test.js test/part-choice.test.js`, then `npm test`. To check the isolated study with dependencies already installed, run the following in the Tape worktree.

```sh
VITE_CLARITY_STARTER=daybreak npm run dev -- --config vite.parts.config.js --host 127.0.0.1 --port 4417
```

Open [the local strip](http://127.0.0.1:4417/clarity/parts/editor/?view=strip) in a disposable browser profile. The study config omits the optional Claude dev plugin, so its local availability probe can return 404.

The local run passed 901 tests across 73 files. Muted Chromium checks covered two selected Daybreak notes, reload, a conflicting second draft, sound and notes separately and together, comparison, cancel, Keep, one undo, a second destination, replacement recovery, storage failure and reopening the copied score. Clipboard success was simulated and the selectable fallback was exercised. The fixed dial was checked during playback, including restoring the ruler and cancelling on a Dawn edit. The strip fit at 13 widths from 320 to 1366 CSS pixels. The alternative panel also returned to the dial.

Still unchecked are listening on speakers or headphones, physical touch devices, other browsers, alternate themes and the production bundle. The study currently uses its fixed Spray theme. The hosted study has not been updated.
