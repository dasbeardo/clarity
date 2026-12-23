# Offline song checks

Start Vite locally from the repository root after rebuilding the DSP. Use a browser with AudioWorklet support in OfflineAudioContext. Open a local path and click **Render song**.

| Local path | Source | Expected note starts |
|---|---|---:|
| `/audit/music/full/?engine=synth&song=crossing` | [First Light · Crossing](First-Light-Crossing.mix), the same 48 bars with five different voices and new mix levels | 650 |
| `/audit/music/full/?engine=synth&song=ferry` | [Night Ferry](Night-Ferry.mix), identical to the original instrument study | 768 |
| `/audit/music/full/?engine=synth&song=light` | First Light · Full Song from the checked-out presets | 650 |

**Download stereo WAV** saves a 48 kHz, 16-bit master with four seconds for releases and room decay. The page runs the app’s parser, transport, track player, synth worklet and master chain offline. It never plays sound. The offline clock pauses every 80 ms so the transport can fill its 100 ms lookahead and flush pending note events. This follows the original engine audit’s song probe. It checks score coverage and routing. It cannot establish real-time headroom.

The JSON counts actual synth and graph starts by instrument. The synth test requires all note starts in Crossing and Night Ferry to reach Rust. For the original First Light, record the split so improvements in routing stay visible. An engine selection can still delegate individual voices to the graph. Pending main-thread completion messages can affect handle counts. A quiet section may be intentional. Random drift, worklet seeds and the room impulse remain as in the application, so repeated renders can differ sample by sample.

Peak, RMS and channel values outside ±1 are measured before WAV conversion. Only peaks exceeding unity trigger a fixed gain reduction across both channels to a sample peak of 0.98. The JSON reports this adjustment in `trimDb`. There is no loudness matching or added limiter.

For automation, click `#render`, wait for `#status` to contain `Ready to download` or `Error`, and read `#diagnostics`. The local Blob link is `#wav`.
