# Clarity

A text-based polyphonic synthesizer for the browser. Define your instrument by editing structured text that dynamically generates the user interface.

[Clarity](https://github.com/npyati/clarity) was designed and built by Nick Pyati. This fork explores a multitrack sequencer and four live visualizers.

For a quick listen, open **starters → First Light · Full Song** and press **play**. Choose **horizon** to follow the sustained chords, then **melody** to follow the lead. Tap the visualizer to cycle through Terrain, Pocket, Trace and Memory.

## Quick Start

1. `npm install` (first time only), then `npm run dev`
2. Open the printed local URL in a web browser
3. Click the keyboard strip at the bottom. Hold D for middle C, then try holding 1 for a major chord or 2 for a minor chord.
4. Click a line in the editor on the left. Edit the text or move a control in the middle pane, then press Cmd/Ctrl + K in the editor to play again.
5. Open **starters → Dusk** and press **play** above the keys. To keep using your own sound, choose **+ loop** instead.

Clarity autosaves your draft in this browser and restores it on reload. Press Cmd/Ctrl + S in the editor to save a named instrument. Use **Reset to Seed Document** in the command palette to start over.

A shared link opens a separate draft for that tab. Choose **save a copy** to keep the instrument in your library before closing the tab or selecting **return to my draft**.

Run `npm run build` to build the static site in `dist/` and `npm test` to run the tests.

## Text Syntax

Each example below is a complete instrument. To try one without changing a named instrument, open a starter first and replace its contents with the example.

Start sections at the left margin and indent their parameters by two spaces. Indent `modulation` two more spaces under the parameter it changes.

### Oscillators

An oscillator generates a waveform for each note.

```
oscillator main
  wave sine
  octave 0
  detune 0
  volume 50
  attack 100
  sustain 80
  release 500
```

- `wave` selects `sine`, `square`, `sawtooth` or `triangle`.
- `octave` shifts the oscillator by −2 to 2 octaves.
- `detune` adjusts the pitch by −100 to 100 cents. One semitone is 100 cents.
- `volume` and `sustain` each range from 0 to 100.
- `attack` and `release` set the fade-in and fade-out times in milliseconds.

### LFOs (Low Frequency Oscillators)

For vibrato, use an LFO to vary the pitch around its starting value. Here the pitch moves up and down by 20 cents five times a second.

```
lfo vibrato
  rate 5
  depth 20
  wave sine

oscillator main
  wave sine
  pitch 0
    modulation vibrato
```

### Named Envelopes

An envelope starts each time you play a note. This one raises the pitch by a semitone over 50 ms, then settles back to the played note over 200 ms.

```
envelope sweep
  attack 50
  decay 200
  sustain 0
  release 300
  depth 100

oscillator main
  wave triangle
  pitch 0
    modulation sweep
```

### Global Settings

Use `master` to set the output volume, shape each note and choose a default chord. Try `minor`, `sus4`, `major7` or `none` in place of `major`.

```
oscillator main
  wave triangle

master
  volume 80
  attack 100
  decay 200
  sustain 70
  release 500
  chord major
```

- `attack` sets how long the note takes to reach its peak in milliseconds.
- `decay` sets how long it takes to fall to the sustain level in milliseconds.
- `sustain` sets the held level as a percentage of the peak.
- `release` sets the fade-out time in milliseconds after you let go.

### Low-Pass Filter

Name the filter, then route the master output through it with `filter tone`. Lower `frequency` to soften the sound. Raise `resonance` to emphasise frequencies near the cutoff.

```
oscillator main
  wave sawtooth

lowpass tone
  frequency 2400
  resonance 2

master
  filter tone
```

The cutoff ranges from 20 to 20000 Hz. Resonance ranges from 0.0001 to 20.

### Note-Specific Configuration

Use `note c` for every C and `note c4` for middle C only. The more specific chord takes precedence.

```
oscillator main
  wave sine

note c
  chord major

note c4
  chord minor
```

You can also put a processor inside a note. Here a compressor reduces loud peaks on C4 only. Compressor attack and release times are in seconds.

```
oscillator main
  wave triangle

note c4
  compressor gentle
    threshold -20
    ratio 4
    knee 30
    attack 0.003
    release 0.25
```

### Key Definitions

Hold F before playing a note to raise it by two semitones. Release F to play subsequent notes at their usual pitch. F acts as a modifier and makes no sound on its own.

```
oscillator main
  wave sine

key f
  pitch 200
```

### Chord Keys

Hold a chord key with one hand and play roots with the other. Changing chord keys while holding a root immediately re-voices the chord. The most recently pressed modifier wins. The keyboard strip shows each chord under its key.

```
oscillator main
  wave triangle

key 1
  chord major
key 2
  chord minor7
key w
  chord major
  mode strum
```

A held key's chord overrides note and master chords. Its `mode` (`chord`, `strum` or `arp`) overrides the main `play` section. Try W for a strummed major chord.

### Voicing

Set these parameters on `master`.

- `voicing` - close, open (second tone up an octave), drop2 (second-highest down an octave), spread (root down an octave)
- `leading on` - each chord picks the inversion that moves least from the last one
- `register c4` - keeps chords centred near this note, whatever key you play
- `tempo 100` - beats per minute for arpeggios and bass rhythms

Custom numeric chords (`chord 0 4 7 11`) play exactly as written, without voicing adjustments.

### Loops

Try this two-bar phrase. Watch the last G through the change from a suspended fourth to a dominant seventh. The thick stroke follows the root. The thin strokes below it show the two chords.

```clarity
loop dusk
  step 1/8
  note c4 chord major7 for 4
  note a3 chord minor7 for 3
  rest
  note f3 chord major7 for 4
  note g3
    chord sus4 for 2
    chord dominant7 for 2

master
  tempo 96
  attack 18
  release 360

oscillator felt
  wave triangle
  volume 21
```

Inside a loop, `note c4` plays middle C for one step. At the left margin, `note c4` still defines settings for that key. A step is a fraction of a 4/4 bar, from `1/1` through `1/32` in powers of two. The default is `1/8`. A loop repeats after its last step, even in the middle of a bar.

- **Try** plays the keys over the loop. Press Space with the keyboard focused to start or stop it.
- **Write** stops playback. Each press on the virtual, computer or MIDI keyboard adds one event at the end. Hold a named chord key before pressing the root to write a chord.
- **Extend** adds one step to the selected note or chord. **Rest** adds a gap. **Undo** reverses the last strip edit. The editor's undo and redo history includes these changes.
- Click an event to find its source. When stopped, you also hear a short preview. Type `for 4` after a note, chord or rest to give it four steps.

Stack chord changes under a bare note to carry the shared tones across the change. Their durations add up to the length of the note. Repeat the note on a new line to strike it again.

Sound controls stay live. Changes to a single phrase take effect when it repeats. If the score has an error, the last valid music keeps playing while you fix it. Stop is always available.

#### Tracks

Open **starters → First Light**. Press **play**, then choose **horizon**. Watch the long G as the bass and melody enter. Click the speaker beside a track to take it out of the mix. Click again to hear it whenever the song calls for it.

Try this shorter example. Every track starts together. The high G lasts two bars. The bass plays twice and the three-step pulse walks across the beat.

```clarity
loop crossing
  step 1/8
  track horizon
    volume 28
    note g4 for 16
  track bass
    note f2 for 4
    note c3 for 4
  track pulse
    step 1/16
    volume 60
    note g3 for 2
    rest

master
  tempo 100

oscillator felt
  wave triangle
  volume 25
```

- Choose **+ track** to keep your phrase as **main** and start writing a second part. Change a track's name in the score. Select a track by its name in the strip or by moving the cursor into its lines.
- The smaller lines show one repeat of each part. The large ruler, step size, volume and keyboard entry follow the selected part. A track inherits the loop's step size unless it sets its own. Volume runs from 0 to 100 and defaults to 100. The speaker button is a temporary mute and leaves the score untouched.
- Edit a track while listening. Its notes, step size and volume change on its next repeat. The other tracks carry on. Changing the master tempo restarts all named tracks together on the next bar.

One document holds one loop with up to eight tracks of 256 steps each. Loop chords play in close root position. The live keyboard keeps its own voicing, bass, strum and arpeggio settings.

#### Arrange a song

With named tracks in the loop, choose **+ song** to write a first arrangement in the editor. Each row gives a duration followed by the tracks to hear. Read the rows from top to bottom.

```clarity
song
  1 bar air
  2 bars air pulse
  2 beats pulse
  2 beats air pulse

loop dawn
  track air
    step 1/1
    note g4 for 4
  track pulse
    step 1/4
    note c3
    note e3
    rest

oscillator soft
  wave sine
  volume 25
```

The G rings through the first three bars without a new attack. It drops out for two beats and returns for the final two. The pulse keeps counting during its silent first bar, so it enters on E.

- One bar is four beats. Use positive whole numbers of either unit, up to 4096 bars in total. A song can go before or after the loop.
- The small map above the tracks shows the entire song. Each lane follows one track in score order. Click a section to find its row, or **song** to jump to the beginning of the arrangement. The large ruler still follows the selected track.
- A song plays once and lets the last notes ring out. Omit the song block to keep looping. The speaker buttons work independently of the score.
- Notes and instrument assignments still change on the track's next repeat. Changes to the song, tempo or set of playing tracks take effect on the next Play. Include a new track by adding its name to the rows where you want to hear it.

#### Named phrases

Open **starters → First Light · Full Song** and select **melody**. Tap the first chorus on the map, then the last. Both rows call for the chorus, but the last one says `melody.lift`. The accompaniment repeats while the lead climbs higher.

```clarity
song
  2 bars verse: keys air
  2 bars chorus: keys air
  1 bar chorus: keys.lift air

loop light
  track keys
    step 1/4
    phrase verse
      note a3 chord minor for 3
      rest
    phrase chorus
      note c4 chord major for 2
      note g3 chord major for 2
    phrase lift
      note e4
      note g4
      note c5 for 2
  track air
    step 1/1
    note g4 for 5

oscillator soft
  wave sine
  volume 20
```

- A section label such as `verse:` selects that phrase on each listed track that has phrases. Plain tracks like **air** keep their own clocks. Use `keys.lift` to choose a specific phrase on one track. Without a label or override, a song row calls the track's first phrase.
- A named phrase starts on its entrance, repeats as needed and starts fresh if it returns after a gap. Keep the same phrase on adjacent rows to let it carry on. All phrases on a track share its step size, volume and instrument. Each can have up to 256 steps.
- Choose **+ phrase** on a track to move its existing notes into **verse** and write a **chorus**. On an empty track, start with **verse**. Add more phrases through the phrase menu. Change names in the score, including their references in the song.
- When stopped, pick a phrase to edit it. During a song the menu follows the music. Choose **write** to stop on the current phrase. Without a song, the selected phrases loop together.

#### Give a track its own sound

In **First Light**, select **melody** and play a key. The keyboard and the panel now use **reed**. With playback stopped, try **+ glass** in the sound menu. You'll hear a preview. Choose **edit** to find the new instrument in the score. Return to the notes by clicking the track name.

The track names the instrument it plays. The left margin is where you define that sound. Here the bass uses a short triangle wave while the upper part plays the global sine wave.

```clarity
loop evening
  track bass
    instrument pluck
    note c2 for 2
    rest
  track high
    note g4 for 16

instrument pluck
  attack 4
  decay 180
  sustain 24
  release 90
  oscillator string
    wave triangle
    attack 5
    volume 35

oscillator air
  wave sine
  volume 12
```

- Choose an existing name to share its controls across tracks. A **+** in the menu creates an independent definition from a starter sound. Undo once to remove both the new definition and its assignment.
- A named instrument uses its own oscillators. Add filters, pan or modulation inside it. Attack, decay, sustain and release each fall back to the master setting if omitted. Use unique component names across the document. Put reverb and delay on the shared master output.
- Switching instruments during playback takes effect when that track next repeats. The keyboard can try the new sound immediately. Choose **global patch** or remove the assignment to use the main sound.

### Play (strum and arpeggio)

Hold a single note to hear the chord as a two-octave arpeggio. Change `mode arp` to `mode strum` to hear a single strum with 30 ms between tones.

```
oscillator main
  wave triangle

master
  chord minor7
  tempo 100

play
  mode arp
  strum 30
  direction up
  rate 1/16
  octaves 2
  gate 80
```

- `direction` can be `up`, `down`, `random` or, for arpeggios, `updown`.
- `rate` sets the duration of each arpeggio step as a fraction of a bar.
- `gate` sets the percentage of each step that the note sounds.

### Bass

This bass line repeats the root an octave below the note you play. Change `mode root` to `mode fifth` to alternate the root and fifth, or `mode off` to silence the bass.

```
oscillator main
  wave triangle

bass
  mode root
  octave -1
  rhythm 1/4
```

Set `rhythm` to a fraction of a bar for repeated notes or `0` to hold the bass. An oscillator plays both parts by default. Add `plays chord` or `plays bass` to limit it to one part.

### Variables

Use `=` to define a value, then use its name wherever you need it. An optional range in brackets sets the slider limits.

```
variable rise = 150 [0, 1000]
variable tail = 800 [0, 2000]

oscillator main
  wave sine
  attack rise
  release tail

master
  attack rise
  release tail
```

## Playing Notes

### Virtual Keyboard

Click the keyboard strip or press Cmd/Ctrl + K in the editor. Each row runs chromatically from left to right.

- **Bottom row (Z to /)** covers C3 to A3.
- **Home row (A to semicolon)** covers A♯3 to G4.
- **Top row (Q to P)** covers G♯4 to F5.
- **Number row (1 to 0)** covers F♯5 to D♯6. The seed document assigns 1–8 to chords instead.

### MIDI Support

In a browser with Web MIDI support, allow MIDI access and connect a controller. Try the **MIDI Controller** starter for pads, knobs, pitch bend and sustain.

## Features

### Polyphonic Playback
Play multiple notes simultaneously with independent envelopes.

### Dynamic UI Generation
The middle pane shows controls for the section under the cursor. Moving a control updates the text.

### Syntax Highlighting
Keywords, values, and parameters are color-coded for easy reading.

### Command Palette
Press `/` at the start of an empty line or Cmd/Ctrl + P anywhere in the editor.

**Available Commands**
- **New Oscillator** - Create a new oscillator with default settings
- **New Lfo** - Create a new LFO with default settings
- **New Envelope** - Create a named envelope for modulation
- **New Key** - Create a key definition for a performance modifier
- **New Note** - Create a note-specific configuration
- **New Loop** - Add a phrase or jump to the one already in your instrument
- **New Variable** - Create a reusable variable
- **New Master** - Create a master section for volume, envelope, chords and tempo
- **New Lowpass** - Create a low-pass filter
- **New Compressor** - Create a compressor section
- **New Play** / **New Bass** - Add a play or bass section
- **Open Starter: ...** - Open a starter instrument (MIDI Controller, Chord Pad, Strummed Keys, Arp Pluck, Bass and Chords, Plain Lead, Drift)
- **Save Instrument** / **Save Instrument As…** - Save this document to your instrument library (Cmd/Ctrl + S)
- **Open Instrument: ...** - Save the current named instrument and switch to another one
- **Delete Instrument: ...** - Remove a saved instrument
- **Toggle Top Bar** - Show or hide the bar with the wordmark and links (share, starters, themes, help, claude); hiding it brings back the pane headers
- **Toggle Ruled Panes** - Switch between one open sheet and three panes divided by rules
- **Theme** - Choose Splash, one of thirteen two-ink risograph pairs set in Optic, or classic dark and light. Clarity remembers your choice. Append `?theme=splash` for one visit. Splash uses Nick Pyati’s Spray wordmark and palette, with [Archivo](https://github.com/Omnibus-Type/Archivo) and [Fredoka](https://github.com/hafontia/Fredoka-One) from Fontsource under the SIL Open Font License.
- **Increase/Decrease Text Size** - Adjust editor text size
- **Increase/Decrease Line Spacing** - Adjust line spacing

### Keyboard Shortcuts
- Arrow keys: Navigate between lines
- Cmd/Ctrl + Up/Down: Increment/decrement numeric values
- Shift + Cmd/Ctrl + Up/Down: Increment/decrement by 10
- Cmd/Ctrl + K: Focus virtual keyboard for playing notes
- Cmd/Ctrl + S: Save instrument
- Cmd/Ctrl + =: Increase text size
- Cmd/Ctrl + -: Decrease text size
- Cmd/Ctrl + ]: Increase line spacing
- Cmd/Ctrl + [: Decrease line spacing

## Example Configurations

### Simple Sine Wave
```
oscillator main
  wave sine
  volume 50
```

### Pad with Vibrato
```
lfo vibrato
  rate 5
  depth 15
  wave sine

oscillator main
  wave sine
  pitch 0
    modulation vibrato
  volume 50
  attack 800
  release 1200

master
  release 1200
```

### Detuned Saw Stack
```
oscillator saw1
  wave sawtooth
  octave 0
  detune -10
  volume 40

oscillator saw2
  wave sawtooth
  octave 0
  detune 10
  volume 40

oscillator saw3
  wave sawtooth
  octave -1
  volume 30
```

### Dynamic Vibrato Control
```
lfo vibrato
  rate 6
  depth 25
  wave sine

key f
  pitch 0
    modulation vibrato

oscillator main
  wave sine
  volume 50
```

Hold F before playing a note to add vibrato. Release F and play the note again to hear it without vibrato.

## Tips

1. **Start Simple:** Begin with one oscillator and add complexity gradually
2. **Use Variables:** Define common values once and reuse them
3. **Layer Sounds:** Combine multiple oscillators at different octaves
4. **Experiment with LFOs:** Try different rates and depths for various effects
5. **Use Key Definitions:** Create expressive performance controls
6. **Save Your Work** with Cmd/Ctrl + S in the editor, or copy the text to a file for a backup.

## Browser Compatibility

Clarity uses the Web Audio API and works best in:
- Chrome/Edge (recommended)
- Firefox
- Safari
