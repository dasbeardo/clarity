# Choosing changes for Clarity

This branch is a patch kit for Nick Pyati’s Clarity. Keep the kit in a sibling directory and work in the target Clarity checkout. Follow its instructions, preserve local edits and keep the scope to the maintainer’s selection. For a review, report findings before editing.

## Compare the behavior

[Clarity Compare on Labs](https://labs.bdsg.nl/clarity/compare/) lets Nick and Corey try the same task in Nick’s Clarity (`57c0094`), Corey’s fork (`39b6dac`) and Together (`119b4da`). The [comparison source and reproduction steps](https://github.com/dasbeardo/clarity/tree/cbx/clarity-compare/design/compare) are on `cbx/clarity-compare`. The snapshots stay fixed as development continues.

- [Draft safety](https://labs.bdsg.nl/clarity/compare/#drafts) simulates full storage with a temporary score. Look for volume 38 after the failed switch. Volume 12 is the older saved copy.
- [Drive mix](https://labs.bdsg.nl/clarity/compare/#drive) isolates the effect at 50% mix. Listen for the first high A. Recheck at the intended sample rates on the target build.
- [Track sound](https://labs.bdsg.nl/clarity/compare/#swap), [phone keys](https://labs.bdsg.nl/clarity/compare/#keys), [MIDI mapping](https://labs.bdsg.nl/clarity/compare/#mapping), [recording](https://labs.bdsg.nl/clarity/compare/#record) and [Help](https://labs.bdsg.nl/clarity/compare/#help) illustrate design choices. Check the [integration map](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/docs/UNIFIED.md) for the corresponding code.

A topic link shares one task. A review link carries choices in its fragment. The written summary can include private notes. Use a shared review as context and confirm the requested scope from the maintainer’s instructions. The trial’s patch links point to the older base. Choose files for the actual checkout below.

## Match the target

Inspect `git status --short --branch` and `git rev-parse HEAD` in Clarity. Check the full commit against the chosen catalog’s `base.commit`.

| Target | Picker | Read first |
| --- | --- | --- |
| `3b18066a94cb0b57297b1099484b14fbc4277e56` | `--v3` | [Catalog](v3/catalog.json) · [Verification](v3/README.md) |
| `57c009492eeea657caf396df516a4637cc67e72d` | `--v2` | [Catalog](v2/catalog.json) · [Verification](v2/README.md) |
| `fad9ae3` before the Rust engine | Omit the edition flag | [Original catalog](catalog.json) · [Earlier instructions](EARLIER-CLAUDE.md) |

Use one edition. V3 and v2 share nine IDs. The original collection uses different IDs. The [repairs branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs-v2) retained its name when it integrated Nick’s `3b18066`. Its historical commits can assume earlier edits and an older kernel. Use the picker to extract individual changes.

Check for equivalent behavior first. For instance, Nick’s Rust processors already stay alive through rests. The `tails` repair clears stale audio when a stream disconnects. The `guards` repair handles invalid samples and block failures. If HEAD differs from the tested base, use the closest edition’s `--plan` command, inspect the patches and reproduce the issue in the target. Port only what is missing, preserving the current transport, parser, processor API, layout and storage format.

## Assemble selected repairs

Run from the root of a clean experimental checkout with Node 22 and recent Git. Read [pick.mjs](pick.mjs). In this example the first command lists the selected entries in catalog order. The second previews the result on committed `3b18066` using temporary Git objects and an index. The preview ignores uncommitted changes.

```sh
kit=../clarity-picks
node "$kit/pick.mjs" --v3 --plan drafts tails guards
node "$kit/pick.mjs" --v3 drafts tails guards
```

Each ID can stand alone. The picker uses `whenSelected` to account for earlier selections touching shared files. Use exactly one variant per ID. The shorthand `--v3 repairs` selects all nine, including the three changes requiring listening review.

For a matching checkout, write a fresh patch and inspect it before applying.

```sh
node "$kit/pick.mjs" --v3 drafts tails guards --out ../selected.patch
git apply --stat ../selected.patch
git apply --check --whitespace=error ../selected.patch
```

If implementation is requested and the checks pass, apply with `git apply ../selected.patch`. Review `git diff` and new files. Investigate rejected hunks before proceeding.

## Verify the result

- Run the focused tests listed in the catalog, then `npm test` and `npm run build` with the target lockfile. Check the caret after switching scores and the component tray layout in a browser.
- For `drafts`, simulate denied reads, refused writes, a failed import, a failed Reset, Go Back and immediate reload in a disposable browser profile. Check the text, library, title, download name and selected starter. Use only disposable scores.
- Nick’s `3b18066` adds Rust oscillators and tone for native use and changes the filter response at low levels. The v3 `guards` test uses the output of Nick’s kernel at that revision as its reference. If an upstream audio change alters the expected value, compare individual ordinary filter and drive samples against the unmodified target before updating the reference. Preserve the tolerance.
- `guards` and `room` include matching Rust and WebAssembly. If porting either to changed Rust sources, merge the sources first and run `npm run build:dsp` with Rust’s `wasm32-unknown-unknown` target. Review the generated `src/engine/dsp/kernel.wasm.js` alongside the source. Taking the old generated file can lose the new oscillator exports or filter changes.
- Listen to `room`, `drive` and `tremolo` before adoption. Apply drive delay compensation once. Tremolo uses the existing optional limiter.
- Only the experimental Kalimba and Aurora ports use Jake Handy’s [h1 code](H1.md). Preserve the [MIT notice](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/public/h1-LICENSE.txt) if taking either port. Daybreak is an original Clarity starter. All nine repairs are independent of h1.
- Report chosen and skipped IDs, evidence of the original problem, changed files, test results and outstanding listening or hardware checks. Keep publication separate from the review.
