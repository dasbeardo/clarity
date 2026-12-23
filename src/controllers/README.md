# Controller drawings

HOT MIX can draw your MIDI controller and let you click a part of it (a
knob, a pad, a key, a strip) to choose what it drives. The choice is
written into the document as ordinary HOT MIX text (`cc 74`, `pad 3`,
`note c4`, master `bend`), so the text stays the instrument.

Each controller is one file in this folder: plain data, no drawing code.
The drawing is made from the data by `src/ui/controller-view.js`, the same
way for every controller. To add yours, write one file and add one line.

Open the drawing from the command palette (**Controller**), or from the
**controller** link under *playing* once a MIDI device is connected. A
controller nobody has drawn yet gets a plain view: 25 keys, plus a knob or
pad for each one you move.

## Add your controller

1. Copy `arturia-minilab-mk2.js` to a new file named after yours, in lower
   case with hyphens: `maker-model.js`.
2. Fill in the fields below. Measure the top face in millimetres with a
   ruler, or read the size from the maker's spec sheet and place the parts
   by eye from a photo; they need to look right, not be exact.
3. Write down what each part sends. The maker's manual or editor app lists
   it; or open HOT MIX, connect the controller, move each part and read the
   number under *playing* (`cc 74 · 90`, `pad 3`).
4. Add one line to `index.js`: import your file and put it in `CONTROLLERS`.
5. Run `npm test`. The test in `test/controllers.test.js` checks every file
   here against this spec and says what is wrong, in plain words.
6. Run `npm run dev`, open the palette, choose **Controller**, pick yours
   from the list at the top, and check it looks like the real thing.
7. Open a pull request.

## A minimal example

```js
export default {
  id: 'tiny-keys-mini',
  name: 'Mini',
  maker: 'Tiny Keys',
  match: ['tiny keys mini'],
  width: 300,
  height: 110,
  controls: [
    { id: 'knob-1', kind: 'knob', label: '1', cc: 21, x: 20, y: 10, w: 16, h: 16 },
    { id: 'pitch', kind: 'strip', label: 'pitch', bend: true, x: 10, y: 40, w: 10, h: 60 },
    { id: 'keys', kind: 'keys', from: 48, to: 72, x: 30, y: 40, w: 260, h: 60 },
  ],
};
```

## The fields

| Field | What it is |
| --- | --- |
| `id` | Unique, lower case, words joined by hyphens: `arturia-minilab-mk2`. |
| `name` | The model, as people say it: `MiniLab mkII`. |
| `maker` | The company: `Arturia`. |
| `match` | Lower-case pieces of the MIDI port name. A connected device whose name contains any of them gets this drawing. Check the name under *playing* when it is plugged in; list the spellings different systems use (`minilab mkii`, `minilab mk2`). |
| `width`, `height` | The size of the top face, in millimetres. |
| `banks` | Optional. Sets of pads (or other parts) that share one place and are switched by a button: `[{ id: 'a', label: 'pads 1–8' }, { id: 'b', label: 'pads 9–16' }]`. The drawing shows one bank at a time, with a switch above it. |
| `controls` | Every part, as below. |

## A control

| Field | What it is |
| --- | --- |
| `id` | Unique within the controller, lower case with hyphens: `knob-3`, `pad-12`. |
| `kind` | One of the kinds below. |
| `label` | Optional. What is printed beside it on the hardware: a number (`'3'`) or a word (`'mod'`). |
| `x`, `y`, `w`, `h` | Its box, in millimetres from the top-left corner of the top face. `x` goes right, `y` goes down. A round knob is drawn in its box. |
| `cc` *or* `note` *or* `bend` | What it sends: a control change number (`cc: 74`), a note number (`note: 36`), or pitch bend (`bend: true`). Exactly one. |
| `from`, `to` | For `keys` only: the lowest and highest MIDI note (middle C is 60). |
| `channel` | Optional, 1 to 16 as manuals number them. Leave it out to accept any channel. |
| `bank` | Optional: the `id` of the bank it belongs to. |
| `pad` | Optional, for a `pad` only: its number in the document (`pad 13`), 1 to 64. Use it when the pads don't send the usual channel 10, notes 36-51 (the EP-133 sends channel 1, notes 36-83). |

Kinds, and what they must send:

| Kind | Drawn as | Sends |
| --- | --- | --- |
| `keys` | a run of piano keys | `from` and `to` |
| `knob` | a circle with a pointer | `cc` |
| `fader` | a straight slot | `cc` |
| `strip` | a touch strip or wheel | `cc`, or `bend: true` for pitch |
| `pad` | a square | `note` |
| `button` | a box | `cc` or `note` |
| `pedal` | a box (the pedal input) | `cc` (sustain is `cc: 64`) |

How a part maps into the document:

- a `cc` part binds a `cc <number>` section, whose `controls` names a variable;
- a pad that names its number (`pad: 13`) is that pad, from this controller;
- otherwise a note on channel 10, numbers 36 to 51, is a pad: `pad 1` to `pad 16`;
- any other note, and every key, is a `note <name>` section (`note c4`);
- pitch bend sets `bend` (its range in semitones) on `master`.

## What the test checks

`validateController` in `spec.js` (run for every file by
`test/controllers.test.js`) checks that:

- `id`, `name`, `maker` and `match` are there and well formed;
- every control has a unique `id` and a known `kind`;
- each control sends exactly one valid message (numbers 0 to 127, channels 1 to 16), and what its kind needs;
- every box lies inside `width` × `height`;
- no two boxes overlap, unless they sit in different banks;
- every file in this folder is listed in `index.js`.

## When the factory numbers are wrong

Controllers can be set up differently from the factory. Open the drawing,
click the part, and move it on the controller: if it sends a different
`cc`, HOT MIX learns the new number for this browser. If the factory
number in a file is wrong, fix it in the file and open a pull request.
