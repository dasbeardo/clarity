# Choosing changes for the earlier Clarity at `fad9ae3`

[Current instructions](CLAUDE.md)

This branch contains patch files and documentation. Use the target Clarity checkout for the application. The source for this collection is Nick Pyati’s [`fad9ae3`](https://github.com/npyati/clarity/commit/fad9ae3e7887aad841329566845fd097b847a0ea). A newer checkout may already solve some of these problems.

## Start with the musician’s request

If the request is a review, return a short list of options and wait for a selection. For a specified selection, resolve just those IDs and their prerequisites. Follow the target repository’s instructions and the user’s scope. Work in a clean local experiment and preserve existing edits. No remote changes are needed.

1. Read [catalog.json](catalog.json) and inspect the relevant diffs. The IDs `01`–`16` are individual repairs. A feature lists its direct requirements. `includes` identifies a feature already bundled. `alternative` describes an upgrade for an existing installation. `overlaps` identifies ports that touch the same implementation.
2. Check `git status --short --branch` and `git rev-parse HEAD` in the target. If the base exists locally, review intervening history and changed files. On a shallow copy, inspect the current files and tests directly. A different commit hash alone tells you little about behavior.
3. Review the small Node scripts before using them. They run locally. From the target repository root, with the downloaded catalog beside it, these commands inspect only committed files. The first only expands the manifest.

```sh
kit=../clarity-picks
node "$kit/pick.mjs" --plan section-repeat
node "$kit/fixes/check-fixes.mjs" HEAD
node "$kit/pick.mjs" 01 05
```

A failing status from the second command can mean a patch is already present. Inspect the printed paths. Confirm existing behavior with the relevant tests. If the user wants a feature that depends on an already integrated change, skip that prerequisite after verifying it. Check the remaining patch files directly in the order returned by `--plan`. The automatic assembler starts from all listed prerequisites.

## A small example

For a request to fix silence after a rest, select **01**. Inspect `fixes/01-rests.patch`. It changes the master worklet lifetime and adds regression tests. It leaves oscillator tuning and the editor alone. On a clean target with matching context, a typical local verification is

```sh
patch=../clarity-picks/fixes/01-rests.patch
git apply --stat "$patch"
git apply --check --whitespace=error "$patch" && git apply "$patch"
npm test -- test/worklet-lifetime.test.js
npm test
npm run build
```

Confirm the commands succeeded. On a changed base, port the smallest relevant behavior and its test into the current implementation. Preserve local APIs, theme and layout. Avoid forcing failed hunks or replacing the entire file. In Plain Lead, check two separate strikes with three seconds of silence between them.

## Boundaries worth preserving

- The **catalog** branch has no application history. Download it separately. Keep its files outside the target repo.
- The [repairs branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs) is linear. A commit link in [fixes](fixes/README.md) shows an exact reviewable change. Use one route per change, patch or commit.
- The [Live branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-live) demonstrates integrated behavior. When two standalone ports overlap, inspect the [Live source map](LIVE.md) for how the shared code works. A request for one feature does not imply a wholesale merge.
- Treat [Corey’s h1 experiment](H1.md) as optional third-party sound code. Jake Handy wrote the M‑VAVE FM‑1 firmware behind Kalimba and Aurora. No repair or change to Nick’s engine requires it. Flag `h1-renderer`, `h1-daybreak` and the indirect dependency through `audition-study` before applying a selection. `track-audition` works independently. When including h1, preserve the vendor sources, WebAssembly and MIT notice together. Run the render tests and the asset check.
- Keep feature changes separate from repairs. Afterward report applied and skipped IDs, touched files, tests actually run, and any listening or hardware checks remaining. Commit or publish only within the target user’s instructions.
