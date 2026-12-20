# Nine independent repairs for `3b18066`

[Guide](../README.md) · [Claude Code](../CLAUDE.md) · [Catalog](catalog.json) · [Interactive comparison](https://labs.bdsg.nl/clarity/compare/)

Use `--v3` from a clean checkout of [Nick Pyati’s Clarity at `3b18066`](https://github.com/npyati/clarity/commit/3b18066a94cb0b57297b1099484b14fbc4277e56). On `57c0094` use the [previous edition](../v2/README.md). If your revision differs, use the plan command first and check whether the issue still exists.

The [repair branch](https://github.com/dasbeardo/clarity/tree/efd6230c9248550614cdd857c2daef3ea28a542c) includes all nine changes plus Nick’s update. Its GitHub branch name still ends in `-v2`. The edition flag identifies the **upstream revision**. For individual fixes use the patch links below. The original commits in the catalog document their history on the earlier base.

[Compare draft recovery](https://labs.bdsg.nl/clarity/compare/#drafts) or [listen to the drive example](https://labs.bdsg.nl/clarity/compare/#drive). These are fixed earlier snapshots. The comparison page’s patch links match those snapshots. Use this edition’s patches for the new Rust engine.

## Choose by symptom

| Standalone patch | Tests passed | What changed and how to check |
| --- | ---: | --- |
| [drafts](patches/drafts.patch) | 831 | The old switch ignored a failed named save. A failed import could also rename the score still on screen. The tab now pairs its current name with the draft text. A failed switch leaves the editor usable. [Storage checks](https://github.com/dasbeardo/clarity/blob/efd6230c9248550614cdd857c2daef3ea28a542c/docs/draft-safety.md) |
| [caret](patches/caret.patch) | 823 | A selection inside a replaced score could map backwards from the new length to zero. Select part of a line and open a longer starter. Check both selection ends are zero and typing works. |
| [tray](patches/tray.patch) | 823 | A bare merge separator before `.component-tray` invalidated its rule. Confirm the CSS syntax warning disappears and the component choices use flex layout. |
| [defaults](patches/defaults.patch) | 825 | On both engines, deleting `frequency 150` and `feedback 75` left those values playing. Check the same live processors now return to 20 kHz and 35% feedback. An unresolved reference remains distinct from an omitted line. |
| [tails](patches/tails.patch) | 828 | Disconnect the input just after an impulse. After two seconds, reconnect silence. The filter and drive should have drained. Check a retired right channel stays quiet and a mono signal still reaches its panner as mono. |
| [guards](patches/guards.patch) | 846 | A deliberately invalid sample affected all 480 subsequent filter samples in a probe. Verify clean samples recover and a thrown processing block emits silence, reports once and can play the next note. |
| [room](patches/room.patch) | 825 | At 176.4 and 192 kHz, move modulation through its full range. Early reflections should stay consistent. The delay buffer now accommodates the full swing. |
| [drive](patches/drive.patch) | 826 | The new drive adds 11 sample frames. Match the dry path to it. Compare a quiet tone around 2.18 kHz at 48 kHz and half mix. The classic path keeps its existing timing. |
| [tremolo](patches/tremolo.patch) | 824 | With the limiter on, master volume modulation now enters it before output. Check peaks and note level across an effect change. No new limiter or added lookahead. |

## Combining changes

From the target Clarity root, with the kit in a sibling directory, run these commands to review two repairs.

```sh
node ../clarity-picks/pick.mjs --v3 --plan drafts caret
node ../clarity-picks/pick.mjs --v3 drafts caret --out ../selected.patch
git apply --check --whitespace=error ../selected.patch
```

The plan lists dependencies and alternatives. The preview and output commands check the exact upstream commit, work in a temporary index and leave your score and checkout unchanged. `repairs` selects all nine. Each alternative below includes only the named repair with context for the earlier selection.

| Requested together | How the picker keeps the changes separate |
| --- | --- |
| `tails guards` | [Recovery while tails drain](patches/guards-after-tails.patch) also covers a failure during a tail. |
| `guards room` | [Room after guards](patches/room-after-guards.patch) preserves the guards in the compiled kernel. |
| `tails drive` | [Drive after tails](patches/drive-after-tails.patch) keeps the channel layout. |
| `tails tremolo` | [Tremolo after tails](patches/tremolo-after-tails.patch) keeps the adjusted master routing. |

## Rust and WebAssembly

Nick added oscillators and Tone for native use and optimized the filter at low levels. The browser still uses its own oscillators for ordinary voices. The new filter changes the signal used by the guard regression test. We ran the 256 seeded inputs in [the test](https://github.com/dasbeardo/clarity/blob/efd6230c9248550614cdd857c2daef3ea28a542c/test/dsp-guards.test.js) through the unmodified `3b18066` kernel and both rebuilt kernels. Every filter sample and every drive sample matched. The upstream reference sum is `7.785555997234492`. The tolerance is unchanged.

The `guards` and `room` patches include the generated WebAssembly alongside the source. The separate and combined kernels were rebuilt from Rust and checked for identical output files. When porting to a different Rust revision, merge the source changes before running `npm run build:dsp` with Rust’s `wasm32-unknown-unknown` target. Verify a changed reference against the target’s original kernel before updating the test.

## Verification

- Nick’s unmodified checkout passed 823 tests. Each standalone patch passed its full suite, including the base tests, and a production build.
- All 511 nonempty selections assembled and passed `git apply --check --whitespace=error` on the target commit. The output for all nine matched the complete repair branch diff byte for byte. Only the standalone patches and full builds ran their full test suites.
- The full repair set passed **869 tests in 53 files**. The [combined instrument](https://github.com/dasbeardo/clarity/tree/3f43a23791ec40f51f69eb328b084e002a66389f) passed **1,206 tests in 93 files**. Both passed their production builds and Rust tests.
- Disposable Chrome profiles exercised failed saves, imports and Reset, Go Back, reload, starter selection and the caret on both builds. Muted Chrome and touch WebKit checked Wire, Fourths, note release, Parts and selection playback. Chrome also checked the controller drawing, guide and WAV export.
- A real phone, physical MIDI input and listening at matched levels remain useful checks. Listen to `room`, `drive` and `tremolo` before adopting those three.
