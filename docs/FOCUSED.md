# Focused editor study

The `cbx/clarity-focused` branch starts at Unified `3f43a23`, which already includes Nick Pyati’s [Clarity at `3b18066`](https://github.com/npyati/clarity/commit/3b18066a94cb0b57297b1099484b14fbc4277e56). The [Labs comparison](https://labs.bdsg.nl/clarity/compare/) is still a set of three earlier snapshots. Use [the integration notes](UNIFIED.md) for the engine, draft recovery and the original fork features.

This checkpoint preserves the editor and audio from `5edb560`. Nick’s later [Rust synth and palette updates through `ce25657`](https://github.com/npyati/clarity/compare/3b18066a94cb0b57297b1099484b14fbc4277e56...ce256572f9976a2b2e0762773132c16c4533c8b8) are separate. Test those changes on a fresh integration branch before drawing conclusions about the newer engine.

## Play it locally

For a separate checkout, run `git clone --branch cbx/clarity-focused https://github.com/dasbeardo/clarity.git clarity-focused` and `cd clarity-focused`. Run the following commands from the checkout root. Each build replaces `dist/`. Build the focused version last.

```sh
npm ci
npm run check
npm run build -- --config vite.unified.config.js --mode focused
node scripts/check-voices.mjs
npm run preview -- --config vite.unified.config.js --mode focused --host 127.0.0.1 --port 4891 --strictPort
```

- [Open the editor](http://127.0.0.1:4891/clarity/focused/). On a fresh visit Nick’s starting instrument is in the editor. It has chord shortcuts and oscillator controls. This preview uses `clarity.focused.` for browser storage, including drafts, preferences and the saved part. On return the editor resumes its own draft.
- [Play First Light with Wire](http://127.0.0.1:4891/clarity/focused/#starter=first+light+%C2%B7+wire). Select **melody**, choose another sound and hold the original to compare. **Keep** writes the change to the score. The grid by the keyboard opens the larger piano or [Fourths](http://127.0.0.1:4891/clarity/focused/?view=fourths#starter=first+light+%C2%B7+wire).
- Pick **parts…** in a track’s sound menu or run **Browse Parts**. The dial and **saved** appear together. Preview a different riff, cancel and check the text. Reopen, keep a change and undo once. The selection must survive opening the dial so you can save just the selected events.
- [Open Daybreak](http://127.0.0.1:4891/clarity/focused/#starter=daybreak) or search **commands** for **Daybreak**. Save the melody in Parts. Open First Light · Wire, choose **melody**, then **parts… → saved → try on melody**. The score still uses Wire while you preview. After **Keep**, both experimental voice choices appear. Undo restores the old menu and score.

> [!WARNING]
> **Experimental voices only.** Daybreak is an original Clarity starter. The Kalimba and Aurora voices use Jake Handy’s h1 firmware work for the M-VAVE FM-1. Keep the [MIT notice](../public/h1-LICENSE.txt) with those assets. This study changes when the voices appear. The renderer and full score syntax remain available to existing links, files and saved parts.

## What to take

Each row describes one commit on this branch. The clock fix is the only one tested as a standalone patch on Nick’s original app. The other rows target Unified and rely on systems that fork already has.

| Commit | Change | What to check |
| --- | --- | --- |
| `2c43cc1` | Show the timer and Stop immediately when recording starts over an earlier notification. | Open a starter and immediately start recording. A later save message can still appear briefly. Only [status](../src/ui/status.js) and [its regression test](../test/topbar-status.test.js) change. |
| `6ae41c4` | Both Stop controls end the same take. Either export or both can be saved from one row. | Leave the loop running and stop capture. Protect an unsaved take. Test square, timer, full-screen square and direct download commands. The browser must support MediaRecorder to start. See [recorder tests](../test/take-recorder.test.js). |
| `609532d` | Put Daybreak in Commands and keep new Kalimba and Aurora choices specific to scores using h1. | Check names, pasted text and Keep followed by undo. [Voice choices](../test/voice-choices.test.js) covers a real part transfer. If using the old Parts layout, **parts** is still next to **edit**. |
| `f8975b5` | Move Parts off the resting toolbar. | The menu action must never appear among playable sounds or consume an audition arrow step. Keep auto-reopening on track changes separate from explicit focus. |
| `23983eb` | Fold phone starters above the editor. Keep Claude available in Commands when it leaves the top bar. | Show and close the list, rotate through tablet width and try a failed draft switch. Never mark a refused starter current. |
| `3a7644f` | Keep Docs, syntax and the Music guide near the top of Help. | Open Help on Fourths, Parts, selected events and Wire. Only the most relevant shortcut appears. The full guide is always available. |

For the whole experience, use this branch in order. For a single change, work on a clean local experiment based on the matching revision. Review the selected diff first. Some neighboring controls share lines of surrounding code, so the normal three lines of patch context can require the preceding commit. The isolated checks on `3f43a23` used one line of context. This example takes just Parts from this branch’s history.

```sh
git diff -U1 f8975b5^ f8975b5
git diff -U1 f8975b5^ f8975b5 | git apply --check
git diff -U1 f8975b5^ f8975b5 | git apply
git diff --check
npm run check
```

On Nick’s `3b18066` the clock change works with ordinary patch context. Use `git show 2c43cc1 | git apply --check` to check that exact base. If the target has moved, inspect his current implementation and repeat the behavior checks before porting anything.

## Boundaries and verification

The text editor, engine choice, DSP, keyboard, Controller drawing, direct MIDI Learn, pickup, selection player and storage format retain the combined edition’s behavior. The build mode selects the seed, storage prefix and URL. The interface changes belong to this branch in every build mode.

All 1,223 tests passed together. The normal, Unified and Focused production builds passed the voice asset checks. Each of the six commits above also passed `npm run check` separately on an archive of `3f43a23`. On a separate archive of Nick’s `3b18066`, the clock fix passed 824 tests and a production build.

Muted Chrome and touch WebKit checks covered chord release, overlapping pads, selection playback, score edits, starter switching, dial focus, saved part transfer, undo, contextual Help, recording, both export types and draft recovery. Browser checks use disposable profiles. Never simulate storage failures in a musician’s real library.

For listening, compare the same phrase at matched level with both engines. Check drive and tremolo at partial mix, then play it with a real controller. For phone testing, verify a downloaded take in Files and return to the editor after an interruption. A simulated touch viewport cannot settle how the instrument feels or sounds on hardware.
