# How Clarity is built

Clarity is a static site: Vite, vanilla JavaScript, CodeMirror 6 for the
editor and the Web Audio API for sound. There is no backend. The one
server-side piece, the Claude panel's endpoint, exists only on the
development server.

The rule the code is built around: **the text is the instrument.** Every
edit re-parses the whole document into a fresh instance store, and
everything else (the sound, the panel, the editor's colours and
diagnostics) is drawn from that store. A panel control never holds a value
of its own; it edits the number in the text, and the text is parsed again.

## Data flow

```
                 schemas.js  (what exists, its ranges, units, defaults)
                     |
document text ---> parser ---> instance store ---> engine  (sound)
   ^   (CodeMirror)  |               |
   |                 |               +-----------> panel   (controls)
   |                 +--> source map, errors, warnings
   |                          |
   |                          +--> editor: diagnostics, section colours,
   |                                       cursor -> panel focus
   |
   +---- write-back: a slider, MIDI knob or Claude edit changes the text
```

1. **Edit.** `src/editor/editor.js` reports every change. `src/app.js`
   waits 60 ms for typing to settle (`scheduleSync`), then parses.
2. **Parse.** `parser.parse(text)` (`src/dsl/parser.js`) empties the store
   and rebuilds it. Pass 1 reads every line; pass 2 resolves names, since a
   name may be used above the line that declares it, then checks
   modulations, `play` references and unused components. It returns
   `{ success, errors, warnings, sourceMap }`.
3. **Apply.** `engine.applySnapshot()` (`src/engine/engine.js`) brings the
   running audio graph up to date: values change in place, and if the
   master chain's structure changed (a filter added, an effect renamed) a
   new chain is built and crossfaded in. Held notes follow the new values.
4. **Draw.** The panel (`src/ui/panel.js`) is regenerated for the section
   under the cursor, or for everything matching the panel filter. Errors
   and warnings become underlines in the editor
   (`src/editor/diagnostics.js`) and a line under it.
5. **Write back.** Moving a control calls
   `window.updateTextFromUIChange(type, name, attribute, value)` in
   `app.js`. The source map finds the line, `src/ui/write-back.js` works out
   the smallest change (only the value; comments, indentation and a
   variable's range stay), and the edit is dispatched with
   `uiEditAnnotation`. Annotated edits re-parse and update the sound at
   once but don't rebuild the panel, so a slider survives its own drag.
   MIDI knobs (`cc` sections) take the same path, batched to one write per
   frame and kept out of undo.

## Schemas: the single source

`src/dsl/schemas.js` declares every component (`oscillator`, `lfo`,
`lowpass`, `delay`...) and section (`master`, `play`, `bass`, `note`,
`key`, `pad`, `cc`) with its attributes: type, range, step, default, unit,
description, and how it takes modulation (`modulationUnit`,
`modulationTiming`, or `noModulation` with a reason). A loop at the bottom
gives every number `acceptsModulation`, and every section a `color`.

Everything else reads the schemas rather than repeating them:

- the parser validates and clamps against them;
- the panel picks a control for each attribute;
- the palette generates its *New ...* commands from the defaults;
- the editor's highlighting (`src/editor/language.js`) takes its keywords
  from them;
- Cmd/Ctrl+Up/Down (`src/editor/increment.js`) steps by their step and
  stops at their range;
- the component factory picks node builders by `role`;
- the syntax cheatsheet and the reference given to Claude
  (`src/ui/cheatsheet.js`, `syntaxMarkdown()`) are generated from them, and
  a test parses every block of that reference.

An oscillator's `attack`, `decay`, `sustain` and `release` carry
`inherits: 'master'` and no default: unset, the voice uses master's.
Elements inherit unless set expressly.

## Modules

### `src/dsl/` — the language

| File | What it does |
| --- | --- |
| `schemas.js` | Components, sections, attributes, modulation rules. |
| `parser.js` | Text to store, in two passes; errors and warnings with line numbers and "did you mean"; trailing `#` comments; the source map. |
| `instance-store.js` | The parsed instrument: components in global, `instrument`, `note`, `key` or `pad` scope, section attributes, variables with ranges and per-section overrides, and a registry that keeps names unique. The editor and engine use separate stores so a loop can retain its last valid sound. |
| `expression.js` | Safe arithmetic over numbers and variable names (`rate vibrato_rate * 2`). |
| `chords.js` | Chord names and their intervals. |
| `tempo-sync.js` | Delay times and lfo rates written in bars or beats (`1/8 bar`), which follow master tempo. |
| `name-pool.js` | Words for naming what the palette inserts. |
| `loop.js`, `song.js` | The `loop` block (tracks, phrases, steps) and the `song` block that arranges it, parsed apart from the store. |

The source map is `Map<line, node>`, where a node is a section, component,
variable, attribute or modulation line, and an attribute's node points to
its owner. The app uses it to focus the panel on the cursor's section, to
find the line a control writes to, and to place diagnostics.

### `src/engine/` — the sound

| File | What it does |
| --- | --- |
| `engine.js` | `AudioEngine`: the master chain, notes and voices. `noteOn` works out the chord (held key or pad, then `note c4`, then `note c`, then master), voices it, and returns a handle holding every voice it started, so `noteOff` never recomputes anything. Arpeggios, strums and the bass line are scheduled here. Voice stealing past 64 voices. Glide and one note at a time (`voices mono`, legato moves the sounding voices), the velocity curve, aftertouch, and master's envelopes, which start again with a note after silence. |
| `audio-recovery.js` | Coalesces resume requests on the shared audio context. An explicit gesture can retry a stalled request. Offline renderers own their own time. |
| `recording.js` | Encodes the existing master stream. Retains chunks across encoder errors and uses the recorded media type for the file extension. |
| `voice.js` | One sounding tone: oscillator, its own filter (one per note), envelope, volume, velocity and chord balance, section effects. Re-reads the store on `refresh()`, so a held note follows edits. |
| `src/engine/h1/index.js` | Loads and compiles the binary once, registers the worklet per audio context and manages a separate gate per note. An explicit `prepareH1` call retries a failed load. Scheduled notes reuse the pending or failed attempt. |
| `src/engine/h1/processor.js` | Renders Kalimba and Aurora with one WebAssembly instance per note. See [h1 sources, license and rebuild](vendor/h1/README.md). |
| `component-factory.js` | Builds Web Audio nodes for components by role: processors (filters, effects, compressor) and modulators (lfo, noise, envelope, and the built-in velocity, key and bend). The master limiter. |
| `modulation.js` | One reading of modulation for every attribute: its own line plus any on the variables it uses. `live` modulations connect a node to an AudioParam; `note` ones (envelope times, octave, arpeggio rate) are computed as each note or step starts. |
| `envelopes.js` | ADSR scheduling that records breakpoints, so a release starts from the exact current level without clicks. |
| `voicing.js` | Chord voicing as pure functions: close, open, drop2, spread, register, voice leading. |
| `transport.js` | Lookahead scheduler for arpeggio and bass steps; times are absolute, so the engine's `when` arguments work for scheduled and live notes alike. |
| `song-clock.js` | Converts elapsed time to score position while a selected section repeats. Projects a bounded set of spans for lookahead. |
| `loop-player.js`, `track-player.js` | Play a loop's tracks, phrases and song sections on the transport, through the engine's voices. A track can name an `instrument`. |
| `resolve.js` | Turns a stored value (number, variable, expression, a length in bars) into a number for a given scope, kept inside the attribute's range. |
| `param.js`, `noise.js` | Smooth AudioParam changes; the shared noise buffer. |
| `dsp/` | The Rust crate that holds Clarity's own signal processing: a zero-delay-feedback state-variable filter with soft saturation, an 8-line feedback-delay-network reverb, the distortion curve at 4x oversampling, band-limited oscillators (PolyBLEP, levelled to match the browser's), and `tone`, one oscillator of a note with its filter, envelope and level. One source for every platform: it builds to WebAssembly for the web and to a static library for native apps, through the C functions in `dsp/src/ffi.rs`. |
| `src/engine/dsp/kernel.wasm.js` | The crate built to WebAssembly, as base64, with a hash of the Rust sources. Generated by `npm run build:dsp` (needs Rust) and committed, so the site builds without Rust; a test fails when the Rust has changed since. |
| `src/engine/dsp/kernel.js` | Loads the WebAssembly synchronously (it needs no imports, and an AudioWorklet can't fetch) and wraps the Rust processors as JavaScript classes that own memory inside the module and free it. |
| `src/engine/dsp/worklet.js` | The AudioWorklet processors (`clarity-filter`, `clarity-reverb`, `clarity-drive`) running the Rust processors on the audio thread. Bundled with its imports into one script: by Vite (`?worker&url`) for the site, by esbuild for the iPhone app. |
| `src/engine/dsp/next.js` | The engine switch: `new` (the processors above) or `classic` (the browser's own nodes). The choice is saved, `?engine=classic` sets it for a visit, and until the worklet has loaded, or where AudioWorklet is missing, the classic processors are built. |

The master chain is
`voices -> bus -> [compressor] -> [filter] -> [effect] -> [limiter] -> [volume modulation] -> master gain -> output`.
The visualizer and recorder tap the master gain. An emergency stop retires the old input and effect chain together, leaving those taps connected. Normal edits reuse the input.

The [live playback notes](docs/voices/performance.md) describe the two clocks, track comparisons, mute boundaries and how to run the rendering checks.

### Two engines

Everything above the processors (notes, chords, voicing, envelopes,
modulation, the transport and the sequencer) is one engine. Only the
processors differ: the component factory builds Clarity's own (filters,
reverb, distortion; the delay's repeats darken, and each oscillator drifts
a few cents) when the new engine is chosen and loaded, and the browser's
built-in nodes otherwise. Their params are AudioParams either way, so
modulation, write-back and live edits don't know the difference. A
processor's signature names its engine, so switching rebuilds the master
chain; notes started after the switch use the new choice. The switch sits
beside "playing" above the keyboard.

In the browser, each AudioWorklet node carries a fixed cost that the
browser's own nodes don't: a bare node with no processing costs about as
much as an oscillator, a filter and two gains together. So one node per
oscillator (tried Dec 20: the crate's `tone`, a band-limited oscillator
with its filter, envelope and level) is no faster than the browser's
nodes, and the web app doesn't use it yet. The way to a faster engine is
one node that plays many notes at once; the native engine needs no nodes
at all.

### `src/editor/` — the text

| File | What it does |
| --- | --- |
| `editor.js` | The CodeMirror setup, and `uiEditAnnotation`, which marks edits that came from the panel. |
| `language.js` | Highlighting and `#` comment toggling. |
| `diagnostics.js` | Parse errors and warnings as underlines and gutter marks. |
| `palette.js` | The `/` and Cmd/Ctrl+P command palette. *New* commands come from the schemas; the app passes in the rest. |
| `format.js` | *Format Document*: rebuilds indentation from the nesting and tidies spacing and blank lines without changing meaning. |
| `increment.js` | Cmd/Ctrl+Up/Down nudges the number under the cursor. |
| `doc-merge.js` | Applies outside edits (Claude, Format) as small diffs, so the caret and undo behave. |
| `variable-links.js` | A variable's name links to its definition (Cmd/Ctrl-click or F12). |
| `section-colors.js`, `appearance.js` | Section colour dots; text size and line spacing. |
| `control-edits.js` | Reads named controls and CC assignments from a fresh parse. Validates the complete proposed text before returning one set of changes. Only direct references and the panel’s exact linear ranges can be rewritten. |
| `instrument-choice.js` | Prepares one CodeMirror edit and a temporary patch. New instruments parse against an isolated store. |
| `loop-edits.js` | Text edits the sequencer makes: add a loop, track, phrase or song, append and extend steps. |

### `src/ui/` — everything around the text

| File | What it does |
| --- | --- |
| `panel.js`, `panel-layout.js` | The instrument panel, generated from the store and schemas. |
| `voice-panel.js` | Finds linked controls and draws portraits from the same resolved settings used for sound. Daybreak’s landscape follows the pair of linked voices, regardless of their names. |
| `control-links.js` and `setting-destinations.js` | Show what each global variable moves, including ordinary components alongside the voice destinations. The editor owns each saved link. |
| `cc-scale.js` | Maps the inline ruler to learnable CC numbers and tracks touch drags anywhere on the scale. The hardware position uses the original variable slider. |
| `midi-learn.js` | Captures the first eligible CC for confirmation. Manual entry discards any observed physical position. |
| `midi-pickup.js` | Follows one absolute controller through contact with the written value. A skipped crossing sets a temporary anchor until either end stop. |
| `midi-keys.js` | Remembers the note or pad chosen at key-down. Owns pedals by port and channel, plus shared pad references and pitch bend ownership. |
| `midi-controls.js` | Keeps pickup state by input, channel and CC. Checks every crossing and commits one change set per frame. The app flushes the parser before resolving mappings. Intervening text edits clear queued input. |
| `performance-screen.js` | Shares a screen wake lock between playback and recording. Releases late grants and yields to the browser if it revokes the lock. |
| `instrument-audition.js` | Manages the temporary sound strip, comparison gestures, loading and cancellation. Only Keep dispatches the prepared change. |
| `audio-controls.js`, `take-recorder.js` | Bind emergency silence, audio resume and take capture to the top bar, keyboard and download link. |
| `held-keys.js` | Maps physical key codes and pointer IDs to piano keys. The first press starts the note or modifier and the last release ends it. MIDI keeps its own handles. |
| `compact.js`, `key-layout.js` | Reuse the piano keys on small screens, handle paging while held and keep numeric fields above the phone keyboard. |
| `write-back.js` | Pure functions for panel-to-text edits. |
| `filter.js` | The panel filter field. |
| `help.js`, `cheatsheet.js`, `dialog.js` | The About dialog, the schema-generated syntax cheatsheet, and the focus handling they share. Only one is open at a time. |
| `notice.js` | The one-line status under the editor ("Yours is kept as ..., go back"). |
| `readout.js` | What is playing, shown above the keyboard. |
| `visualizer.js`, `scope-displays.js`, `signal-analysis.js` | The live display: Terrain or Trace, a tap switches between them. |
| `sequencer.js`, `track-list.js`, `song-map.js` | The loop sequencer under the panes: play and stop, try and write, the tracks and the song map. |
| `section-colors.js` | A colour for every section, from `color` or picked automatically. |
| `themes.js`, `theme.js` | Design tokens. Choosing a theme is switched off for now (`THEMES_ENABLED`); the app wears one look. |
| `wordmark.js` | The drawn wordmark, built from `design/wordmark.svg` by `scripts/build-wordmark.mjs`. |
| `claude-panel.js` | The Claude chat panel (see below). |
| `controller-view.js`, `controller-bind.js` | The controller drawing: any controller in `src/controllers/` drawn as lines, parts bound in the document in their section's colour, a click opens a picker that writes `cc`, `pad`, `note` or master `bend` into the text; moving a part lights it and teaches a knob its real cc. The text edits are pure functions in `controller-bind.js`. |

### `src/controllers/` — controller drawings

One data file per controller (`arturia-minilab-mk2.js`): its port-name
match, size in millimetres and every part with what it sends. `index.js`
lists them and builds the generic drawing for a controller nobody has drawn;
`spec.js` validates a file and lays out keys. The format, for contributors,
is in `src/controllers/README.md`.

### `src/` — the app

| File | What it does |
| --- | --- |
| `main.js` | Loads the application and compact layout. |
| `app.js` | Wires it all together: the parse and apply pipeline, write-back, the computer keyboard and MIDI (notes, bend, sustain, pads, CC), recording, the instrument library, share links, palette commands and layout. |
| `seed-document.js` | The instrument a first visit opens with. |
| `presets.js` | The starters, plain documents like the seed. |
| `first-light.js` | The First Light starters: a multi-track loop and its full song. |
| `track-instruments.js` | The sounds a track can choose, and new instrument definitions. |
| `instruments.js` | The named-instrument library in localStorage. Unnamed work about to be replaced is kept there as "untitled, <date>". |
| `share.js` | Reads and writes base64url documents in `#doc=`, using deflate when available. Resolves explicit `#starter=` links and the optional first-visit starter. |

The working document autosaves to localStorage (`clarity.doc`) on every
parse.

## The Claude panel

`claude-live-plugin.js` is Vite dev-server middleware. For each chat it
writes the document and a generated `SYNTAX.md` into its own folder under
`.claude-live/`, runs the local `claude` CLI headless with file tools
confined to that folder, and streams the reply back. Edits the CLI makes to
the document are pushed into the editor mid-turn through `doc-merge.js`.
The endpoint answers only requests from this machine (a loopback address,
a local Host, and no other site's Origin), since the CLI runs as you. A production build has no endpoint, and the
panel's button explains how to run Clarity locally instead.

## Tests

`npm run check` runs the Vitest suite, builds the editor and checks the packaged
h1 processor, WebAssembly, references and MIT notice. To check a staged
subpath build, run `node scripts/check-voices.mjs path/to/clarity` with the
folder containing the built `index.html`. Both commands work offline once
dependencies are installed.

`npm test` includes `test/` and the [audition study](design/audition/README.md).
The study imports the parser, player and UI helpers. The editor has no
dependency on the study. The rendering tests execute the shipped worklet
and binary. Most engine tests use a fake AudioContext
(`test/helpers/fake-audio.js`). The seed document, every
starter and every block of the syntax reference must parse without errors
or warnings, so a language change that breaks one fails the test suite.
`e2e-driver.html` and `audio-render-test.html` are manual in-browser
harnesses for the dev server.

## Reviewing changes in the fork

- **Score edits** should preserve comments, unrelated parts and links. Test the exact text after one Undo. Keep playback-only choices outside the score.
- **Audio changes** should cover simultaneous notes, cancellation, release and failed loading. Listen with a plain oscillator, Daybreak and the long Horizon note in First Light. A meter verifies signal. It cannot tell you how a transition sounds.
- **Controls** need a keyboard path, a visible focus state and usable touch targets. Check the small Safari viewport with the keypad open, plus desktop, reduced motion and the affected palette tokens. Use a device for simultaneous touches and latency.
- **Hand-off** works best when a fix, an instrument and a design study each have their own commit. Include the regression test with the change. Record the tested base and prerequisites in the [adoption guide](https://github.com/dasbeardo/clarity/tree/cbx/clarity-picks). Keep hosting changes separate.

## Adding things

- **A new instrument voice** starts in `VOICE_SCHEMAS`. Its attribute order is the order passed through `voiceValues` to the DSP. Check the parameter mapping with distinct values, update the audio adapter and add a reference render. Check the starter, editor hints and portrait with defaults and linked controls.
- **A new attribute:** add it to the schema. The parser, panel, palette,
  highlighting and cheatsheet pick it up. If it is a number the engine must
  hear, read it where the node is built (`component-factory.js` or
  `voice.js`).
- **A new component type:** a schema entry with a `role`, and a builder in
  `component-factory.js` if it makes a new kind of node.
- **A new section type:** a schema entry in `TRIGGER_SCHEMAS`, and the
  engine code that gives it meaning.
