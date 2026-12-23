# Hot Mix · Oscillator comparisons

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
node audit/oscillators/check.mjs stock current exact
node audit/oscillators/bench.mjs stock current main 4 > "$dir/main.json"
node audit/oscillators/bench.mjs stock current upper 4 > "$dir/upper.json"
```

The reference is [Nick Pyati’s 1788b75](https://github.com/npyati/clarity/tree/1788b75201def7782bd0ec53dc6fee18e82955ba). Replace the ref to compare another compatible revision. Keep the named profile build out of the timing and size measurements. A named run directory contains a checkout’s src/engine/dsp JS files with its regenerated kernel. Only the label current uses the running checkout.

- **Profile** samples the Wasm stack while 64 Linden notes sustain at 96 kHz. Record counts as a guide to expensive work. Inlining, code layout and timer sampling limit attribution.
- **Signal** compares both output channels, completion IDs and blocks at 44.1, 48 and 96 kHz. The cases include a decoded sample, five waves and Linden, partial blocks, a release cap, live edits, two glides, expression, overrides and retriggering. Exact requires no numerical difference. The sine mode permits a relative RMS difference below 1e-8 and peak error below 1e-6 for Linden and sine. The edges mode also allows the three deliberately changed discontinuous waves, which need their own spectral tests.
- **Time** alternates order on every trial. Stderr shows median block ms, p99 as a percentage of a 128-frame deadline and total missed deadlines. JSON includes per-trial values. Each main trial times 1,200 blocks after 192 warmups. The attack case instead times 50 fresh sets of 24 blocks, including scheduled starts. The upper suite measures 600 blocks per trial. Use quick with two trials for exploration only. Avoid concurrent builds and benchmarks.
- Each timer includes one Synth.render and takeEnded, including stereo copies. It excludes object construction, host scheduling, master effects, browser scheduling and hardware I/O. A deadline miss in this isolated test is a warning. A pass does not guarantee a glitch-free device.
