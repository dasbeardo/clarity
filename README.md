# Clarity

Clarity is a synthesizer you play in the browser and build by writing. You
type the instrument as a few lines of indented text. Each line becomes
sound, every number gets a control in the panel beside the text, and a
keyboard runs along the bottom. Play it with your computer keys or a MIDI
controller.

Try it at **https://npyati.github.io/clarity/**

## An instrument

```clarity
oscillator lead
  wave sawtooth
  pitch 0
    modulation vibrato

lfo vibrato
```

A sawtooth oscillator with vibrato: the `lfo` named `vibrato` moves the
oscillator's pitch. Change `sawtooth` to `square` and the next note you play
sounds different. Drag a slider in the panel and the number in the text
changes with it: the text is always the instrument.

## Playing

- Click the keyboard strip along the bottom, then play your computer keys.
  The letter rows are notes, chromatic from C3 on Z. Esc goes back to the
  text.
- A `key` section turns a key into a chord key: hold it and play roots with
  the other hand. The starting document puts chords on 1 to 8.
- A `play` section strums or arpeggiates held chords and `bass` adds a bass
  line under them; both keep time with `master` `tempo`.
- MIDI works without setup: notes with velocity, pitch bend (range set by
  `master` `bend`), the sustain pedal, pads on channel 10 (`pad 1` to
  `pad 16`, held like chord keys) and knobs (`cc 74` with `controls cutoff`
  drives a variable across its range).
- The display under the right pane switches between Terrain and Trace when
  you tap it. A `display` section colours Terrain: `front pink` fills the
  front slice, and `slices colors` gives each slice the next palette colour,
  which it keeps as it moves back (or name them: `slices pink blue yellow`).

## Writing

Sections start at the left margin, their attributes are indented two
spaces, and a `modulation` line under an attribute is indented four.

- **Sound:** `oscillator`, filters (`lowpass`, `highpass`, `bandpass`,
  `notch`), effects (`delay`, `reverb`, `distortion`, `pan`) and
  `compressor`. `master` names the filter, effect and compressor the whole
  instrument goes through; an oscillator's own `filter tone` gives each of
  its notes a filter.
- **Movement:** `lfo`, `envelope` and `noise`, plus the built-in sources
  `velocity`, `key` and `bend`. Almost every number can take a `modulation`, at a
  depth (`modulation vibrato * 0.5`) that can itself be a variable.
- **Variables:** `variable cutoff = 2000 [200, 8000]` is a value with a
  range. Attributes can use it by name or in math (`cutoff * 2`), and a
  modulation under a variable moves everything that uses it.
- **Chords:** `chord major7`, or semitones such as `chord 0 4 7`, under
  `master`, a `key` or a `pad`. `master` also sets `voicing`, `leading` and
  `register`.
- **Inheritance:** an oscillator without its own `attack`, `decay`,
  `sustain` or `release` uses master's.
- **Loudness:** `master` `balance on` (the default) turns big chords down
  so they don't swamp single notes; `limiter on` catches peaks.
- **Mistakes:** an unknown word, a missing name or a bad value is
  underlined with the reason, and numbers out of range are clamped with a
  warning. `#` starts a comment, on its own line or after a value.

The full reference is in the app: open the command palette and choose
*Syntax Cheatsheet*, or *Help* for the short version.

## Loops and songs

The sequencer under the panes plays a loop written in the document. Choose
**+ loop** in the top bar to start one. The sequencer, its notation and the
First Light starters are by Corey (dasbeardo).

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

### Tracks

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

One document holds one loop with up to eight tracks of 256 steps each. Loop chords follow master's `voicing`, and with `leading on` each chord moves to the next by the smallest steps, staying near the octave it is written in. Strum, arpeggio and bass settings apply to the live keyboard only.

### Arrange a song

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

### Named phrases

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

### Give a track its own sound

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
- An oscillator-based instrument uses its own oscillators. Add filters, pan or modulation inside it. Attack, decay, sustain and release each fall back to the master setting if omitted. Use unique component names across the document. Put reverb and delay on the shared master output.
- Switching instruments during playback takes effect when that track next repeats. The keyboard can try the new sound immediately. Choose **global patch** or remove the assignment to use the main sound.

### Kalimba and Aurora

Open **starters → Daybreak** and press **play**. The first two beats are Kalimba alone. Aurora holds the harmony underneath. Move **dawn** to change the hardness of the strike and the brightness of the pad at once. **Unlink** keeps the current value on that line and lets the other voice keep following the variable.

In **First Light**, try **+ kalimba** on **keys** and **+ aurora** on **horizon**. Each choice writes an editable instrument into the document. Pick a track to play its sound on the keyboard or MIDI. Without a loop, put the cursor in a voice's definition to play it.

A named instrument can contain one `voice kalimba` or `voice aurora` in place of oscillators. Type either name after `voice` or insert the instrument with **/**. Indent controls two more spaces. Each accepts a number from 0 to 100, a variable such as `mallet dawn`, or an expression. Omitted controls use the defaults below.

| Voice | Controls and defaults |
| --- | --- |
| Kalimba | `mallet 62` strike hardness · `ripple 25` beating · `linger 57` ringing time · `sink 7` downward bend |
| Aurora | `glow 56` brightness · `halo 37` resonance · `drift 30` detuning · `surge 43` swell |

Both voices use their own envelopes. Set instrument stages explicitly to shape the sound further. The master volume, processors and effects still apply. These [h1 voices](vendor/h1/README.md) need AudioWorklet and WebAssembly over HTTPS or localhost. Recipients need a version of Clarity that supports these voices.

## Commands

Type `/` on an empty line, or press Cmd/Ctrl+P anywhere, for the command
palette: *New* sections, the starters (*Open Starter: ...*), *Save
Instrument*, *Copy Share Link*, *Format Document*, recording, text size and
layout.

- Your document saves in the browser as you type. *Save Instrument*
  (Cmd/Ctrl+S) names it and adds it to your library; *Open Instrument*
  switches between saved ones.
- *Copy Share Link* puts the whole instrument, compressed, into a URL.
  Opening a link, a starter or another instrument never loses unsaved work:
  it is kept in the library as "untitled" with a date, and a notice under
  the editor offers to go back.
- *Start Recording* captures the output; *Stop Recording & Download* saves
  it as a .webm file.

## Running it locally

You need Node.js 22 or later.

```sh
npm ci          # install
npm run dev     # start at http://localhost:5173
npm test        # run the tests
npm run build   # build the static site into dist/
```

Running locally also turns on the Claude panel (the *claude* button, or
Cmd/Ctrl+J): a chat with [Claude Code](https://claude.com/claude-code) that
edits the instrument as you watch. It needs the `claude` command installed
and signed in, works only on the development server, and answers only
requests from the page on your own machine. On the published site the
button explains how to set this up instead.

Pushing to `main` tests, builds and publishes the site through GitHub
Actions.

## How it is built

[ARCHITECTURE.md](ARCHITECTURE.md) walks through the modules and how a
line of text becomes sound.

Built in 2026 by Nick Pyati.
