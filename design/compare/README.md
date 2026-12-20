# Comparing Clarity

Clarity is Nick Pyati’s synthesizer. This is a separate review page for decisions that affect both versions. It does not change the editor or select anything for adoption.

## Use it together

Start with **Track sound**. Try the same change on horizon in First Light. Choose a behavior, add a note if useful, and move to another question. You can leave any question open or press a selected choice again to clear it.

**Copy link** opens just one comparison. To compare independent opinions, make your own picks before opening the other person’s review. **Review → copy review link** encodes your picks in the URL fragment. The recipient sees a separate column for shared choices, with matching and differing answers marked in words. A received review never overwrites local choices. **Copy summary with notes** explicitly includes written notes. There is no shared database or voting service.

The portable HTML copy works offline in a browser. It has screenshots, the listening test and the review controls. **Review → save file with picks** makes a new copy for the other person using the original template and the seven pick positions. Keep that file if a browser does not remember local files. Links to the source and patches need a connection. The full temporary instruments require a server.

## What is compared

| Snapshot | Revision | Role |
| --- | --- | --- |
| [Nick’s Clarity](https://github.com/npyati/clarity/tree/57c009492eeea657caf396df516a4637cc67e72d) | `57c0094` | Nick’s December editor, commands, controller drawing, documentation and player |
| [Corey’s fork](https://github.com/dasbeardo/clarity/tree/39b6dac2be05f57140c3dcadd9b7da4e12671076) | `39b6dac` | Playable experiments before integrating that editor update |
| [Together](https://github.com/dasbeardo/clarity/tree/119b4da196542f80ff96c760a1c30971f93899fc) | `119b4da` | The integrated branch at the same checkpoint used by the [code map](../../docs/UNIFIED.md) |

The sequencer, First Light, Terrain and Trace were already present on Nick’s branch. These snapshots share the Rust engine lineage. None of the seven tests requires an experimental voice. Kalimba and Aurora in the fork and combined app use Jake Handy’s [h1 code](../../public/h1-LICENSE.txt). Keep that notice with those builds. Daybreak is an original Clarity starter.

| Link fragment | Trial | What to verify |
| --- | --- | --- |
| `#swap` | First Light | Horizon starts on haze. Pick tines. The first version edits immediately. In the other two, check the text before and after Keep. Try Cancel too. |
| `#keys` | Chord Pad | The trial is at most 390 CSS pixels wide. Try a chord, change octave and return. On the fork and combined version, open the larger piano or Fourths. |
| `#mapping` | Plain Lead | Choose knob 2 in the MiniLab drawing or enter 74 directly in Learn. Both paths write `cc 74` with `controls vibrato_depth`. A physical port, latency and pickup are outside this trial. |
| `#record` | First Light | Nick’s status stop offers a compressed file or WAV. The fork’s square keeps a take to save or dismiss. Together supports both routes. Recording uses the instrument output. A chosen download can write an actual file. |
| `#help` | First Light | Find song instructions through the separate docs or the Music Guide. Check that the score stays available. |
| `#drafts` | Simulated full storage | Bells is saved at 12 and edited to 38. Open Dusk. Go back in the first snapshot restores 12. The other two keep the edited 38 in place. Review the [safeguard](https://github.com/dasbeardo/clarity/blob/ba1957b14fdd64369a61bd65b7e1d14a7af67c59/v2/patches/drafts.patch) separately from design preferences. |
| `#drive` | Two bars of synthetic plucks | Listen on the same output at a comfortable volume. Compare the first high A and the lower notes. The [drive change](https://github.com/dasbeardo/clarity/blob/ba1957b14fdd64369a61bd65b7e1d14a7af67c59/v2/patches/drive.patch) can be evaluated independently. |

## Rebuild

Use Node 22 with the committed lockfile and Git history containing all three snapshots. No new dependencies are needed. From the repository root run the following in a dedicated checkout. A normal app build can clear `dist`.

```sh
npm ci
npm test
node design/compare/build.mjs
python3 -m http.server 4871 --bind 127.0.0.1 --directory dist
```

Open [the comparison](http://127.0.0.1:4871/clarity/compare/). The standalone file is `dist/Clarity comparison.html`. The web output is only `dist/clarity/compare/`. Use the directory URL with its trailing slash. The scripts do not deploy anything. Keep robots metadata and the host’s no-index response header. Unindexed pages are still accessible to anyone with the URL.

- `build.mjs apps` archives each pinned Git tree, checks lockfiles and starter text, and builds it using its own Vite config. No branch switch or writes to the source snapshots. `trial.js` provides a fresh memory store before each editor starts. App startup is gated on isolation. The test fixture throws on writes for the storage failure. Hardware MIDI is disabled. The harness sets the starting view and closes audio on replacement. Leaving the tab also ends the trial.
- `build.mjs audio` reads the routing from each actual distortion graph using a test context. `audio.mjs` runs the wet path through that revision’s compiled Rust processor and sums a 50% dry path with the observed delay. The WAVs are four seconds, 48 kHz mono, amount 2, identical input, fixed common playback gain and no independent normalization. These offline renders isolate one effect. A separate 0.001 impulse measures dB relative to input before playback gain. At about 2,182 Hz the measured response changes from −19.17 to +0.91 dB with 11 frames of alignment. The fork and combined WAVs match byte for byte here.
- `build.mjs panel` rebuilds the review UI and portable file after audio exists. The review storage key belongs only to this decision set. Keep the order of topics and options stable for existing links. When meanings change, bump both the storage key and fragment version in `review.js` and update the tests. Never put notes into fragments or copy a live review DOM into an exported file.
- To refresh screenshots after changing revisions, serve the staged apps and pass the function in `capture.js` to a muted Playwright Chrome page from the repository root. Check each region at its real viewport width. Inspect the resulting PNGs in `views` and rebuild the panel. Recheck launch selectors in `player.js` against each build at desktop, tablet and phone widths.
- Check for fresh upstream changes before porting anything. See the [repair and feature guide](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks) for individual patches. An answer on this page is a discussion note. It does not authorize a merge or a release.
