# Clarity

Clarity is a synthesizer you play in the browser and build by writing. You
type the instrument as a few lines of indented text. Each line becomes
sound, every number gets a control in the panel beside the text, and a
keyboard runs along the bottom. Play it with your computer keys or a MIDI
controller.

[Play Nick Pyati’s original Clarity](https://npyati.github.io/clarity/) · [Choose individual fixes and features](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks)

## Unified edition

See the [focused editor study](docs/FOCUSED.md) for this branch’s local preview, individual changes and compatibility checks.

This fork combines [Nick Pyati’s December update](https://github.com/npyati/clarity/commit/3b18066a94cb0b57297b1099484b14fbc4277e56) with Wire, Parts and Fourths. See [how they fit together](docs/UNIFIED.md) for the code map, build commands and compatibility checks. Start with **starters → First Light · Wire**. Choose the grid beside the keyboard for **Fourths**, or select complete events on one track and choose **hear**. For a different sound, choose **parts…** in the track’s sound menu and turn the dial. A preview leaves the score alone until you choose **keep**.

- [Wire](wire/README.md) is an original plucked-string instrument. Point and hardness shape the next attack. Damp and pair change the strings as they ring.
- [Tape](design/parts/EDITOR.md) previews a sound, notes or both. The [saved part](design/parts/SAVED-PART.md) stays in this browser. Use **copy score** to take it elsewhere.
- [Run it locally](#running-it-locally) and see [live controls](#playing-live). The [selection guide](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks) lists independent repairs for the upstream engine.

> [!WARNING]
> **Experimental voices only.** Daybreak is an original Clarity starter. Its Kalimba and Aurora sounds use code from Jake Handy’s [h1 firmware for the M-VAVE FM-1](https://github.com/dasbeardo/clarity/blob/cbx/clarity-picks/H1.md). Keep the [MIT notice](public/h1-LICENSE.txt) with those assets. Wire and the standalone repairs work independently of h1.

**[Music guide](docs/guide.md)** · Start with one bar, follow the entrances in
First Light, then shape two voices with a single knob. Open **help → Music
guide** or choose **Music Guide** in the command palette to see the diagrams
and open the examples in the editor.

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
  the other hand. The starting document puts chords on 1 to 8. Hold two
  chord keys for one chord (minor and dominant7 make minor7). A chord stays
  for as long as its note sounds, even after you lift the chord key;
  pressing another chord key changes it, keeping the shared tones and bass.
- A `play` section strums or arpeggiates held chords and `bass` adds a bass
  line under them (`mode walk` walks through the chord). Both step on one
  beat of `master` `tempo`, shared with the loop, and start on the next
  step; `sync off` starts them the moment the key goes down instead.
- MIDI works once you choose *Connect MIDI* in the commands: notes with velocity (its curve set by
  `master` `velocity`), aftertouch (`modulation pressure`), pitch bend (range set by
  `master` `bend`), the sustain pedal, pads on channel 10 (`pad 1` to
  `pad 16`, held like chord keys) and knobs (`cc 74` with `controls cutoff`
  drives a variable across its range). A MIDI key can be a chord key by its
  note (`key c1` with `chord minor`), and so can a button that sends a CC
  (`cc 20` with `chord minor7`), so a controller alone can play chords.
- The **Controller** command draws your controller (an Arturia MiniLab
  mkII for now): click a knob, pad, key or strip to choose what it drives,
  and the binding is written into the document. Drawings are data files
  anyone can add: see [src/controllers/README.md](src/controllers/README.md).
  Knob edits follow the latest valid score. Hidden tabs ignore MIDI input.
- The display under the right pane switches between Terrain and Trace when
  you tap it. A `display` section colours Terrain: `front pink` fills the
  front slice, and `slices colors` gives each slice the next palette colour,
  which it keeps as it moves back (or name them: `slices pink blue yellow`).

## Comparing engines

Tap **new engine** or **classic engine** beside **playing** to switch while
the song runs. On a phone, scroll down to the readout. The switch changes
the shared effects and the sound of new notes. It leaves the score alone.
Clarity remembers the choice on this browser. Use `?engine=classic` or
`?engine=new` before the `#` in a link to try either for one visit.

Nick Pyati’s new engine is the default. It adds a custom filter, reverb
and drive, darker echoes and slight tuning differences between oscillators.
If the audio module cannot load, the switch shows **classic engine** and
stays disabled. Try the [listening check](docs/voices/performance.md#comparing-engines)
with Plain Lead, Daybreak and First Light.

## Playing live

Try **First Light**. Press **play**, select **horizon** and choose **+ glass** under **sound**. The new sound joins the sustained G in progress. Press **hold for haze** to hear the original. Release to return to glass.

- **Keep** writes the assignment and any new definition in one undoable edit. **Cancel** leaves the score alone. A sound change affects only the selected part and new keys you play. Notes already under your fingers keep their original sound.
- **Mute** a track with its speaker. Turn on **mute on beat** in **arrange** (**steps** on a phone) to line up changes with the next beat. A coloured line under the speaker means a change is queued. Tap it again before the beat to cancel. Mutes leave the text untouched.
- **Repeat a section** by tapping its name beside the song map during playback. Adjacent rows with the same label repeat together. For an unlabelled row use **repeat**. Tap again to finish the current pass and continue. The map follows the score while the clock counts the full take.
- **Stop** ends the sequence. Use the crossed speaker or press **Esc twice** to silence keys, loops, arpeggios and effect tails together. If the browser interrupts audio, tap **resume**.
- **Record** with the circle in the top bar. It captures the master output, including effects and live comparisons. Tap the square or **stop** beside the timer. Save **WAV**, **compressed** or both before closing the page. Changing apps stops playback and ends the recording. No microphone is involved.

Clarity asks the browser to keep the screen awake during playback and recording. The request ends when both stop. If the browser declines or releases it, the editor can show **Screen may dim or lock**. Keep the page visible throughout the take.

A controller’s All Notes Off affects its own input and channel. The song keeps playing. Use the crossed speaker to silence everything. See the [rehearsal checks](docs/voices/performance.md) for a short soundcheck and timing tests.

## Writing

Sections start at the left margin, their attributes are indented two
spaces, and a `modulation` line under an attribute is indented four.

- **Sound:** `oscillator`, filters (`lowpass`, `highpass`, `bandpass`,
  `notch`), effects (`delay`, `reverb`, `distortion`, `pan`) and
  `compressor`. `master` names the filter, effect and compressor the whole
  instrument goes through; an oscillator's own `filter tone` gives each of
  its notes a filter.
- **Movement:** `lfo`, `envelope` and `noise`, plus the built-in sources
  `velocity`, `key`, `bend` and `pressure`. Almost every number can take a `modulation`, at a
  depth (`modulation vibrato * 0.5`) that can itself be a variable. A delay
  time or lfo rate written in bars or beats (`time 1/8 bar`, `rate 1 beat`)
  follows `master` `tempo`.
- **Playing:** `master` `voices mono` plays one note at a time, and `glide`
  slides each new note in from the last. An oscillator's `unison 5` sounds
  five copies, `spread` cents apart and `width` across the stereo field.
- **Variables:** `variable cutoff = 2000 [200, 8000]` is a value with a
  range. Attributes can use it by name or in math (`cutoff * 2`), and a
  modulation under a variable moves everything that uses it.
- **Chords:** `chord major7`, or semitones such as `chord 0 4 7`, under
  `master`, a `key`, a `pad` or a `cc` button. `master` also sets `voicing`, `leading` and
  `register`.
- **Inheritance:** an oscillator without its own `attack`, `decay`,
  `sustain` or `release` uses master's.
- **Loudness:** `master` `balance on` (the default) turns big chords down
  so they don't swamp single notes; `limiter on` catches peaks.
- **Mistakes:** an unknown word, a missing name or a bad value is
  underlined with the reason, and numbers out of range are clamped with a
  warning. `#` starts a comment, on its own line or after a value.

The full reference is in the docs at
**https://npyati.github.io/clarity/docs/**: a guide to the language, every
attribute with its range and default, and every command. In the app, the
command palette's *Syntax Cheatsheet* has the short version.

## Loops and songs

The sequencer under the panes plays a loop written in the document. Choose
**+ loop** in the top bar to start one. The sequencer, its notation and the
First Light starters are by Corey Bricker.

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
- By default a song plays once and lets the last notes ring out. Omit the song block to keep looping. The speaker buttons work independently of the score.
- Notes and instrument assignments typed into the score change on the track's next repeat. Changes to the song, tempo or set of playing tracks take effect on the next Play. Include a new track by adding its name to the rows where you want to hear it.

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

In **First Light**, select **melody** and play a key. Both the keyboard and the panel use **reed**. Choose **+ glass** in the sound menu. While stopped, Clarity plays a short example. While playing, the part changes in time with the band. Choose **keep glass**, then **edit** to find the new instrument in the score.

Choosing a sound switches the keyboard to Try. With the piano focused, use the left and right arrows to browse, hold Shift to compare, press Enter to keep or Esc to cancel. Editing the score, switching parts or stopping playback closes the preview. The original stays on the track label until you keep a sound.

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

- Choose an existing name to share its controls across tracks. Keeping a **+** choice creates an independent definition from a starter sound. Undo once to remove both the new definition and its assignment.
- An oscillator-based instrument uses its own oscillators. Add filters, pan or modulation inside it. Attack, decay, sustain and release each fall back to the master setting if omitted. Use unique component names across the document. Put reverb and delay on the shared master output.
- Choose **global patch** when the document has a playable global sound. A track without an assignment can be silent in a document that only has named instruments. Typed changes and text undo follow the track’s normal repeat boundary.

### One knob, several settings

Search **commands** for **Daybreak**. Tap the dotted **ripple** label and choose **dawn** under **follows**. Try 9 and 43 for the endpoints. Link **room → mix** the same way, this time from 25 to 8. Moving Dawn now brightens both voices and brings them closer as the reverb fades. The [complete score](docs/voices/daybreak-cc74.txt) starts with the original sound.

Tap **learn** beside Dawn. Turn an absolute MIDI knob, drag the numbered scale or type the CC number. Confirm with **link**. If a different control already uses that CC, confirm the move separately. A hollow tick shows the physical knob. Turn toward the solid handle until they meet. The next movement takes control.

The panel writes ordinary Clarity text. For example, this makes an oscillator louder and dries up its reverb with one move.

```clarity
variable distance = 50 [0, 100]

cc 74
  controls distance

oscillator bell
  wave sine
  volume distance

master
  effect room

reverb room
  mix 60 - distance * 50 / 100
```

To start from scratch, tap a numeric setting’s dotted label and choose **new control**. Give it a name. Link other settings to that name, each with its own endpoints. **Swap** reverses the motion. **Unlink** freezes one setting. Tap the **cc** tag and choose **remove cc** with its number to remove an input. The [performance guide](docs/voices/performance.md#learn-and-pickup) covers live pickup, assignment scope and undo.

### Kalimba and Aurora in this fork

Search **commands** for **Daybreak**, open the experimental starter and press **play**. The first two beats are Kalimba alone. Aurora holds the harmony underneath. Move **dawn** to change the hardness of the strike and the brightness of the pad at once. **Unlink** keeps the current value on that line and lets the other voice keep following the variable.

While the score uses either voice, both **+ kalimba** and **+ aurora** appear under **sound**. To bring one to another score, open **sound → parts… → saved**, save the track and try it in the receiving score. Choose **sound** to keep the receiving notes. Choose **keep** to write the instrument into the document. Pick a track to play its sound on the keyboard or MIDI. Without a loop, choose an instrument in the **keys** menu above the keyboard. Moving the cursor leaves that choice in place.

A named instrument can contain one `voice kalimba` or `voice aurora` in place of oscillators. Type either name after `voice` or, in a score already using one of these voices, insert another with **/**. Indent controls two more spaces. Each accepts a number from 0 to 100, a variable such as `mallet dawn`, or an expression. Omitted controls use the defaults below.

| Voice | Controls and defaults |
| --- | --- |
| Kalimba | `mallet 62` strike hardness · `ripple 25` beating · `linger 57` ringing time · `sink 7` downward bend |
| Aurora | `glow 56` brightness · `halo 37` resonance · `drift 30` detuning · `surge 43` swell |

Both voices use their own envelopes. Set instrument stages explicitly to shape the sound further. The master volume, processors and effects still apply. These [h1 voices](vendor/h1/README.md) need AudioWorklet and WebAssembly over HTTPS or localhost. Share scores with another copy of this fork that supports the same voice names.

## Commands

Type `/` on an empty line, press Cmd/Ctrl+P anywhere, or choose *commands*
in the top bar for the command palette: *New* sections, the starters (*Open Starter: ...*), *Save
Instrument*, *Copy Share Link*, *Format Document*, recording, text size and
layout.

- The top bar shows the open instrument's name, with a dot when it has
  unsaved changes, and for a moment what just happened ("link copied",
  "saved", "recording 0:12").
- Your document saves in the browser as you type. *Save Instrument*
  (Cmd/Ctrl+S) names it and adds it to your library; *Open Instrument*
  switches between saved ones.
- *Save to File* downloads the instrument as a `.clarity` file (plain text);
  *Open File* opens one, and so does dropping a file on the page.
- *Copy Share Link* puts the whole instrument in the URL fragment. If the
  browser cannot compress it, the link is longer and still opens.
  Before opening a link, a starter or another instrument, Clarity keeps
  unnamed work in the library under “untitled” with a date. The notice
  offers to go back. If the save fails, the current document stays open.
- *Start Recording* captures the output; *Stop Recording & Download* saves
  a compressed file (.webm, or .m4a in Safari) and *Stop Recording &
  Download WAV* a full-quality one.
- *Connect MIDI* asks the browser for your MIDI controller. Once allowed,
  it connects by itself on later visits.

## Running it locally

You need Node.js 22 or later.

```sh
npm ci          # install
npm run dev     # start at http://localhost:5173
npm test        # run the tests
npm run build   # build the static site into dist/
npm run check   # run tests, build and verify the packaged audio files and license
```

Running locally also turns on the Claude panel (the *claude* button, or
Cmd/Ctrl+J): a chat with [Claude Code](https://claude.com/claude-code) that
edits the instrument as you watch. It needs the `claude` command installed
and signed in, works only on the development server, and answers only
requests from the page on your own machine. On the published site the
button explains how to set this up instead.

The existing GitHub Pages workflow targets `main`. Local builds and
checks leave the published site untouched.

## How it is built

[ARCHITECTURE.md](ARCHITECTURE.md) walks through the modules and how a
line of text becomes sound. The [selection guide](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks) lists standalone patches, prerequisites and listening checks.

Built in 2026 by Nick Pyati.
