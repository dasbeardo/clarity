# Clarity · choose a change

Clarity by **Nick Pyati** · Contributions by **Corey Bricker**

**[Try the comparison on Labs](https://labs.bdsg.nl/clarity/compare/)** · [Choose a repair](#fixes) · [Give Claude a starting point](#with-claude-code) · [Explore the instruments](#features)

## Compare first

Try [changing a track’s sound](https://labs.bdsg.nl/clarity/compare/#swap) in First Light. On **horizon**, choose **tines** from the **haze** menu. Should that edit the score immediately, or should you hear it first and decide whether to keep it?

[Phone keys](https://labs.bdsg.nl/clarity/compare/#keys) · [MIDI mapping](https://labs.bdsg.nl/clarity/compare/#mapping) · [Recording](https://labs.bdsg.nl/clarity/compare/#record) · [Help](https://labs.bdsg.nl/clarity/compare/#help) · [Draft safety](https://labs.bdsg.nl/clarity/compare/#drafts) · [Drive listening test](https://labs.bdsg.nl/clarity/compare/#drive)

The trials use temporary scores. Switching versions discards trial edits. Make your picks independently, then use **Review → copy review link** to compare answers side by side. **Copy link** shares just the topic. Notes stay in your browser unless you use **copy summary with notes**.

The [comparison source](https://github.com/dasbeardo/clarity/tree/cbx/clarity-compare/design/compare) pins Nick’s Clarity at `57c0094`, Corey’s fork at `39b6dac` and Together at `119b4da`. The patches below target [Nick’s newer `3b18066`](https://github.com/npyati/clarity/commit/3b18066a94cb0b57297b1099484b14fbc4277e56). Use this guide for patches on that revision. The links inside the trials correspond to the older snapshots.

## Fixes

**I’d start with [drafts](v3/patches/drafts.patch).** Try the [full-storage example](https://labs.bdsg.nl/clarity/compare/#drafts). Bells was saved at volume 12, then edited to 38. If the browser can’t keep the edit when you open Dusk, the score should stay open at 38 with a way to save it to a file.

[Download the kit](https://github.com/dasbeardo/clarity/archive/refs/heads/cbx/clarity-picks.zip) · [Tests and merge notes](v3/README.md) · [Claude Code instructions](CLAUDE.md) · [Machine-readable catalog](v3/catalog.json)

Each row opens a standalone patch. To combine choices, [make one patch](#make-one-patch) so the shared files fit together.

| Editing and saving | What to check |
| --- | --- |
| [drafts](v3/patches/drafts.patch) | Preserve named and unnamed edits through failed switches, Go Back, imports, share links and Reset. [Recovery checks](https://github.com/dasbeardo/clarity/blob/cbx/clarity-repairs-v2/docs/draft-safety.md) |
| [caret](v3/patches/caret.patch) | Select a few words, then switch scores. The new score should open with a valid cursor at its start. |
| [tray](v3/patches/tray.patch) | Remove a stray merge separator that invalidates the layout rule for the component tray. |

| Sound and playback | What to check |
| --- | --- |
| [defaults](v3/patches/defaults.patch) | Delete a filter frequency or delay feedback line while playing. The sound should return to its default as it does on a fresh load. |
| [tails](v3/patches/tails.patch) | Let filter and drive audio decay through a gap. A retired stereo channel should stay quiet when it returns. |
| [guards](v3/patches/guards.patch) | Keep an invalid sample or failed block from silencing the next notes. The Rust sources and matching WebAssembly travel together. |

| Listen before adopting | What changes |
| --- | --- |
| [room](v3/patches/room.patch) | Preserve the reverb modulation range at 176.4 and 192 kHz. |
| [drive](v3/patches/drive.patch) | Align the clean and distorted paths at partial mix to reduce cancellation. [Hear the attack of the first high A](https://labs.bdsg.nl/clarity/compare/#drive). |
| [tremolo](v3/patches/tremolo.patch) | Put the existing optional limiter after tremolo so the modulation cannot boost peaks past it. |

The [repairs branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs-v2) combines all nine with Nick’s latest Rust changes. Its branch name stayed the same across the update. **Use the v3 picker for individual repairs on `3b18066`**, especially `guards` and `room`, which include the rebuilt kernel. All nine work with Clarity’s own instruments and existing score language.

## With Claude Code

Paste this into Claude Code in your Clarity checkout. Replace the last two IDs with your picks.

> Review Corey Bricker’s Clarity kit at https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks. Read README.md and CLAUDE.md on that branch. Check my HEAD and select the matching catalog. The comparison at https://labs.bdsg.nl/clarity/compare/ shows the earlier snapshots. Check my current code for equivalent fixes and explain any overlap before editing. Keep the kit outside the app. Start with drafts and caret.

## Make one patch

Use Node 22 and recent Git. From a clean experimental checkout of Clarity, put the kit beside it and check the revision.

```sh
git rev-parse HEAD
git clone --depth 1 --single-branch --branch cbx/clarity-picks https://github.com/dasbeardo/clarity.git ../clarity-picks
node ../clarity-picks/pick.mjs --v3 --plan drafts caret
```

The plan works on any revision. On `3b18066`, preview the edits against committed `HEAD` using a temporary Git index. Then write and check one patch.

```sh
node ../clarity-picks/pick.mjs --v3 drafts caret
node ../clarity-picks/pick.mjs --v3 drafts caret --out ../score-safety.patch
git apply --stat ../score-safety.patch
git apply --check --whitespace=error ../score-safety.patch
```

After review, apply it with `git apply ../score-safety.patch`. With the lockfile dependencies installed, run `npm test` and `npm run build`. Use [the checks for each repair](v3/README.md). On a different revision, check [earlier editions](#earlier-editions) or use the plan to port only the behavior still missing.

## Features

[Unified](https://github.com/dasbeardo/clarity/tree/cbx/clarity-unified) combines Nick’s editor and engine with the playable experiments. Nick’s `3b18066` update optimizes the filter and adds band-limited oscillators and a complete oscillator voice to the Rust crate for native use. The web app still uses the browser’s oscillators for those sounds. [Code map and rehearsal](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/docs/UNIFIED.md)

| Try | What’s included |
| --- | --- |
| [Wire](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/wire/README.md) | An original plucked-string instrument. Play First Light · Wire and adjust damp while a note rings. |
| [Parts](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/design/parts/SAVED-PART.md) | Turn the Tape dial to preview sounds, notes or both. Keep writes an edit. Save part keeps one reusable copy. Copy score takes it to another editor. |
| [Fourths and Hear Selection](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/docs/guide.md) | Play a grid or an expanded piano, then return to the score. Select complete events on one track to hear them once. |
| [Live controls](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/docs/voices/performance.md) | Learn a controller, pick up a value smoothly, compare tracks and record a take. |

## Experimental voices

> [!WARNING]
> **Only Kalimba and Aurora use Jake Handy’s [h1 firmware for the M-VAVE FM-1](H1.md).** These two ports are experimental. The nine repairs, Wire, Fourths and Parts work independently of h1. Preserve the [MIT notice](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/public/h1-LICENSE.txt) with the ported code.

Daybreak is an original Clarity starter. Its score and the **dawn** control use those two voices. The [h1 notes](H1.md) explain where the sounds came from and what the FM-1 community builds.

## Earlier editions

- On `57c0094`, use [v2](v2/README.md) with `--v2`. The nine IDs are the same. The compiled audio files differ.
- On `fad9ae3`, use the [original guide](EARLIER.md) for the [16 fixes](fixes/README.md), [feature patches](features/README.md) and [Live](LIVE.md) from before the Rust engine.

Choose one edition for the target revision.
