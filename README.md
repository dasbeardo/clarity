# Clarity

A text-based polyphonic synthesizer for the browser. Define your instrument by editing structured text that dynamically generates the user interface.

Built in 2026 by Nick Pyati.

## Quick Start

1. `npm install` (first time only), then `npm run dev`
2. Open the printed local URL in a web browser
3. Edit the text in the left pane to configure your synthesizer
4. Use controls in the right pane or play with your keyboard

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
  attack time 100
  sustain level 80
  release time 500
```

**Parameters:**
- `wave` - Waveform type: sine, square, sawtooth, triangle
- `octave` - Octave offset: -2 to 2
- `detune` - Fine pitch adjustment in cents: -100 to 100 (100 cents = 1 semitone)
- `volume` - Volume level: 0 to 100
- `attack time` - Attack time in milliseconds
- `sustain level` - Sustain level: 0 to 100
- `release time` - Release time in milliseconds

### LFOs (Low Frequency Oscillators)

Create modulation sources:

```
lfo vibrato
  rate 5
  depth 20
  wave sine
```

**Parameters:**
- `rate` - LFO frequency in Hz
- `depth` - Modulation depth in cents
- `wave` - LFO waveform: sine, square, sawtooth, triangle

**Apply to oscillators:**
```
oscillator main
  wave sine
  pitch vibrato
```

### Named Envelopes

Create named ADSR envelopes for filter modulation:

```
envelope sweep
  attack time 50
  decay time 200
  sustain level 50
  release time 300
```

**Parameters:**
- `attack time` - Attack time in milliseconds
- `decay time` - Decay time in milliseconds
- `sustain level` - Sustain level: 0 to 100
- `release time` - Release time in milliseconds

**Apply to filter:**
```
filter
  filter frequency 5000
  frequency envelope sweep
```

This modulates the filter frequency using the envelope. Each time you play a note, the filter frequency will follow the envelope curve, creating dynamic filter sweeps. You can also use `resonance envelope` to modulate the filter's resonance (Q factor).

### Global Settings

Global settings use section-based syntax with indented parameters.

**Master Volume:**
```
master
  volume 80
```

**Envelope (ADSR - applies to all notes):**
```
envelope
  attack time 100
  decay time 100
  sustain level 100
  release time 500
```

- **Attack**: Time (ms) to reach peak amplitude from 0
- **Decay**: Time (ms) to decay from peak to sustain level
- **Sustain**: Level (0-100%) to hold while note is pressed
- **Release**: Time (ms) to fade to 0 after note is released

**Filter (Low-Pass):**
```
filter
  filter frequency 20000
  filter resonance 1
```

- **filter frequency** - Cutoff frequency in Hz: 20 to 20000 (20000 = fully open)
- **filter resonance** - Resonance (Q factor): 0.0001 to 20 (1 = flat response, higher = more resonance)

**Compressor:**
```
compressor
  threshold -20
  ratio 12
  knee 30
  attack 0.003
  release 0.25
```

**Global Settings (chord and detune):**
```
global
  chord major
  detune 0
```

- **chord** - Available chords: none, major, minor, sus2, sus4, maj7, min7, dom7, dim, aug
- **detune** - Global tuning offset in cents: -100 to 100 (affects all oscillators)

### Note-Specific Configuration

Apply settings to specific notes or note classes:

```
note c4
  pitch vibrato

note c d e
  chord major
```

### Key Definitions

Define special keys that apply modulation when held:

```
key f
  pitch vibrato
```

When you press and hold the F key (highlighted in orange), it applies the vibrato LFO to any notes you play. Release F to remove the modulation.

**Behavior:**
- Keys with definitions don't play notes themselves
- They act as real-time modulation controls
- Apply/remove LFOs to ongoing notes dynamically
- Multiple keys can be defined with different LFOs

### Chord Keys

A key with a `chord` is a chord key: hold it with one hand and play roots with the other. The most recently pressed chord key wins, and changing chord keys while holding a root re-voices the held notes straight away. The on-screen keyboard shows each chord key's chord under its letter.

```
key 1
  chord major
key 2
  chord minor7
key w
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
play
  mode arp          # chord | strum | arp
  strum 30          # ms between strummed tones
  direction up      # up | down | updown | random
  rate 1/16         # arp step, as a fraction of a bar
  octaves 2         # octaves the arp climbs through
  gate 80           # arp note length, % of the step
```

### Bass

An automatic bass line that follows the root you play:

```
bass
  mode root         # off | root | fifth (alternates root and fifth)
  octave -1         # octaves below the played root
  rhythm 1/4        # 0 holds the note; otherwise a fraction of a bar
```

Choose which oscillators sound where with `plays` on an oscillator: `chord`, `bass`, or `both` (the default).

### Variables

Create reusable values:

```
variable attack 150
variable release 800

oscillator main
  attack time attack
  release time release
```

## Playing Notes

### Virtual Keyboard

Click the virtual keyboard panel and use your computer keyboard:

**Bottom row (Z-/):** C3 to A3 (chromatic)
**Home row (A-;):** A#3 to G4 (chromatic)
**Top row (Q-P):** G#4 to E5 (chromatic)
**Number row (1-0):** F#5 to D#6 (chromatic)

### MIDI Support

Connect a MIDI controller and it will work automatically.

## Features

### Polyphonic Playback
Play multiple notes simultaneously with independent envelopes.

### Dynamic UI Generation
The right pane updates in real-time as you edit the text.

### Syntax Highlighting
Keywords, values, and parameters are color-coded for easy reading.

### Command Palette
Press `/` in the text editor to open the command palette for quick actions.

**Available Commands:**
- **New Oscillator** - Create a new oscillator with default settings
- **New LFO** - Create a new LFO with default settings
- **New Named Envelope** - Create a named envelope for filter modulation
- **New Key** - Create a key definition for dynamic modulation
- **New Note** - Create a note-specific configuration
- **New Variable** - Create a reusable variable
- **New Master** - Create a master volume section
- **New Envelope** - Create a global envelope section
- **New Filter** - Create a low-pass filter section
- **New Compressor** - Create a compressor section
- **New Global** - Create a global settings section (chord and detune)
- **New Play** / **New Bass** - Add a play or bass section
- **Open Starter: ...** - Open one of the starter instruments (Chord Pad, Strummed Keys, Arp Pluck, Bass and Chords, Plain Lead, Drift)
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
  pitch vibrato
  volume 50
  attack time 800
  release time 1200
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
  pitch vibrato

oscillator main
  wave sine
  volume 50
```

Now hold F while playing other keys to add vibrato in real-time!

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
