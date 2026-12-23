# Hot Mix · Oscillator comparisons

For the latest series, see [the attack tests](ATTACKS.md) and [instrument study](../music/README.md).

See [the five builds compared](LEAN.md) for measurements and patch choices. The upper correction deliberately changes three waves compared with stock. Use `edges` for that comparison and `exact` against the previous upper build.

The probes run outside the app. Use Node 22, the locked npm packages and a Rust installation with wasm32-unknown-unknown. Run from the repository root in a disposable checkout. The comparison uses the same Rust compiler on both sides. No audio device or network is needed with dependencies installed.

```sh
dir=audit/oscillators/runs
mkdir -p "$dir/stock" "$dir/profile"
for name in stock profile; do
  git archive 1788b75 dsp scripts src/engine/dsp package.json | tar -xf - -C "$dir/$name"
done
(cd "$dir/stock" && npm run build:dsp)
(cd "$dir/profile" && CARGO_PROFILE_RELEASE_STRIP=none npm run build:dsp)
node audit/oscillators/profile.mjs > "$dir/profile.json"
npm run build:dsp
node audit/oscillators/check.mjs stock current edges
node audit/oscillators/bench.mjs stock current main 4 > "$dir/main.json"
node audit/oscillators/bench.mjs stock current upper 4 > "$dir/upper.json"
```

The reference is [Nick Pyati’s 1788b75](https://github.com/npyati/clarity/tree/1788b75201def7782bd0ec53dc6fee18e82955ba). Replace the ref to compare another compatible revision. Keep the named profile build out of the timing and size measurements. A named run directory contains a checkout’s src/engine/dsp JS files with its regenerated kernel. Only the label current uses the running checkout.

- **Profile** samples the Wasm stack while 64 Linden notes sustain at 96 kHz. Record counts as a guide to expensive work. Inlining, code layout and timer sampling limit attribution.
- **Signal** compares both output channels, completion IDs and blocks at 44.1, 48 and 96 kHz. The cases include a decoded sample, five waves and Linden, partial blocks, a release cap, live edits, two glides, expression, overrides and retriggering. Exact requires no numerical difference. The sine mode permits a relative RMS difference below 1e-8 and peak error below 1e-6 for Linden and sine. The edges mode also allows the three deliberately changed discontinuous waves, which need their own spectral tests.
- **Time** alternates order on every trial. Stderr shows median block ms, p99 as a percentage of a 128-frame deadline and total missed deadlines. JSON includes per-trial values. Each main trial times 1,200 blocks after 192 warmups. The attack case instead times 50 fresh sets of 24 blocks, including scheduled starts. The upper suite measures 600 blocks per trial. Use quick with two trials for exploration only. Avoid concurrent builds and benchmarks.
- Each timer includes one Synth.render and takeEnded, including stereo copies. It excludes object construction, host scheduling, master effects, browser scheduling and hardware I/O. A deadline miss in this isolated test is a warning. A pass does not guarantee a glitch-free device.

## Preserve the upper sound

Use the same local checkout as above. The two additional labels use the earlier efficiency build and the first four-sample correction. If local commit IDs are unavailable, extract the matching source into those directories and rebuild. Archive in a clean directory per run. All older copies need the DSP source tree, build scripts and kernel wrapper.

```sh
dir=audit/oscillators/runs
for label in fast reference; do
  rev=782a667
  if [ "$label" = reference ]; then rev=9260202; fi
  mkdir -p "$dir/$label"
  git archive "$rev" dsp scripts src/engine/dsp package.json | tar -xf - -C "$dir/$label"
  (cd "$dir/$label" && npm run build:dsp)
done
node audit/oscillators/check.mjs reference current exact
node audit/oscillators/high-check.mjs reference current
node audit/oscillators/memory.mjs stock fast reference current
node audit/oscillators/bench.mjs reference current moving 4 > "$dir/moving.json"
node audit/oscillators/bench.mjs reference current attack 10 > "$dir/attack.json"
node audit/oscillators/spectrum.mjs > "$dir/spectrum.json"
node audit/oscillators/listen.mjs
```

- **High notes.** Require zero differing numerical values across both channels, identical completion IDs per block and no stuck voices. Scheduled pitch changes cross both blend limits, the point where neighboring edges overlap and Nyquist. Host chunks vary between 1 and 257 frames. Pulse width, pan width, spread and bend change during play.
- **Memory.** Allocate one synth in a fresh module and read linear memory before and after construction. Separately compile a small native executable per revision. Its counting allocator forwards to the system allocator, measures retained requested bytes for a boxed synth and checks that scheduling, rendering and releasing 64 notes allocate nothing after patch setup. It also checks that dropping the synth returns to the initial allocation count in bytes. This measures neither stack usage nor process footprint.
- **Moving notes.** Schedule two glides three and five samples past block boundaries. Travel from 2,637 to 7,043 to 1,763 Hz at 48 kHz, with slight offsets between notes. Double these frequencies at 96 kHz to hold cycles per sample constant. Pulse duty alternates between 23% and 77% every 20 blocks. Scheduling and parameter writes are outside the timer. Rendering their consequences is inside it.
- **Attack.** The dedicated run saves each late block with its zero-based index within the 24-block strike. Inspect the raw data for rare outliers even when p99 looks healthy.
- **Timeline.** The command below rotates five builds across five trials per case. It measures 600 blocks per trial, so the glides take half as long as in the moving suite. Extra labels follow the trial count and appear between the first two engines in the output. For two builds just omit the extra labels and use an even trial count.
- **Muted browser check.** Start Vite on localhost. Open `/audit/oscillators/browser/probe.html` and then the same URL with `?pulse`. Click each test. The downstream worklet inspects the left input, writes zeros to all output channels, checks for silent sustain blocks and non-finite values, and waits for a silent tail and 14 unique ended IDs. It cannot detect device underruns or establish live CPU headroom.

This folder includes a [renderer-only patch](renderer.patch) for the `fast` base. Prepare the `classic` directory in a disposable folder outside any Git working tree so Git applies paths relative to that folder. This label means the optimized Rust renderer with the old edges. The separate Web Audio engine is outside the test.

```sh
tmp=$(mktemp -d)
patch="$PWD/audit/oscillators/renderer.patch"
git archive 782a667 | tar -xf - -C "$tmp"
(cd "$tmp" && git apply --check "$patch" && git apply "$patch" && npm run build:dsp)
mkdir -p "$dir/classic/src/engine"
cp -R "$tmp/src/engine/dsp" "$dir/classic/src/engine/"
cp -R "$tmp/dsp" "$dir/classic/"
node audit/oscillators/check.mjs fast classic exact
node audit/oscillators/high-check.mjs fast classic
node audit/oscillators/bench.mjs stock current timeline 5 fast reference classic > "$dir/timeline.json"
```

For a separate check on clustered outliers, run `node audit/oscillators/attack-pairs.mjs reference current` with Node 22.23.2 or a version supporting `process.threadCpuUsage`. The two synths take turns going first on each corresponding block and each attack. After 25 warm-up groups this measures 500 groups × 24 blocks per engine. Elapsed time includes descheduling. The calling thread's user and system time excludes time off CPU and includes the clock calls. Keep the two metrics separate. A slower thread or an interrupted render can both miss the real deadline.

Pass `reuse` as the third argument to `attack-pairs.mjs` to keep one synth per engine, reuse the per-note overrides, and stop every voice between groups. The seven extra render calls after each group are outside the timer. They cover the stop fade and check all 64 completions. The random streams can now continue across groups. Repeat with engine labels reversed to check order effects.
