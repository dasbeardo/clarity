# Choose a Hot Mix change

[Engine review](README.md) · [Newer upstream checks](recheck/README.md) · [Listen](https://labs.bdsg.nl/clarity/six-voices/) · [Play](https://labs.bdsg.nl/clarity/play/) · [Earlier Clarity picks](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks)

**Start with chord balance.** Play Cmaj7, preview it, then loop it. With balance on, the live keyboard gives each tone half gain. The other two paths give each tone full gain. Matching the keyboard can make existing chord-heavy arrangements quieter. Check those mixes, a single note and balance off before deciding.

Nick Pyati’s [1788b75](https://github.com/npyati/hotmix/commit/1788b75201def7782bd0ec53dc6fee18e82955ba) is the base for these commits. His newer [418f2e2](https://github.com/npyati/hotmix/commit/418f2e25214cabecd154bbe7eabdc0325c98cb0f) has its own synthesis and performance changes. **Port one behavior at a time.** Use [f4ae1d6](https://github.com/dasbeardo/clarity/commit/f4ae1d6e6125f1f6c981d67cac734a6e36cb2f12) as a record of how the earlier branches fit together. Avoid merging it wholesale or replacing newer files with these versions.

## A starting point for Claude Code

> Work from a clean topic branch on the target revision. Read [the targeted tests](recheck/README.md), reproduce the selected case, and check what the current code already handles. Explain the intended behavior and what could change in an existing mix. Preserve upstream features and tests. Port only the selected change and its prerequisites. Rebuild Wasm for Rust changes, run the relevant checks and report the before and after results, including anything untested. Leave unrelated diagnostics out of the commit.

On the newer engine, preserve per-step parameter locks, slides, ties, recorded timing, MIDI output, scene changes and sends when changing playback. Keep the FM, ring, sync, noise and modulation paths intact. Preserve the ordering of oscillator routes and the modulator extension in the patch format. A modulator can still matter when its own layer is inaudible. Check both linked oscillators and Nick’s fast path for unlinked voices before adopting a shortcut.

## Inspect a single change

In a clean disposable checkout of the target, fetch the review branch once. This example extracts the chord fix and its tests. The final command checks applicability without modifying files.

```sh
git fetch https://github.com/dasbeardo/clarity.git refs/heads/cbx/hot-mix-engine
pick=4fd64716e670f4d683e47aa606bfd024a2f6a468
git show --stat "$pick"
patch=$(mktemp)
git diff "${pick}^" "$pick" -- . ':(exclude)src/engine/dsp/kernel.wasm.js' > "$patch"
git apply --stat "$patch"
git apply --check "$patch"
```

Use this only for ordinary single-parent commits. Inspect the patch even if it applies cleanly. For an unchanged compatible target, `git apply --check "$patch" && git apply "$patch"` applies the reviewed source. If context or architecture has changed, port the behavior by hand. The [newer test patches](recheck/README.md) are for a separate diagnostic checkout. Avoid adding the same tests twice.

Use the locked npm dependencies. For Rust or source-stamp changes, install the `wasm32-unknown-unknown` target, run `npm run build:dsp` and keep the regenerated `src/engine/dsp/kernel.wasm.js` with the matching source. The embedded kernel in each historical commit includes earlier changes from its own branch. Run `cargo test --manifest-path dsp/Cargo.toml`, `npm test` and `npm run build`. On newer Hot Mix, `HOTMIX_RELEASES_SKIP=1 npm run build` checks the current app without assembling older releases.

## Playback, expression and live editing

The [17 repair notes](repairs/README.md) include the original regression cases. Each title below opens the specific note. A listed prerequisite applies to the earlier implementation. Recheck it on your target.

| Commit | Change | What to keep or verify |
| --- | --- | --- |
| [4fd6471](https://github.com/dasbeardo/clarity/commit/4fd64716e670f4d683e47aa606bfd024a2f6a468) | [Chord balance](repairs/chord-balance.md) | Count tones at each attack, including ties and unmute. Leave MIDI velocity alone. |
| [bf028b3](https://github.com/dasbeardo/clarity/commit/bf028b3a0df17a53173a6f24819a491ac0f57ec4) | [Named instruments](repairs/named-modifiers.md) | Two keys can modify the same instrument differently. |
| [df5ff90](https://github.com/dasbeardo/clarity/commit/df5ff9023ea30eec5da9d00432c3069b6b5d2e03) | [First expression](repairs/initial-expression.md) | Send the latest bend and channel pressure before the first note. |
| [da9c265](https://github.com/dasbeardo/clarity/commit/da9c2658a6d53c7a1a142d75a5d9c84a90f91798) | [Wasm freshness](repairs/source-stamp.md) | Include nested Rust modules. Rebuild even for this tooling change. |
| [ca71928](https://github.com/dasbeardo/clarity/commit/ca71928a77e3574ba526cc8ae17486b44895c390) | [Voice stealing](repairs/same-frame-steals.md) | Review the preference for release tails, then strike order for ties. |
| [287ff2c](https://github.com/dasbeardo/clarity/commit/287ff2c257ea2e7cc6d333a9943cfe8c7e11073a) | [Removed layers](repairs/retire-removed-oscillators.md) | An edited note must finish. Restored layers must leave old strikes alone. |
| [ae5998e](https://github.com/dasbeardo/clarity/commit/ae5998eac248befdbb6f58f04d19ba5bf6899da8) | [Queued pressure](repairs/queued-pressure.md) | Remember pressure received before a scheduled start. |
| [aca585b](https://github.com/dasbeardo/clarity/commit/aca585b1e032d1b9b4029d4f0279aeb4e8c7d4ab) | [Pending phrase](repairs/pending-instrument.md) | Let sound edits take effect while the current phrase finishes. |
| [781c4b2](https://github.com/dasbeardo/clarity/commit/781c4b2b36c1c195859285857aed7c0adc4564a2) | [Deleted instrument](repairs/held-instrument.md) | Keep the last valid sound on a held note. |
| [78f116b](https://github.com/dasbeardo/clarity/commit/78f116b7bc280e37d9a638c39e7bdcc2320bcdf4) | [Strike inputs](repairs/strike-inputs.md) | Booking a later strike must leave earlier spread, width and envelope inputs intact. |
| [86ee3fe](https://github.com/dasbeardo/clarity/commit/86ee3fea90f81e5977853307a3b27af0989d572f) | [Mono glide](repairs/mono-glide.md) | Retain the struck key through a glide and a later edit. |
| [c8a583c](https://github.com/dasbeardo/clarity/commit/c8a583cc0d572490aba6eae56c3c477e50aa66d0) | [Completion capacity](repairs/completion-storage.md) | Reserve space before admission. Return refused starts to the host. |
| [28f1e56](https://github.com/dasbeardo/clarity/commit/28f1e56850b8949a64c1f6e8ff5bbd29457dfaf1) | [Pending arrangement](repairs/pending-arrangement.md) | Take [aca585b](https://github.com/dasbeardo/clarity/commit/aca585b1e032d1b9b4029d4f0279aeb4e8c7d4ab) first. Keep edits live while the song waits. |
| [f7a6905](https://github.com/dasbeardo/clarity/commit/f7a690586dddf2a551188ffe193e47e7986c97cd) | [Single-copy slots](repairs/single-copy.md) | Take [78f116b](https://github.com/dasbeardo/clarity/commit/78f116b7bc280e37d9a638c39e7bdcc2320bcdf4) first. Ignore spread and width only where inaudible. |
| [1d265e3](https://github.com/dasbeardo/clarity/commit/1d265e3998a9b33127522368b567df3ca8a58f2d) | [Full event queue](repairs/full-queue.md) | Review which releases, stops and glide targets survive overload. |
| [4da5ee9](https://github.com/dasbeardo/clarity/commit/4da5ee959f30eb8ffac83be3edeaaf0cee763369) | [Repeating pressure](repairs/repeating-pressure.md) | Pair with [ae5998e](https://github.com/dasbeardo/clarity/commit/ae5998eac248befdbb6f58f04d19ba5bf6899da8) so later arp and bass strikes hear the pressure. |
| [1f2e506](https://github.com/dasbeardo/clarity/commit/1f2e5066497b051047896c227b2ba60244600efc) | [Cancelled starts](repairs/cancelled-start.md) | Account for each note exactly once when cancel races the first render. |

## Output and recording

[Measurements and overlap check](output/README.md) · [cfa6263](https://github.com/dasbeardo/clarity/commit/cfa62639a2bdb349f2381b2b0654cdc2ca6ee13d)

| Commit | Change | Decision |
| --- | --- | --- |
| [92ecd3b](https://github.com/dasbeardo/clarity/commit/92ecd3b556e5de8ddb422e7ea2794f28f33a9047) | [Master order](output/order.md) | Put tremolo before limiting. Check chain swaps and newer routing. |
| [84ee44c](https://github.com/dasbeardo/clarity/commit/84ee44c6f1bcd42b5e1255fd05c26040590d7abb) | [Delay edits](output/feedback.md) | Retain the feedback cap through live references and expressions. |
| [6c17a70](https://github.com/dasbeardo/clarity/commit/6c17a7055e097182e8a2bd6409e1de54f76ae8a6) | [Delay tails](output/tails.md) | Take [84ee44c](https://github.com/dasbeardo/clarity/commit/84ee44c6f1bcd42b5e1255fd05c26040590d7abb) first. Check ringing voices, freeze and feedback paths. |
| [ccd6fbc](https://github.com/dasbeardo/clarity/commit/ccd6fbc1b7c59cd1970ba62bd23be4991baccd94) | [Optional limiter](output/limiter.md) | Take [92ecd3b](https://github.com/dasbeardo/clarity/commit/92ecd3b556e5de8ddb422e7ea2794f28f33a9047) first. Listen for 5 ms of lookahead and recovery into the next note. |
| [39637c3](https://github.com/dasbeardo/clarity/commit/39637c3a638de1b56e7c0de171339ade65e1ed64) | [Recording backup](output/recorder-fallback.md) | Keep the compressed take when WAV fails. Label the actual format. |
| [466eb3d](https://github.com/dasbeardo/clarity/commit/466eb3dfc8aa277def0b02cb9340440d5ce72c2a) | [Final PCM block](output/recorder-drain.md) | Take [39637c3](https://github.com/dasbeardo/clarity/commit/39637c3a638de1b56e7c0de171339ade65e1ed64) first. Drain posted samples before saving. Test a suspended audio thread. |
| [4a8b21c](https://github.com/dasbeardo/clarity/commit/4a8b21cc62dd2102a13f4247183036c9b691b93b) | [Pulse helpers](output/pulse-wrapper.md) | Match the synth in the standalone oscillator and offline tone. |

## Renderer

[Benchmark setup](oscillators/README.md) · [e6c1123](https://github.com/dasbeardo/clarity/commit/e6c112395fa436e64c972863d2ec2eb28c91ee2d) · [High-note checks](oscillators/upper.md) · [9260202](https://github.com/dasbeardo/clarity/commit/9260202f1e70dc7bafa70c9239db850138cde28c) · [Memory comparison](oscillators/LEAN.md) · [35382ce](https://github.com/dasbeardo/clarity/commit/35382cecdb8514f0d24cdebb895f1ce76ba1fa8c) · [Attack checks](oscillators/ATTACKS.md) · [ef1fd1c](https://github.com/dasbeardo/clarity/commit/ef1fd1ccd6ce76735ece986b1002840a5a3a19ac)

Decide on the high-note sound separately. The cursor series below was developed **with** the correction. To keep the old sound, retain your edge equations while porting the renderer and compare against your own reference. Run [the exact comparisons](replay.mjs) on the historical branch for context. Those pinned numbers do not measure a newer port.

| Commit | Change | What to check |
| --- | --- | --- |
| [abc3b7b](https://github.com/dasbeardo/clarity/commit/abc3b7b5fcb4b5649d2e91eca66e9b5d28d6297d) | [Silent layers](oscillators/quiet.md) | Keep the release clock and any oscillator driving another source alive. |
| [0ea0cb2](https://github.com/dasbeardo/clarity/commit/0ea0cb2c72370a9fc3ee3f46ea3c25682984dfae) | [Tuning and pan](oscillators/tuning.md) | Invalidate cached values when spread, detune or width moves. |
| [051d382](https://github.com/dasbeardo/clarity/commit/051d382a18c09807d2460555efd169c70262b22e) | [Folded sine](oscillators/sine.md) | Use a numerical tolerance. Rounding can change. |
| [782a667](https://github.com/dasbeardo/clarity/commit/782a66727d448cd9b0cb7db726c9e513daba0397) | [Configured controls](oscillators/controls.md) | Keep smoothing active in silence for installed patches. |
| [371947a](https://github.com/dasbeardo/clarity/commit/371947a541cf2787d884eb6d5b96f10c2c4e3062) | [Optional upper correction](oscillators/upper.md) | Saw, square and pulse change. Listen for softer upper partials and measure cost. |
| [ffd47bb](https://github.com/dasbeardo/clarity/commit/ffd47bb866e4963d0fc36feb57381fe000851faa) | [Unison storage](oscillators/cursors.md) | First of three. Share settings while keeping independent cursors. |
| [d1ed853](https://github.com/dasbeardo/clarity/commit/d1ed8537adedf2a190be546706d0a8be5723ac4a) | [Pitch updates](oscillators/steps.md) | After [ffd47bb](https://github.com/dasbeardo/clarity/commit/ffd47bb866e4963d0fc36feb57381fe000851faa). Check instantaneous glides. |
| [e9f6448](https://github.com/dasbeardo/clarity/commit/e9f6448aa8e7d62525dfb202d4541271255efd10) | [Control spans](oscillators/spans.md) | After [d1ed853](https://github.com/dasbeardo/clarity/commit/d1ed8537adedf2a190be546706d0a8be5723ac4a). Compare different render block lengths. |
| [14cfa9b](https://github.com/dasbeardo/clarity/commit/14cfa9b4bb44c6748d46ef464839cf0f8da06e45) | [Buffer views](oscillators/views.md) | Independent JS change. Exercise partial blocks and growing buffers. |
| [7734a74](https://github.com/dasbeardo/clarity/commit/7734a7484a181b78a59f3706477583c8f0b27586) | [Single-wave mix](oscillators/mono.md) | After [e9f6448](https://github.com/dasbeardo/clarity/commit/e9f6448aa8e7d62525dfb202d4541271255efd10). Preserve stereo layer order. |
| [7b22988](https://github.com/dasbeardo/clarity/commit/7b22988184b91fe21eee9a9a9c19d20a7c34c16b) | [Route index](oscillators/routes.md) | After [e9f6448](https://github.com/dasbeardo/clarity/commit/e9f6448aa8e7d62525dfb202d4541271255efd10). Preserve retired-source checks, route order and live retargeting. |
| [d1092d2](https://github.com/dasbeardo/clarity/commit/d1092d2316fd1e9053bd891b533af0964ba86c74) | [Envelope runs](oscillators/envelopes.md) | Take [7734a74](https://github.com/dasbeardo/clarity/commit/7734a7484a181b78a59f3706477583c8f0b27586) first. Recheck delay, hold, curve, repeat and exact transition samples. |

## Instruments, touch and the Labs build

| Commit | Scope | How to try it |
| --- | --- | --- |
| [738998d](https://github.com/dasbeardo/clarity/commit/738998d80ced06908648728f0396074695fffa62) | [Music](music/README.md) | Open a [voice](music/voices/), [Linden](oscillators/Linden.mix) or [song](music/full/) as a .mix document. No player integration required. |
| [c4a5ce6](https://github.com/dasbeardo/clarity/commit/c4a5ce6c285766cb7667caa47f5b221362373a14) | [Listening study](music/README.md) | Reproduce the dry phrases separately from the [full arrangements](music/full/README.md). |
| [a135e51](https://github.com/dasbeardo/clarity/commit/a135e51ff8f924df45826ff9664b656cdee4c27c) and [7063b53](https://github.com/dasbeardo/clarity/commit/7063b538a68a403aec9908e54a2e36840d3d292c) | [Listening page](music/listen.template.html) | Load on demand and support seeking when a host returns the whole MP3. |
| [ed41317](https://github.com/dasbeardo/clarity/commit/ed41317494059dba09acf082f7af09a54d8f2e0c) | [Blocked storage](repairs/blocked-storage.md) | Verify library and MIDI initialization with storage access denied. |
| [8ed1dd5](https://github.com/dasbeardo/clarity/commit/8ed1dd535bc56be1de12b6f5784845008aee5c01) and [4e75611](https://github.com/dasbeardo/clarity/commit/4e7561128273e2fd24fbb9750226c4bd7bb70966) | [Touch gates](repairs/touch-taps.md) | Take both in order. Very short taps get a minimum duration after patch preparation. Check cancellation and retriggering. |
| [9907ba9](https://github.com/dasbeardo/clarity/commit/9907ba9089acbf0ac16e75ed6f8983318dd4f8ab) | [Playable Labs catalog](../labs/play/README.md) | Optional interface and isolated storage. Use `npm run build:play` on this branch only. |
