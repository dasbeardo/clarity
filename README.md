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

## Commands

Type `/` on an empty line, or press Cmd/Ctrl+P anywhere, for the command
palette: *New* sections, the seven starters (*Open Starter: ...*), *Save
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
