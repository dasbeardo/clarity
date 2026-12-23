# Hot Mix · Play the listening study

[Open the player](https://labs.bdsg.nl/clarity/play/) · [Compare the recorded takes](https://labs.bdsg.nl/clarity/six-voices/) · [Patch and song notes](../../audit/music/README.md)

This is an independent Labs build of Nick Pyati’s Hot Mix. It uses the editor, engine selection, transport and keyboard in the app. Every sound is an editable document. A fresh browser opens Filament. Returning to the plain URL restores the working document when storage is available.

On a phone, swipe the names above the keyboard and tap a starter. Hold a chord type and play its root. Use **Shape** for the controls and the C4 audition strip, or **Write** to edit the patch. The keyboard stays in place when a chord appears. Scroll the score area vertically on short screens to reach the rest of the sequencer. On desktop, open the command palette with Cmd/Ctrl + P and type the starter name.

| Sound | Try this |
| --- | --- |
| [Filament](https://labs.bdsg.nl/clarity/play/#play=filament) | Play the same phrase an octave higher and change glint. |
| [Linden](https://labs.bdsg.nl/clarity/play/#play=linden) | Break a chord into single notes and listen to the decay as you change bloom. |
| [Wire Native](https://labs.bdsg.nl/clarity/play/#play=wire) | Compare two pluck positions with point. This is the Hot Mix patch. The separate Wire 05 and h1 processors are absent. |
| [Shoal](https://labs.bdsg.nl/clarity/play/#play=shoal) | Play a long chord, raise tide and repeat. |
| [Hull](https://labs.bdsg.nl/clarity/play/#play=hull) | Compare short and held bass notes. The playing keyboard opens two octaves down. Other starters reset it. MIDI and the score retain their written pitches. |
| [Plain Lead](https://labs.bdsg.nl/clarity/play/#play=lead) | Nick’s single voice from the high Lift phrase. Move up two octaves to try that register. The original bend key replaces the usual chord controls. |

For a backing track open [First Light · Crossing](https://labs.bdsg.nl/clarity/play/#play=crossing) or [Night Ferry](https://labs.bdsg.nl/clarity/play/#play=ferry) and press play. Crossing puts all five new sounds into First Light. Both arrangements can run entirely through the Rust synth. The [original First Light](https://labs.bdsg.nl/clarity/play/#play=first-light) keeps its original instrument definitions and uses the browser graph for many notes. The normal graph fallback still applies when a browser lacks worklet support. The master limiter remains opt-in with `limiter on` in master.

## What to take

- The integration at `f4ae1d6` joins the [17 playback fixes](../../audit/repairs/README.md) and [seven output and recording changes](../../audit/output/README.md) to the [oscillator work](../../audit/oscillators/README.md) and [attack optimizations](../../audit/oscillators/ATTACKS.md). The common Hot Mix base is `1788b75`. Use the individual commits listed in those guides for selective adoption. Regenerate the embedded Wasm after combining Rust changes.
- `ed41317` is an independent [blocked storage fix](../../audit/repairs/blocked-storage.md). For [short touch notes](../../audit/repairs/touch-taps.md), take `8ed1dd5` then `4e75611` together. Neither needs the catalog.
- To try just a sound, open its source file from [the study](../../audit/music/README.md) in Hot Mix. The player adds Hot Mix’s standard eight chord keys to the five new solo documents and Night Ferry at build time. It keeps all ten original starters.
- The Labs build uses `starters.js` in place of the stock catalog. It reuses the same .mix files as the study. Short links consume the fragment once and go through the app’s keep-before-switch path. Shape puts variables first in the full panel. The usual build retains the stock catalog, panel order and seed.
- The Labs Vite plugin isolates local storage under `labs.play.hotmix.*`, samples under `labs-play-hotmix-samples`, and omits migration from older Clarity builds on the same origin. Review that transform when merging new persistence code. These are independent browser saves. Export a .mix for a portable copy. Sample audio remains local.

## Verification

From the project root run `npm run build:dsp` after Rust edits, `cargo test --manifest-path dsp/Cargo.toml`, `npm test`, `node audit/output/overlap.mjs`, `npm run build` and `npm run build:play`. The last command creates `labs/play/dist`. Serve that directory over HTTPS or localhost. The shared Labs host supplies its own root headers. Keep its no-index policy and exclude the nested _headers file.

The integrated build passed 52 Rust and 1,131 JavaScript tests. With the study baselines prepared, `node audit/music/phrases.mjs` reproduced all 12 dry WAV files byte for byte. The six current phrases cover 135 notes and 5,424,000 stereo sample values. Full live performances can vary with drift, playing dynamics, effects and device timing.

For a phone check, start with a fresh tab, tap a key immediately and again after switching Shape → Write → Play. Hold C, E and G and cancel one finger. Verify all three notes end. Check all six starters, Hull’s register, the three song transports, and the keys on a short screen. Change glint, reload and open a song link. The edit should be in the instrument library and older Labs drafts should be untouched. Muted browser tests measure both the Rust worklet and the signal before the silent output. Physical phone latency, speaker balance and sustained thermal load still need a device check.
