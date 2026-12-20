# Nine independent repairs for `57c0094`

This edition stays available for Clarity at `57c0094`. On `3b18066`, use [v3](../v3/README.md) for a matching Rust kernel. The [interactive comparison](https://labs.bdsg.nl/clarity/compare/) still uses the earlier snapshots.

[Selection guide](../README.md) · [Catalog](catalog.json) · [Claude Code](../CLAUDE.md) · [Repairs source](https://github.com/dasbeardo/clarity/tree/5192cc44d54ab08e8b3fa3d0cd3d97e3ce9796b1)

The [tested base](https://github.com/npyati/clarity/commit/57c009492eeea657caf396df516a4637cc67e72d) passed 816 tests before changes. Each patch below was tried alone on that revision. Counts include the original suite. Every standalone production build completed. The complete repair set passed **862 tests across 52 files** and the production build. The separate [combined instrument](https://github.com/dasbeardo/clarity/tree/119b4da196542f80ff96c760a1c30971f93899fc) passed **1,199 tests across 92 files**.

## Choose by symptom

| Patch against the base | Review the commit | Tests alone | What changed and how to check |
| --- | --- | ---: | --- |
| [drafts](patches/drafts.patch) | [65f3cfa](https://github.com/dasbeardo/clarity/commit/65f3cfa1dcafa559da134fff7c86f818822cc0c7) | 824 | The old switch ignored a failed named save. A failed import could also rename the score still on screen. The tab now pairs its current name with the draft text. A failed switch leaves the editor usable. [Storage checks](https://github.com/dasbeardo/clarity/blob/65f3cfa1dcafa559da134fff7c86f818822cc0c7/docs/draft-safety.md) |
| [caret](patches/caret.patch) | [5192cc4](https://github.com/dasbeardo/clarity/commit/5192cc44d54ab08e8b3fa3d0cd3d97e3ce9796b1) | 816 | A selection inside a replaced score could map backwards from the new length to zero. Select part of a line and open a longer starter. Check both selection ends are zero and typing works. |
| [tray](patches/tray.patch) | [94406dd](https://github.com/dasbeardo/clarity/commit/94406dd9d49a1b66b59f7e4957238c7c9212deef) | 816 | A bare merge separator before `.component-tray` invalidated its rule. Confirm the CSS syntax warning disappears and the component choices use flex layout. |
| [defaults](patches/defaults.patch) | [7a7b192](https://github.com/dasbeardo/clarity/commit/7a7b1929d0eecf5d3f9888457720b979619657b9) | 818 | On both engines, deleting `frequency 150` and `feedback 75` left those values playing. Check the same live processors now return to 20 kHz and 35% feedback. An unresolved reference remains distinct from an omitted line. |
| [tails](patches/tails.patch) | [4001d85](https://github.com/dasbeardo/clarity/commit/4001d85215079c4c4ef2e13af5c94038bb665743) | 821 | Disconnect the input just after an impulse. After two seconds, reconnect silence. The filter and drive should have drained. Check a retired right channel stays quiet and a mono signal still reaches its panner as mono. |
| [guards](patches/guards.patch) | [16db4a2](https://github.com/dasbeardo/clarity/commit/16db4a2b93552537a147eb32ae3166d5c84ba026) | 839 | A deliberately invalid sample affected all 480 subsequent filter samples in a probe. Verify clean samples recover and a thrown processing block emits silence, reports once and can play the next note. |
| [room](patches/room.patch) | [6ee3a0b](https://github.com/dasbeardo/clarity/commit/6ee3a0bb3fcad99a6508c469ad7d8481cc8264c1) | 818 | At 176.4 and 192 kHz, move modulation through its full range. Early reflections should stay consistent. The delay buffer now accommodates the full swing. |
| [drive](patches/drive.patch) | [7741595](https://github.com/dasbeardo/clarity/commit/7741595e4c7c165c9c1d6c7020f83855c7e1851e) | 819 | The new drive adds 11 sample frames. Match the dry path to it. Compare a quiet tone around 2.18 kHz at 48 kHz and half mix. The classic path keeps its existing timing. |
| [tremolo](patches/tremolo.patch) | [0b7d111](https://github.com/dasbeardo/clarity/commit/0b7d111c6da07fb17b2da7f96b8fdf394c7b2c06) | 817 | With the limiter on, master volume modulation now enters it before output. Check peaks and note level across an effect change. No new limiter or added lookahead. |

## Combining changes

All **511 nonempty selections** passed assembly and `git apply --check --whitespace=error` against `57c0094`. Selecting all nine produced a byte-for-byte match with the Git diff from the base to the repairs tip. The automated suite and production builds ran on each individual repair and the full set. Intermediate combinations received patch checks only.

The linear commits show the work in sequence. The picker uses a different patch when the earlier choice changes the surrounding lines or the Rust binary.

| Requested together | How the picker keeps the changes separate |
| --- | --- |
| `tails guards` | [Recovery while tails drain](patches/guards-after-tails.patch) also covers a failure during a tail. |
| `guards room` | [Room after guards](patches/room-after-guards.patch) preserves the guards in the compiled kernel. |
| `tails drive` | [Drive after tails](patches/drive-after-tails.patch) keeps the channel layout. |
| `tails tremolo` | [Tremolo after tails](patches/tremolo-after-tails.patch) keeps the adjusted master routing. |

The Rust builds for each individual kernel change and the combined changes reproduced their bundled assets. If a newer Clarity has changed the Rust sources, port those source edits and regenerate the kernel. Never pick a binary based solely on its timestamp.

## What still needs human judgment

Muted Chrome and touch WebKit exercised the integrated instrument. A separate phone-sized Chrome run checked draft protection on the repairs build with full and blocked storage simulated. These checks do not replace listening through headphones, testing a physical controller or using a real phone. Prioritize a level-matched comparison of **drive**, **room** and **tremolo** before choosing those three.
