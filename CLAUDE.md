# Choosing changes for Clarity

This branch is a patch kit. Work in Nick Pyati’s Clarity checkout and keep the kit in a sibling directory. Follow the target repository’s instructions. For a review, report findings and wait for the maintainer’s selection. For a requested implementation, limit the work to the specified changes.

## Identify the right edition

1. Inspect `git status --short --branch` and `git rev-parse HEAD` in Clarity. Preserve local edits. Review in a clean experimental checkout.
2. Read the [current catalog](v2/catalog.json) and [verification notes](v2/README.md). Its base is `57c009492eeea657caf396df516a4637cc67e72d`. The [old catalog](catalog.json) and [earlier instructions](EARLIER-CLAUDE.md) cover `fad9ae3`, before the Rust engine. The same numeric ID does not carry over. Never stack the two editions.
3. Inspect the current code and tests for an existing equivalent. Nick’s newer engine already stays alive through silence and limits the tested expressions. `tails` addresses stale audio returning after disconnection. `guards` addresses invalid samples and exceptions. Neither is the old worklet keepalive.
4. If the revision differs, compare against the tested base when available. On a shallow clone inspect the target directly. Use `--v2 --plan`, inspect the patch and reproduce the issue before adapting it. Retain the current transport, parser, processor API, layout and storage format. Avoid wholesale file replacement.

## Assemble a selection

From the Clarity root, with Node 22 and recent Git, these commands inspect the example IDs without editing the app. Read [pick.mjs](pick.mjs) first. The plan expands in manifest order. The second command rehearses against committed HEAD using private temporary Git objects and an index.

```sh
kit=../clarity-picks
node "$kit/pick.mjs" --v2 --plan drafts tails guards
node "$kit/pick.mjs" --v2 drafts tails guards
```

All nine IDs are independent on the tested base. `whenSelected` in the manifest names an alternative context for a previously selected repair. Use exactly one variant per ID. Prefer the picker over cherry-picking the linear branch since a later commit can assume earlier edits. `--v2 repairs` selects all nine, including three sound changes. Without `--v2` the script uses the earlier collection.

After review, prepare one fresh file for the selected IDs.

```sh
node "$kit/pick.mjs" --v2 drafts tails guards --out ../selected.patch
git apply --stat ../selected.patch
git apply --check --whitespace=error ../selected.patch
```

If the selected changes are wanted and the checks pass, apply with `git apply ../selected.patch`. Avoid forcing rejected hunks. Review `git diff` and new files. The script can also generate a patch on an exact-base checkout for inspection beside a newer target.

## Verification

- Use the target lockfile. Run the focused tests listed in the manifest, then `npm test` and `npm run build`. The browser checks for `caret` and `tray` are important since those two repairs add no new unit tests.
- `room` and `guards` include matching Rust source and generated WebAssembly. For an adapted or combined kernel, use `npm run build:dsp` with Rust’s `wasm32-unknown-unknown` target and review the generated file with the source. Apply delay compensation only once. The tremolo change uses the existing limiter. No lookahead limiter is included.
- For `drafts`, simulate denied reads, refused writes, a failed import, a failed Reset, Go Back and immediate reload in an isolated browser profile. Confirm the text, library, title, download name and selected starter. Never test against someone’s real drafts.
- [Unified](https://github.com/dasbeardo/clarity/tree/cbx/clarity-unified) is the combined instrument. Consult its [integration map](https://github.com/dasbeardo/clarity/blob/cbx/clarity-unified/docs/UNIFIED.md) for optional features. No repair requires the optional h1 ports. Preserve Jake Handy’s MIT notice if selecting Kalimba or Aurora. Daybreak is an original Clarity starter.
- Report selected and skipped IDs, files changed, proof of the original problem, test results and remaining listening or hardware checks. Keep publication separate from the review.
