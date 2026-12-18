# Fixes for Clarity

[Selection guide](../README.md) · [Features](../features/README.md) · [Repairs branch](https://github.com/dasbeardo/clarity/tree/cbx/clarity-repairs)

Every numbered patch applies to [Nick Pyati’s `fad9ae3`](https://github.com/npyati/clarity/commit/fad9ae3e7887aad841329566845fd097b847a0ea). Each commit below contains just that repair. The files in this directory are the versions tested **individually** against that base. Use them for a subset. The branch brings the same changes together in numerical order.

## Listen first

Start with **01**. Open Plain Lead with the new engine. Play C4, release, wait three seconds and play C4 again. On the affected build, C4 could appear on the display with no signal on the second strike. The master processors now wait for the next note until the engine disposes of them.

## Review each change

The test count is for that patch alone, including the base suite. Browser-only checks can leave the count unchanged.

| File | What to try | Commit | Tests |
| --- | --- | --- | ---: |
| [01-rests](01-rests.patch) | **Keep the next note audible.** In Plain Lead, play C4, lift for three seconds, then play C4 again. The filter, reverb and drive wait through rests until disposed. | [`7038604`](https://github.com/dasbeardo/clarity/commit/7038604c8ce7a5575877fdfd59fdb0ba94f93c29) | 653 |
| [02-held-keys](02-held-keys.patch) | Hold D on the computer keyboard. Click the engine switch. C4 should sound until keyup. Tab still reaches the button. | [`282267d`](https://github.com/dasbeardo/clarity/commit/282267d92b188240a2383c1d1ca0d49908d0ba6c) | 650 |
| [03-drive](03-drive.patch) | Align the dry path to the 11-sample delay in the oversampled drive. A half-wet mix keeps the signal near 2.18 kHz at 48 kHz. | [`b5c060f`](https://github.com/dasbeardo/clarity/commit/b5c060f6997dd7f246d8d9d634614a0ce3546297) | 652 |
| [04-reverb](04-reverb.patch) | Allow the longest reverb delay to swing fully at 192 kHz without wrapping into recent samples. | [`95cfc76`](https://github.com/dasbeardo/clarity/commit/95cfc76439d7304c6ee45c3618edfe6e866eeae0) | 651 |
| [05-fallback](05-fallback.patch) | Block the worklet and reload with `?engine=new`. The disabled switch shows classic. The saved preference survives. | [`c38edcb`](https://github.com/dasbeardo/clarity/commit/c38edcb01b4090ff3eef6c867aec5954d95e6a25) | 650 |
| [06-expression-readout](06-expression-readout.patch) | Show `20 / 3` as `6.667` in the panel. Keep literal numbers and audio calculations at their original precision. | [`3d23877`](https://github.com/dasbeardo/clarity/commit/3d23877ec97a3e7dbe089b9414c7ae0db2e7a3d9) | 652 |
| [07-focused-sliders](07-focused-sliders.patch) | After dragging a slider, leave it focused. Send a mapped CC. The thumb, fill and value should follow. | [`aee007c`](https://github.com/dasbeardo/clarity/commit/aee007c535120d98c7685d407f63077d6a7ffa6f) | 653 |
| [08-midi-knobs](08-midi-knobs.patch) | Insert a line before two variables and turn a mapped knob. Only its destination moves. A newer edit wins over a queued write. | [`f0c1d73`](https://github.com/dasbeardo/clarity/commit/f0c1d7367c26deae9cb6975f4086ec923d5a9bd2) | 654 |
| [09-midi-channels](09-midi-channels.patch) | Play one pitch from two inputs. Reset one channel or unplug one controller. The other note and the sequencer keep playing. | [`035489b`](https://github.com/dasbeardo/clarity/commit/035489b7b2181b8b9e53e536d9ebc22aee4c74c0) | 663 |
| [10-missed-sustains](10-missed-sustains.patch) | After a late tick, recover a sustained note with at least one beat left. Keep its original end and skip short missed hits. | [`9ac700a`](https://github.com/dasbeardo/clarity/commit/9ac700adf3b1afac4b6682f50318ec77c33df8d6) | 652 |
| [11-arp-release](11-arp-release.patch) | Book an arpeggio release ahead. The intervening steps sound and the last gate ends on time, even after a scheduling stall. | [`e02a816`](https://github.com/dasbeardo/clarity/commit/e02a81604abb332f104ca7d4999099311086ff86) | 654 |
| [12-save-and-share](12-save-and-share.patch) | Simulate full storage and switch starters. The draft stays editable. If raw deflate fails, a plain share link still round-trips. | [`1338a3b`](https://github.com/dasbeardo/clarity/commit/1338a3b48182632f4f9cd2ace56a5357ffe9867e) | 652 |
| [13-blocked-storage](13-blocked-storage.patch) | Block access to the local storage getter. The editor still opens and the library reports a failed save. | [`c44cc02`](https://github.com/dasbeardo/clarity/commit/c44cc02ffc52d9b42310b3fcdfa16eb3a0732113) | 651 |
| [14-earlier-stop](14-earlier-stop.patch) | Shorten a long gate, then undo. Each oscillator’s scheduled stop follows its envelope in both directions. | [`a058080`](https://github.com/dasbeardo/clarity/commit/a058080c5d2abfe63a9f70e1529f50e68b5053fe) | 651 |
| [15-stereo-return](15-stereo-return.patch) | Let a stereo part drop out over a mono note. Bring it back. No old sample should return on the right channel. | [`efbaf9b`](https://github.com/dasbeardo/clarity/commit/efbaf9b30e706b931e2922bdd63912f27b874ea9) | 654 |
| [16-touch-target](16-touch-target.patch) | Tap near the top or bottom edge of the engine label on a phone. The target is 44 CSS pixels tall and stays inside the readout. | [`769547f`](https://github.com/dasbeardo/clarity/commit/769547fd3d87726b09b21386d445f59a59e410a0) | 650 |

## Apply a patch directly

Use a clean experimental branch. With this kit in a sibling folder called `clarity-picks`, run from the Clarity repository root.

```sh
patch=../clarity-picks/fixes/01-rests.patch
git apply --stat "$patch"
git apply --check --whitespace=error "$patch" && git apply "$patch"
```

If the check fails, inspect the source and existing tests. To combine changes, use the [selection tool](../README.md#make-one-patch) or apply the files in numerical order. With dependencies installed, run `npm test` and `npm run build`.

## Previous selections

Run `node ../clarity-picks/fixes/check-fixes.mjs HEAD` at the repository root. It checks each file independently against the committed tree in a temporary index. Use a recent Git with `--no-lazy-fetch` support.

- **applies** means the printed path fits. A path under `upgrades/` replaces the same numbered patch.
- **reverse fits** suggests that change is already present. Check the behavior first.
- **review** means the patch or its context has changed. Inspect the code and regression cases together.

Use [01 after 15](upgrades/01-rests.patch) if the stereo fix is already in place. Use [09 after the earlier MIDI input change](upgrades/09-midi-channels.patch) if the older `midi-inputs.patch` is present. Apply only one version of each fix.

The base passed 650 tests. All 16 together passed 692 and a production build. The two upgrade paths reached identical sources. All 120 pairs agreed in either order using the applicable version of 01. The checks used Node 22.23.2, simulated controllers and muted Chrome and WebKit. Test latency and reconnects on real hardware before a show.
