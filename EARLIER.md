# Clarity · earlier selections

[Return to the current guide](README.md). This edition is for the JavaScript engine at `fad9ae3`. Its first repair is already present on the newer base.

Clarity by **Nick Pyati** · Additions by **Corey Bricker** · Based on [`fad9ae3`](https://github.com/npyati/clarity/commit/fad9ae3e7887aad841329566845fd097b847a0ea)

[Download this kit](https://github.com/dasbeardo/clarity/archive/refs/heads/cbx/clarity-picks.zip) · [All 16 fixes](fixes/README.md) · [Optional features](features/README.md) · [Inside the full app](LIVE.md) · [Claude Code](CLAUDE.md)

**I’d start with [01 · the next note after a rest](fixes/01-rests.patch).** Play C4 in Plain Lead, lift, wait three seconds, then play it again. The display could show the second C4 while the filter stayed silent. This small fix keeps the audio processors ready between notes.

There are three branches. Pick the smallest one that serves the change you want.

| If you want to… | Start here |
| --- | --- |
| Take a few changes | **This kit** has separate patches and a [picker](#make-one-patch) that includes prerequisites. Download it beside Clarity. |
| Review fixes as commits | [**Repairs**](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs) starts at your engine revision. One commit per numbered fix. No new instruments or performance features. |
| Hear and play everything together | [**Live**](https://github.com/dasbeardo/clarity/tree/cbx/clarity-live) contains Repairs, Daybreak, the piano, MIDI Learn, the full sequencer controls and the guide. [Run it locally or inspect each commit](LIVE.md). |

**A note from Corey on Daybreak.** I made [Daybreak](#experimental-voices) to see how a plucked melody and a held chord could respond to one slider. I wrote the score and set up **dawn** in Clarity. Jake Handy designed both sounds for [h1, his M‑VAVE FM‑1 firmware](H1.md).

## With Claude Code

Paste this into Claude Code from your Clarity project. Add the names or numbers you’re interested in.

> Review Corey Bricker’s Clarity selections at https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks. Read README.md, CLAUDE.md and catalog.json on that branch. Compare my current checkout to the tested base. Show me what I already have, the smallest useful fixes, and optional features grouped by what they add. Include dependencies, overlapping files and tests. Let me choose before editing. Keep the catalog separate from the app.

For example, ask for **“01, 03 and 05 only”**, **“MIDI Learn with the existing oscillators”** or **“the music guide for my current sequencer.”** The [machine-readable catalog](catalog.json) lists the exact patches, dependencies, tested base and overlaps.

## Fixes

Click a name to review its commit. [Individual patch files and checks](fixes/README.md) are available for all 16.

| ID | Change | What you get |
| --- | --- | --- |
| [01](fixes/01-rests.patch) | [Next note after silence](https://github.com/dasbeardo/clarity/commit/7038604c8ce7a5575877fdfd59fdb0ba94f93c29) | Keep the filter, reverb and drive alive through gaps between notes. |
| [02](fixes/02-held-keys.patch) | [Held key during comparison](https://github.com/dasbeardo/clarity/commit/282267d92b188240a2383c1d1ca0d49908d0ba6c) | Click the engine switch without cutting off a keyboard note. |
| [03](fixes/03-drive.patch) | [Drive mix](https://github.com/dasbeardo/clarity/commit/b5c060f6997dd7f246d8d9d634614a0ce3546297) | Align dry and oversampled audio to avoid cancellation at half mix. |
| [04](fixes/04-reverb.patch) | [High-rate reverb](https://github.com/dasbeardo/clarity/commit/95cfc76439d7304c6ee45c3618edfe6e866eeae0) | Keep the full delay modulation range at 192 kHz. |
| [05](fixes/05-fallback.patch) | [Engine fallback label](https://github.com/dasbeardo/clarity/commit/c38edcb01b4090ff3eef6c867aec5954d95e6a25) | Show classic when the audio worklet fails to load. |
| [06](fixes/06-expression-readout.patch) | [Calculated readouts](https://github.com/dasbeardo/clarity/commit/3d23877ec97a3e7dbe089b9414c7ae0db2e7a3d9) | Shorten calculated values while preserving the score and audio precision. |
| [07](fixes/07-focused-sliders.patch) | [Focused sliders](https://github.com/dasbeardo/clarity/commit/aee007c535120d98c7685d407f63077d6a7ffa6f) | Let go of a thumb and see the next controller change immediately. |
| [08](fixes/08-midi-knobs.patch) | [CC writes after edits](https://github.com/dasbeardo/clarity/commit/f0c1d7367c26deae9cb6975f4086ec923d5a9bd2) | Resolve the latest target and let newer text edits win. |
| [09](fixes/09-midi-channels.patch) | [MIDI channel isolation](https://github.com/dasbeardo/clarity/commit/035489b7b2181b8b9e53e536d9ebc22aee4c74c0) | Separate keys, pedals, disconnects and resets by input and channel. |
| [10](fixes/10-missed-sustains.patch) | [Missed sustained notes](https://github.com/dasbeardo/clarity/commit/9ac700adf3b1afac4b6682f50318ec77c33df8d6) | Recover a long note after a late tick without replaying missed short hits. |
| [11](fixes/11-arp-release.patch) | [Arpeggio release](https://github.com/dasbeardo/clarity/commit/e02a81604abb332f104ca7d4999099311086ff86) | Keep the remaining steps and land the last gate on time. |
| [12](fixes/12-save-and-share.patch) | [Draft safety and sharing](https://github.com/dasbeardo/clarity/commit/1338a3b48182632f4f9cd2ace56a5357ffe9867e) | Protect a draft if saving fails and keep sharing available without raw deflate. |
| [13](fixes/13-blocked-storage.patch) | [Storage blocked](https://github.com/dasbeardo/clarity/commit/c44cc02ffc52d9b42310b3fcdfa16eb3a0732113) | Open the editor even when reading browser storage throws. |
| [14](fixes/14-earlier-stop.patch) | [Shortened gates](https://github.com/dasbeardo/clarity/commit/a058080c5d2abfe63a9f70e1529f50e68b5053fe) | Move source stop times with an earlier release and its undo. |
| [15](fixes/15-stereo-return.patch) | [Stereo channel returns](https://github.com/dasbeardo/clarity/commit/efbaf9b30e706b931e2922bdd63912f27b874ea9) | Discard old right-channel samples when a stereo part leaves a mono mix. |
| [16](fixes/16-touch-target.patch) | [Engine touch target](https://github.com/dasbeardo/clarity/commit/769547fd3d87726b09b21386d445f59a59e410a0) | Give the switch a 44 px touch target within the readout. |

## Features

Everything in this table works with Clarity’s own sounds. See the [feature table](features/README.md) for dependencies, tests and listening checks. The [experimental voices](#experimental-voices) are listed separately.

| Area | Pick from |
| --- | --- |
| MIDI | [Smooth pickup](features/pickup.patch) for existing mappings or [Learn and parameter links](features/midi-learn.patch) with independent ranges and undo. Works with ordinary oscillators. |
| Sequencer | [Track comparison API](features/track-audition.patch), [beat mutes](features/beat-mutes.patch) and [section repeat](features/section-repeat.patch). The finished sound picker is in [Live](LIVE.md). |
| Touch | [Phone layout](features/compact-layout.patch) and [shared physical and touch keys](features/held-keys.patch). Each works on its own. |
| Playing live | [Immediate silence and recovery](features/emergency-stop.patch), [recording](features/recording.patch) and [screen wake lock](features/wake-lock.patch). |
| Help and verification | [Music guide for the original app](features/music-guide.patch) and [offline checks for both engines](features/engine-tests.patch). |

## Experimental voices

> [!WARNING]
> **Only Kalimba and Aurora use third-party sound code** from [Jake Handy’s h1 firmware](H1.md). Nick’s engine, all 16 fixes and the features above work without h1.

**Daybreak** is an original Clarity starter. Its [score and **dawn** control](https://github.com/dasbeardo/clarity/blob/57997ddccd1105722f6fd9c1d3ed5bcfcdf57449/src/presets.js#L72-L157) link Kalimba’s attack and Aurora’s brightness to one slider.

- [Daybreak](features/h1-daybreak.patch) includes both voices, the controls and the score.
- [Voice renderer](features/h1-renderer.patch) adds the two voices without the starter or editor controls.
- [Three audition designs](features/audition-study.patch) use Daybreak as their demo. The [track comparison API](features/track-audition.patch) works on its own.

## Make one patch

Use Node 22 and recent Git. Keep this kit separate from the app. From a clean Clarity checkout, download it once and preview a selection.

```sh
git clone --depth 1 --single-branch --branch cbx/clarity-picks https://github.com/dasbeardo/clarity.git ../clarity-picks
node ../clarity-picks/pick.mjs 01 03 05
```

The preview lists the files that would change. It reads committed `HEAD` using a temporary index. It leaves the editor, working files and staged changes alone. To save a patch, choose a new filename.

```sh
node ../clarity-picks/pick.mjs 01 03 05 --out ../my-clarity.patch
git apply --stat ../my-clarity.patch
git apply --check ../my-clarity.patch
```

After review, use `git apply ../my-clarity.patch` on a clean experiment branch. With the lockfile dependencies installed, run `npm test` and `npm run build`. For an older partial installation, see [previous selections](fixes/README.md#previous-selections).

Try `node ../clarity-picks/pick.mjs --plan section-repeat` to see exactly why four other changes come with it. Some features extend the same files in different ways. If a combination overlaps, the picker stops before writing a patch. [Live](LIVE.md) shows how they work together.

**Checks.** The starting app passed 650 tests, Repairs passed 692 and Live passed 882. Both sound engines completed the 500-bar First Light render in Chrome and WebKit. MIDI checks used simulated input. Physical controllers and phone latency still need a device check.
