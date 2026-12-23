# What still reproduces on Nick’s newer engine?

These two **test-only** patches target [npyati/hotmix at 418f2e2](https://github.com/npyati/hotmix/tree/418f2e25214cabecd154bbe7eabdc0325c98cb0f). No application, Wasm or DSP source changes are required. The JavaScript cases use the real parser, a test clock, simulated audio nodes and worklet messages. Rust tests run natively. Neither measures a physical device.

| Suite | Untouched checkout | Added checks satisfied | Added checks that differed |
| --- | ---: | ---: | ---: |
| [JavaScript](browser.patch) | 1,417 passed | 2 | 9 |
| [Rust](rust.patch) | 49 passed | 0 | 10 |

All original tests still pass with the new tests present. The new checks state the behavior proposed by this branch. Several test one cause. Some encode a policy choice. They do **not** establish 19 independent defects, how often each occurs or that the older patches fit the new engine unchanged.

## Music and recording

- **Chord gain, seven cases and two controls.** On Cmaj7 with balance on, the live voice gain was 0.5 per note. Preview and loop used 1. A major triad should use 1/√3. The other cases cover a recorded chord over a separate bass note, play groups, a common tone, unmute and a quieter track. A single note with balance on and a triad with balance off already agree. Carry the full voicing size to the synth at each attack. Keep the existing MIDI-out velocity, ties, locks, sends, slides and recorded offsets. [Earlier approach](../repairs/chord-balance.md)
- **First gesture, one JS case.** The first synth strike lacked the previously set wheel value −0.25 and channel pressure 0.6 in its command stream. [Initialize the host](../repairs/initial-expression.md) before the first attack.
- **Recording, one JS case.** A simulated busy page delivered the final rendered block after stop. The take contained only [0.25] instead of [0.25, 0.5]. This is a message-order check. The [browser marker test](../output/recorder-drain.md) used the earlier build.
- **Three Rust cases.** Pressure delivered before a scheduled start came through as zero. Removing a layer left an active voice after silence. Restoring layers changed the old voice. See [scheduled pressure](../repairs/queued-pressure.md) and [retired oscillators](../repairs/retire-removed-oscillators.md).

The three JavaScript suites used the same 62 cases and fixtures in a second check. They passed 53 of 62 on `418f2e2` and all 62 on the integrated player at `9907ba9`. This compares versions. No product changes were ported into the newer upstream checkout.

## Limits and policy

- **Two voice-pool cases.** At equal start times, should the oldest struck note go first regardless of numeric ID? Should a fading release be reclaimed before a held voice? The proposed policy preserves all 64 held voices in the second case. The unmodified engine kept 48. [Voice stealing](../repairs/same-frame-steals.md)
- **One allocation case.** A burst of 512 starts grew completion capacity from 320 to 640. This shows an allocation on that path. It does not demonstrate a dropout. [Capacity and admission](../repairs/completion-storage.md)
- **Four queue cases.** Deliberately fill 1,024 events. Exercise release and stop ordering, a start with pitch glide, a legato destination and targeted cancellation. The proposed policy protects releases and the latest intended pitch. In one case the test’s pitch estimator got no zero crossings because the output had gone silent. The test helper failed, not the production process. [Queue policy](../repairs/full-queue.md)

## Run on a clean export

From a full clone of this review branch, with Git, Node 22, npm and Rust installed. The temporary folder is separate from your working tree. The fetch reads one public upstream revision. It does not merge anything. If both refs are already present, omit the fetch.

```sh
set -e
repo=$PWD
rev=418f2e25214cabecd154bbe7eabdc0325c98cb0f
git fetch --no-tags https://github.com/npyati/hotmix.git "$rev"
scratch=$(mktemp -d)
git archive "$rev" | tar -xf - -C "$scratch"
cd "$scratch"
npm ci
npm test
cargo test --manifest-path dsp/Cargo.toml
git apply --check "$repo"/audit/recheck/*.patch
git apply "$repo"/audit/recheck/*.patch
# Both new runs intentionally return nonzero on this revision. Inspect the failures.
if ! npm test; then echo 'Compare JS failures with the table above'; fi
if ! cargo test --manifest-path dsp/Cargo.toml; then echo 'Compare Rust failures with the table above'; fi
```

The published probes were rerun in a clean export using the existing matching Vitest toolchain. The Rust pressure fixture supplies the newer ModExt default. The checks skip proposed APIs absent from this revision, including limiter setup and the note admission return value. Keep the tests you agree with, port the smallest corresponding source change, regenerate Wasm when needed, and rerun the originals and the selected cases. The diagnostic patches are specific to this revision. Do not apply them to the Labs branch, which already has its own coverage.
