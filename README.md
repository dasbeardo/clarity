# Clarity · choose a change

Clarity by **Nick Pyati** · Contributions by **Corey Bricker** · Tested on [Nick’s `57c0094`](https://github.com/npyati/clarity/commit/57c009492eeea657caf396df516a4637cc67e72d)

**Start with [drafts](v2/patches/drafts.patch).** If the browser runs out of storage while you open a starter, your edits should stay on screen. If the open fails, your filename and the selected starter should stay put too. This repair stands alone.

[Download the kit](https://github.com/dasbeardo/clarity/archive/refs/heads/cbx/clarity-picks.zip) · [Tests and merge notes](v2/README.md) · [Claude Code instructions](CLAUDE.md) · [Machine-readable catalog](v2/catalog.json)

## Fixes

Pick any row. The first link opens a patch against the tested base. Some choices touch the same source or compiled audio file. The [picker](#make-one-patch) handles that overlap.

| Editing and saving | What to check |
| --- | --- |
| [drafts](v2/patches/drafts.patch) | Protect named and unnamed edits, Go Back, file imports, share links and Reset when storage is full or blocked. [Recovery checks](https://github.com/dasbeardo/clarity/blob/65f3cfa1dcafa559da134fff7c86f818822cc0c7/docs/draft-safety.md) |
| [caret](v2/patches/caret.patch) | Select a few words, then switch scores. The new score should open with a valid cursor at its start. |
| [tray](v2/patches/tray.patch) | Remove a stray merge separator that invalidates the layout rule for the component tray. |

| Sound and playback | What to check |
| --- | --- |
| [defaults](v2/patches/defaults.patch) | Delete a filter frequency or delay feedback line while playing. The sound should return to its default as it does on a fresh load. |
| [tails](v2/patches/tails.patch) | Let filter and drive audio decay through a gap. A retired stereo channel should stay quiet when it returns. |
| [guards](v2/patches/guards.patch) | Keep an invalid sample or failed block from silencing the next notes. The Rust sources and matching WebAssembly travel together. |

| Listen before adopting | What changes |
| --- | --- |
| [room](v2/patches/room.patch) | Preserve the reverb modulation range at 176.4 and 192 kHz. |
| [drive](v2/patches/drive.patch) | Align the clean and distorted paths at partial mix to reduce cancellation. |
| [tremolo](v2/patches/tremolo.patch) | Put the existing optional limiter after tremolo so the modulation cannot boost peaks past it. |

The [repairs branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs-v2) contains all nine as individual commits. All nine work with Clarity’s own instruments. No additional voices, dependencies or changes to the score language are required. Nick’s recent changes already keep the processors alive through rests and bound the tested expressions. We left those earlier patches out.

## With Claude Code

Copy this from the Clarity checkout and add your chosen IDs.

> Review Corey Bricker’s Clarity kit at https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks. Read README.md, CLAUDE.md and v2/catalog.json on that branch. Compare my checkout with Nick’s 57c0094. Identify equivalent fixes already present, explain any overlap and show me what you recommend before editing. Keep the kit outside my app. Start with drafts and caret.

## Make one patch

Use Node 22 and recent Git. Work on a clean local experiment. From the Clarity checkout, put the kit beside it.

```sh
git clone --depth 1 --single-branch --branch cbx/clarity-picks https://github.com/dasbeardo/clarity.git ../clarity-picks
node ../clarity-picks/pick.mjs --v2 --plan drafts caret
node ../clarity-picks/pick.mjs --v2 drafts caret
```

The plan works on any revision. The preview uses a temporary index against committed `HEAD` and requires the tested base. On a newer version, review the relevant tests and port only the behavior still missing. For a matching base, these commands save and inspect one patch.

```sh
node ../clarity-picks/pick.mjs --v2 drafts caret --out ../score-safety.patch
git apply --stat ../score-safety.patch
git apply --check --whitespace=error ../score-safety.patch
```

After review, apply it with `git apply ../score-safety.patch`. With the lockfile dependencies installed, run `npm test` and `npm run build`. Use [the checks for each repair](v2/README.md), especially for changes to Rust.

## Features

[Unified](https://github.com/dasbeardo/clarity/tree/cbx/clarity-unified) combines Nick’s December changes and the playable experiments. [Code map and rehearsal](https://github.com/dasbeardo/clarity/blob/119b4da196542f80ff96c760a1c30971f93899fc/docs/UNIFIED.md) · [Earlier playable checkpoint](https://github.com/dasbeardo/clarity/tree/39b6dac2be05f57140c3dcadd9b7da4e12671076)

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

## Earlier selections

The [original 16 fixes](fixes/README.md), [feature patches](features/README.md) and [Live](LIVE.md) target `fad9ae3`, before the Rust engine. The [earlier guide](EARLIER.md) preserves the original numbers, links and picker commands. Use one edition at a time.
