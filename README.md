# Clarity

A text-based polyphonic synthesizer for the browser. Define your instrument by editing structured text that dynamically generates the user interface.

Built in 2026 by Nick Pyati.

## Quick Start

1. `npm install` (first time only), then `npm run dev`
2. Open the printed local URL in a web browser
3. Edit the text in the left pane to configure your synthesizer
4. Adjust the controls in the middle pane. Click the keyboard strip at the bottom or press Cmd/Ctrl + K in the editor to play.

Your document autosaves to the browser and is restored on reload. Use the
`/` command palette's "Reset to Seed Document" to start over.

To build the deployable static site: `npm run build` (output in `dist/`).
Tests: `npm test`.

## Text Syntax

Clarity uses a simple indented text format to define your instrument. Non-indented lines define sections, and indented lines (2 spaces) define parameters within those sections.

### Oscillators

Define oscillators to create the sound:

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

**Parameters:**
- `wave` - Waveform type: sine, square, sawtooth, triangle
- `octave` - Octave offset: -2 to 2
- `detune` - Fine pitch adjustment in cents: -100 to 100 (100 cents = 1 semitone)
- `volume` - Volume level: 0 to 100
- `attack` - Attack time in milliseconds
- `sustain` - Sustain level: 0 to 100
- `release` - Release time in milliseconds

### LFOs (Low Frequency Oscillators)

To add vibrato, indent `modulation` under the oscillator’s `pitch` setting.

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

**Parameters:**
- `rate` - LFO frequency in Hz
- `depth` - Modulation depth in cents
- `wave` - LFO waveform: sine, square, sawtooth, triangle

### Named Envelopes

Use a named ADSR envelope to bend the pitch at the start of each note.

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

With `depth 100`, the pitch rises a semitone over 50 ms and returns to the played note over 200 ms.

### Global Settings

Set the volume, amplitude envelope and default chord on `master`.

```
oscillator main
  wave triangle

master
  volume 80
  attack 100
  decay 100
  sustain 70
  release 500
  chord major
```

- **Attack**: Time (ms) to reach peak amplitude from 0
- **Decay**: Time (ms) to decay from peak to sustain level
- **Sustain**: Level (0-100%) to hold while note is pressed
- **Release**: Time (ms) to fade to 0 after note is released
- **Chord** - Try `none`, `minor`, `sus2`, `sus4`, `major7`, `minor7`, `dominant7`, `diminished` or `augmented`.

**Filter (Low-Pass):**
```
oscillator main
  wave sawtooth

lowpass tone
  frequency 2400
  resonance 1

master
  filter tone
```

- `frequency` - Cutoff frequency in Hz, from 20 to 20000
- `resonance` - Q factor from 0.0001 to 20. Higher values give more resonance.

### Note-Specific Configuration

Apply settings to specific notes or note classes:

```
oscillator main

note c4
  chord minor

note c
  chord major
```

Use `note c` for every C and `note c4` to override the chord on middle C.

A compressor inside `note c4` acts only on middle C. Its attack and release times are in seconds.

```
oscillator main

note c4
  compressor gentle
    threshold -20
    ratio 12
    knee 30
    attack 0.003
    release 0.25
```

### Key Definitions

Define special keys that apply modulation when held:

```
oscillator main

lfo vibrato
  rate 5
  depth 20

key f
  pitch 0
    modulation vibrato
```

Hold F before playing a note to add vibrato. Release F to play new notes without it.

**Behavior:**
- Keys with definitions don't play notes themselves
- They act as real-time modulation controls
- Multiple keys can be defined with different LFOs

### Chord Keys

A key with a `chord` is a chord key: hold it with one hand and play roots with the other. The most recently pressed chord key wins, and changing chord keys while holding a root re-voices the held notes straight away. The on-screen keyboard shows each chord key's chord under its letter.

```
oscillator main

key 1
  chord major
key 2
  chord minor7
key w
  chord major
  mode strum
```

A held key's chord overrides note and master chords. `mode` (chord, strum, arp) overrides the play section while the key is held.

### Voicing

Set on `master`:

- `voicing` - close, open (second tone up an octave), drop2 (second-highest down an octave), spread (root down an octave)
- `leading on` - each chord picks the inversion that moves least from the last one
- `register c4` - keeps chords centred near this note, whatever key you play
- `tempo 100` - beats per minute for arpeggios and bass rhythms

Custom numeric chords (`chord 0 4 7 11`) are played exactly as written: no voicing applies.

### Play (strum and arpeggio)

```
oscillator main

master
  chord minor7

play
  mode arp
  strum 30
  direction up
  rate 1/16
  octaves 2
  gate 80
```

Change `mode arp` to `mode strum` for a 30 ms delay between tones. For arpeggios, `rate` sets the step as a fraction of a bar and `gate` sets the percentage of each step that sounds.

### Bass

An automatic bass line that follows the root you play:

```
oscillator main

bass
  mode root
  octave -1
  rhythm 1/4
```

Try `mode fifth` to alternate the root and fifth, or `mode off` to disable the bass. Set `rhythm` to a fraction of a bar for repeated notes or `0` for held notes.

Choose which oscillators sound where with `plays` on an oscillator: `chord`, `bass`, or `both` (the default).

### Variables

Create reusable values:

```
variable rise = 150
variable tail = 800

oscillator main
  attack rise
  release tail

master
  attack rise
  release tail
```

## Playing Notes

### Virtual Keyboard

Click the virtual keyboard panel and use your computer keyboard:

**Bottom row (Z-/):** C3 to A3 (chromatic)
**Home row (A-;):** A#3 to G4 (chromatic)
**Top row (Q-P):** G#4 to F5 (chromatic)
**Number row (1-0):** F#5 to D#6 (chromatic)

### MIDI Support

Connect a controller and allow MIDI access in a browser that supports Web MIDI.

## Features

### Polyphonic Playback
Play multiple notes simultaneously with independent envelopes.

### Dynamic UI Generation
The middle pane updates in real-time as you edit the text.

### Syntax Highlighting
Keywords, values, and parameters are color-coded for easy reading.

### Command Palette
Press `/` at the start of a line or Cmd/Ctrl + P anywhere in the editor to open the command palette.

**Available Commands:**
- **New Oscillator** - Create a new oscillator with default settings
- **New Lfo** - Create a new LFO with default settings
- **New Envelope** - Create a named envelope for modulation
- **New Key** - Create a key definition for dynamic modulation
- **New Note** - Create a note-specific configuration
- **New Variable** - Create a reusable variable
- **New Master** - Set volume, envelope, chord and tempo
- **New Lowpass** - Create a low-pass filter
- **New Compressor** - Create a compressor section
- **New Play** / **New Bass** - Add a play or bass section
- **Open Starter: ...** - Open one of the starter instruments (MIDI Controller, Chord Pad, Strummed Keys, Arp Pluck, Bass and Chords, Plain Lead, Drift)
- **Save Instrument** / **Save Instrument As…** - Save this document to your instrument library (Cmd/Ctrl + S)
- **Open Instrument: ...** - Switch to a saved instrument; the current one is saved first
- **Delete Instrument: ...** - Remove a saved instrument
- **Toggle Top Bar** - Show or hide the bar with the wordmark and links (share, starters, help, claude); hiding it brings back the pane headers
- **Toggle Ruled Panes** - Switch between one open sheet and three panes divided by rules
- **Format Document** - Tidy indentation, spacing and blank lines (Shift + Alt + F)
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
6. **Save Your Work:** Copy the text to save your instrument configurations

## Section colours

Every section has a colour that follows it around: the underline on its heading in the editor, its card in the panel, and the keys it defines on the keyboard strip. Set one with a `color` line:

```
oscillator lead
  color pink
```

The palette is `yellow`, `blue`, `green`, `red`, `pink` and `orange`; any CSS colour works too. Sections without a `color` line are coloured automatically, taking whichever palette colour is used least, and the palette's **New ...** commands write the next free colour for you. (Colour themes are put away for now; the theme code is still in `src/ui/themes.js`, behind `THEMES_ENABLED`.)

## Credits

- Interface type: [Archivo](https://github.com/Omnibus-Type/Archivo) by Omnibus-Type, under the SIL Open Font License 1.1.
- Section names: [Fredoka](https://github.com/hafontia/Fredoka-One) by the Fredoka Project Authors, under the SIL Open Font License 1.1.
- Code type: [JetBrains Mono](https://www.jetbrains.com/lp/mono/) by JetBrains, under the SIL Open Font License 1.1.
- All three fonts are served from npm through [Fontsource](https://fontsource.org).

## Browser Compatibility

Clarity uses the Web Audio API and works best in:
- Chrome/Edge (recommended)
- Firefox
- Safari
