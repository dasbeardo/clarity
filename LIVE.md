# Inside Clarity Live

[Selection guide](README.md) · [Open Live](https://github.com/dasbeardo/clarity/tree/cbx/clarity-live) · [Download the complete source](https://github.com/dasbeardo/clarity/archive/refs/heads/cbx/clarity-live.zip) · [Music guide](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/docs/guide.md)

Clarity is Nick Pyati’s instrument. This branch starts at his [sound engine](https://github.com/dasbeardo/clarity/commit/fad9ae3e7887aad841329566845fd097b847a0ea), includes the [16 repairs](fixes/README.md), then adds the following changes in order. The integrated app shares its text editor, theme palette and audio clock with the original.

**Two ways to listen.** Try **First Light · Full Song** to hear Nick’s engine with Clarity’s own oscillators. Try **Daybreak** for Corey’s experiment with Kalimba and Aurora from [Jake Handy’s h1 firmware for the M‑VAVE FM‑1](H1.md).

## Try it before choosing

In a separate folder, with Node 22 and npm available, run

```sh
git clone --single-branch --branch cbx/clarity-live https://github.com/dasbeardo/clarity.git clarity-live
cd clarity-live
npm ci
npm run dev
```

1. Open **starters → Daybreak**, press **play** and move **dawn**. Kalimba’s strike and Aurora’s colour follow the same variable. Tap a dotted setting name to add a destination or reverse its range.
2. Open **First Light**, select **horizon**, try Aurora and hold the original sound to compare. **Cancel** preserves the score. **Keep** writes an assignment the editor can undo.
3. Open **First Light · Full Song**, tap the current section to repeat it and queue a mute on the beat. The song text stays intact. Record a pass to keep those choices as audio.
4. Open **help → Music guide**. Try the first loop in the editor. The document switch protects the previous draft.

## Where each change lives

These commits are cumulative. For a single feature on the original app, start with the [individual ports](features/README.md). Each title below links to its exact diff.

| Change | Included at this point |
| --- | --- |
| [h1 renderer](https://github.com/dasbeardo/clarity/commit/c768aa2d6d0cd9d1a5dc5c245a9fe27a9f9dc408) | Independent Kalimba and Aurora worklets, WebAssembly, vendor code, rebuild instructions, MIT notice and audio tests. |
| [Voice editor](https://github.com/dasbeardo/clarity/commit/ab4484fd23fe1cf16fbcb00fffe7578a82c48205) | Voice syntax, four parameters per instrument, the Daybreak starter, linked controls and retry. |
| [Compact layout](https://github.com/dasbeardo/clarity/commit/99289a59102508b53554fdee16bd35e9b5a668ee) | One phone column, eight keys per page and numeric keyboard clearance. |
| [Shared keys](https://github.com/dasbeardo/clarity/commit/24b7a3c8a6ffbd9142583a8ff324e5ab069952f7) | Computer and pointer holds share ownership of the same note. |
| [Pickup](https://github.com/dasbeardo/clarity/commit/50960677a73e31ae2c88566527a0c9343deb96a2) | Per-input pickup on existing controller assignments. The branch through this point passed 767 tests. |
| [Integrated performance](https://github.com/dasbeardo/clarity/commit/3e3233b9554e66d0c7765f5d7e9ace38af576aca) | The piano, horizon picture, track contours, in-place audition and Keep, beat mutes, repeats, starter links, silence, recording, wake lock, h1 asset check and 500-bar rehearsal. This is the main integration point. 829 tests. |
| [Learn and link](https://github.com/dasbeardo/clarity/commit/7fc6be2c44bb89b2c2254b5733cb4f324c15e51b) | The inline Learn panel, CC scale, range preview, reverse, unlink, pickup feedback, Undo and the four-setting Daybreak score. 858 tests. |
| [Music guide](https://github.com/dasbeardo/clarity/commit/c82022b9226ee63733b088a7b05511a462b4bd70) | Help, command palette, diagrams, draft-preserving examples, 15 chapters and 11 playable scores. 875 tests. |
| [Audition study](https://github.com/dasbeardo/clarity/commit/690e663ec3c208dffd391d5d6fdc7164b00980a8) | A separate design study with three approaches to comparing sounds. It runs at `/design/audition/` on the dev server. 882 tests. |
| [Reference](https://github.com/dasbeardo/clarity/commit/57997ddccd1105722f6fd9c1d3ed5bcfcdf57449) | Player instructions, architecture and a performance soundcheck. |

## Shared implementation

- **Sound and panel.** [Voice renderer](https://github.com/dasbeardo/clarity/tree/cbx/clarity-live/src/engine/h1), [voice portraits and horizon](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/ui/voice-panel.js), [parameter edits](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/editor/control-edits.js) and [inline controls](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/ui/control-links.js). The four-setting [CC 74 example](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/docs/voices/daybreak-cc74.txt) is plain score text.
- **Performance.** [Track player](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/engine/track-player.js), [song clock](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/engine/song-clock.js), [instrument edits](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/editor/instrument-choice.js) and [piano](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/src/ui/compact.js). The integrated UI uses its own drag handling in place of the small slider adapter in 07.
- **Verification.** [Performance checks](https://github.com/dasbeardo/clarity/blob/cbx/clarity-live/docs/voices/performance.md) cover the browser renders, pickup, recording and target-device soundcheck. `npm run check` runs 882 tests, builds the app and checks the shipped processor, WebAssembly and license. Vite warns about the existing large bundle.

## What is already in Clarity

The starting revision already includes loops, songs, named phrases and instruments, First Light, Terrain and Trace. Nick’s new filter, reverb and drive are also present. There is no need to merge the older sequencer branch to get them.

Two [earlier branches](https://github.com/dasbeardo/clarity/branches) are useful for historical comparisons. [The earlier fixes](https://github.com/dasbeardo/clarity/tree/cbx/clarity-fixes) cover voice lifetimes, focus, draft isolation, browser checks and playable README examples on an older base. [The sequencer prototype](https://github.com/dasbeardo/clarity/tree/cbx/clarity-sequencer) contains Splash and the earlier Pocket and Memory visualizers alongside Terrain and Trace. These are separate snapshots. Live keeps the current two displays. The Sound Lab experiments and their firmware studies are separate from these changes.
