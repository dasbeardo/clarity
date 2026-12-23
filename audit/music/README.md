# Hot Mix · Six voices

Start with **Filament**. Try a blind switch while the melody repeats an octave higher. Then try **First Light · Lift**. Turn down before the high notes. For the song, compare the last chorus from 1:26.4 in the two First Light arrangements.

## Which difference are you hearing?

The phrase buttons compare Nick Pyati’s original Rust synth at 1788b75 with the updated renderer at d1092d2. A third build, 35382ce, already has the new upper register. It is the reference for the [performance changes](../oscillators/ATTACKS.md). All six phrases matched that reference across 5,424,000 floating-point channel values before level matching or conversion to WAV. Every note ended.

| Phrase | Performance | Updated versus stock |
|---|---|---|
| [Filament](voices/Filament.mix) | A new velocity-sensitive pulse lead with a sine and triangle underneath. Raise glint to bring out the bright pair. | Difference RMS −52.93 dB relative to stock |
| First Light · Lift | The first four bars of the lift phrase on the built-in Plain Lead, transposed up two octaves for this test | Difference RMS −36.10 dB relative to stock |
| [Linden](../oscillators/Linden.mix) | Broken chords at two touch levels | Identical |
| [Wire Native](voices/Wire-Native.mix) | Overlapping plucked figures on the Hot Mix patch, independent of the Wire 05 processor | Identical |
| [Shoal](voices/Shoal.mix) | Four slow chord entrances | Identical |
| [Hull](voices/Hull.mix) | Short bass notes, rests and octaves | Identical |

The difference level describes the entire dry stereo residual, including musical changes. It cannot tell us whether a particular change is audible or preferred. The four identical performances are controls. Other registers of those instruments may behave differently.

The renderer resolves each note through the app’s parser and patch builder. Each take uses the same 48 kHz clock, drift seed, velocities and note times. The player uses 16-bit WAV pairs matched to −24 dBFS RMS for these examples. Both sources start together. The switch crossfades linearly over 15 ms. **Blind switch** shuffles the labels and **Reveal** gives the mapping. This is an informal comparison with no score or saved responses.

## Full songs

All three recordings use the updated application with the synth selected. These mixes keep their own levels and effects. Use the short phrases above to isolate the engine.

| Song | Duration with tail | Rust synth note starts | Browser graph note starts |
|---|---:|---:|---:|
| [First Light · Crossing](full/First-Light-Crossing.mix) | 119.2 s | 650 | 0 |
| First Light · Original, from the built-in Full Song preset | 119.2 s | 78 | 572 |
| [Night Ferry](full/Night-Ferry.mix) | 96.3 s | 768 | 0 |

Crossing keeps all 48 bars, phrases, notes and the tempo of 100 BPM. Linden plays keys, Shoal the pad, Hull bass, Filament melody and Wire Native the glints. Track levels and the shared room change. The original instruments use scoped processors that can route a note to the graph, including with the synth selected. Only glass used the synth in that recording. The counts describe voice starts, independent of downstream effects. Neither mix requires an extra DSP module. Linden, Shoal and Hull come from the Night Ferry study.

## Reproduce locally

Follow the [oscillator setup](../oscillators/README.md) for the stock and current builds. Prepare a second reference under lean with the same compiler. The kit includes a source patch for this reference if the local revision is unavailable. Run in a disposable checkout with Node 22 and the project dependencies installed.

```sh
dir=audit/oscillators/runs
mkdir -p "$dir/lean"
git archive 35382ce dsp scripts src/engine/dsp package.json | tar -xf - -C "$dir/lean"
(cd "$dir/lean" && npm run build:dsp)
npm run build:dsp
node audit/music/phrases.mjs
```

The script checks the score and tempo, exports both takes of each phrase under the ignored runs/music folder and writes results.json. Follow the [offline song instructions](full/README.md) for the three WAV masters. Keep the downloaded names. The following commands use ffmpeg and package the phrases and songs in one HTML file that plays locally in a browser.

```sh
masters=/path/to/masters
for song in First-Light-Crossing First-Light Night-Ferry; do
  ffmpeg -i "$masters/$song.wav" -codec:a libmp3lame -q:a 1 "$masters/$song.mp3"
done
node audit/music/package.mjs "$masters" "$masters/Hot-Mix-Listening.html"
```

The listening page reports the measurements and routing of this specific run. When changing revisions, check the diagnostics and update the labels, comparison text and table before distributing a new study. Keep the generated media outside the app.

## Phone and desktop web build

Use the same source WAVs and MP3s as the offline study. Give the web build an empty directory of its own.

```sh
node audit/music/package.mjs "$masters" /path/to/six-voices --web
```

The resulting directory contains a small index page, eight lossless WAV files for the six phrases and three MP3 songs. Serve it over HTTP with a trailing slash. Only the selected phrase downloads when the listener presses Play. Two identical takes share a single download and decoded buffer. Switching a phrase cancels any pending fetch. A failed or canceled request must never interrupt the next selection. Each full song loads on its own Play button. Labs returned HTTP 200 with the complete MP3 even for a byte range, which prevented Chrome from seeking. A temporary blob URL gives the native player a seekable file. The browser releases the URLs when the document closes.

Check the first visit on touch WebKit and Chrome with audio muted. The page should request no audio at startup. Test all six phrases, the blind switch and reveal, changing selections while loading, retry after a failed request, and playback and seeking for all three songs. For a Labs release, also check the robots header on each file and seek to 45 seconds in each song on the live host. Keep the other studies unchanged.
