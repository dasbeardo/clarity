# Keep an edited score through a switch

This repair was tested on Clarity at `57c0094` and `3b18066`. It covers the instrument library, starters, imported files, share links, Reset to Seed Document and Go Back. It needs no engine changes or new dependencies.

## What to preserve when merging

- In `src/instruments.js`, `loadDraft()` restores the text and the saved instrument name together. Old drafts use the separate `clarity.currentInstrument` key. An empty document counts as a draft. `autosave(text)` writes both values to `clarity.doc` in one operation and then updates the old name key for compatibility.
- The selected name belongs to the current tab. Two tabs can still edit the same named instrument. The library has no conflict resolution or version history.
- In `src/app.js`, call `keepCurrent(text, skip)` before changing the editor or its name. A result with `failed` set means the current text must stay open. A null result means the text is blank or easily reopened. On Go Back, retain the temporary copy until the restored draft is safely written.
- `switchTo` returns false on failure. File names and the phone's selected starter must follow a successful switch. In `src/ui/layout.js`, check that result before moving the highlight.
- When storage is blocked the editor can still play and edit. Use **Save to File** to keep a copy before closing the tab. A download cannot free browser storage or confirm that the browser saved a file.

## Verification

Run `npm test -- test/instruments.test.js`, then `npm test` and `npm run build`. Try these checks on a disposable browser profile with disposable scores.

1. Save an instrument, change its text and simulate a quota error on storage writes. Open a starter. The edits, name and selection stay put. The library still holds the original saved version.
2. Try Reset and drop a different file. Both should leave the current score and download name intact. Retry with storage available.
3. Open a starter over an unnamed draft. Edit the starter, refuse writes and choose **go back**. Both documents survive. Restore writes and choose **try again**. The original reopens and the edited starter is in the library.
4. Open a share link over a named draft, return and reload. Check the name and text together. Also reload immediately after typing to check the last edit.
5. Block access to the storage getter entirely. The editor still opens. An unsaved custom score stays in place if a starter cannot be opened safely.
