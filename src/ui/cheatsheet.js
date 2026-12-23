/**
 * Syntax cheatsheet — generated from the schemas, so it can never drift
 * from what the parser actually accepts. It also lists the playing keys and
 * shortcuts, which the About dialog (help.js) links here for.
 */
import { holdFocus } from './dialog.js';
import { closeHelp } from './help.js';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, BUILT_IN_SOURCES, modulationHelp, textRange } from '../dsl/schemas.js';

const GENERAL = [
  ['variable name = 50', 'reusable value'],
  ['variable cutoff = 2000 [200, 8000]', 'variable with a range (slider + CC target)'],
  ['variable pattern = up [up, updown, down]', 'a variable of choices: words, or three or more numbers as presets (a dropdown; a knob steps through them)'],
  ['attribute value', 'set an attribute (2-space indent)'],
  ['attribute variable_name', 'bind an attribute to a variable'],
  ['rate vibrato_rate + 2', 'math expressions (+ - * / parentheses)'],
  ['variable fast = rate * 2', 'a variable made from others follows them as they move'],
  ['attack 1.5s', 'units: ms or s for times, hz, khz or k for frequencies, st or cents for pitch, % and db; a bare number is in the unit the attribute lists'],
  ['frequency c5', 'a note name where a frequency goes (c5 is 523.25 Hz)'],
  ['depth -1200', 'the text may go past the slider (negative depths, lfo rates up to audio rate); the panel stretches to show it'],
  ['    modulation vibrato', 'modulate the attribute above (4-space indent) with an lfo, envelope or noise'],
  ['    modulation vibrato * 0.5', 'modulation at half depth'],
  ['    modulation vibrato * wobble', 'the amount can be a variable or an expression'],
  ['    modulation vibrato\n    modulation drop', 'several modulation lines under one number are all heard, summed'],
  ['    modulation velocity', 'how hard the key was struck (0 to 1)'],
  ['    modulation key * 0.5', 'which note: octaves from middle C, so higher notes go further'],
  ['    modulation bend', 'the pitch wheel or strip (-1 to 1)'],
  ['    modulation pressure', 'aftertouch: how hard a held key is pressed down (0 to 1)'],
  ['variable cutoff = 800\n  modulation sweep', 'a modulated variable moves everything that uses it'],
  ['oscillator lead\n  filter tone', 'its own filter (a lowpass, highpass, bandpass or notch by name), one per note'],
  ['bandpass voice\n  low 300\n  high 3000', 'a bandpass or notch by its edges; or frequency (its centre) and width in octaves, which a modulation on frequency sweeps whole'],
  ['oscillator lead\n  release 2000', "attack, decay, sustain and release are master's unless set here"],
  ['sample bell\n  file bell.wav #3f9a2c1e\n  root c4\n  repeat on', 'a sound file as an instrument: drop the file on the page to add it; c4 (its root) plays it as recorded, other keys faster or slower; kept in this browser, not in links'],
  ['oscillator lead\n  unison 5\n  spread 30', 'five copies, 30 cents from lowest to highest, across the stereo field (width 0 keeps them centred)'],
  ['master\n  voices mono\n  glide 120', 'one note at a time; a new key slides there over 120 ms, and played legato the note carries on'],
  ['master\n  velocity soft', 'velocity curve: soft makes light playing louder, hard needs a firmer touch, full plays every note at full'],
  ['delay echo\n  time 1/8 bar', 'in bars or beats a delay time or lfo rate follows master tempo (1/4d bar dotted, 1/8t bar triplet, rate 1 beat)'],
  ['key 1\n  chord 0 4 7', 'a chord by name (major, minor7...) or by semitones above the root'],
  ['note c\n  chord minor', 'every C in any octave, with its components and variables; note c4 is that one note'],
  ['note c4\n  first\n  chord minor', 'which section wins: a held key or pad, then note c4, then note c, then the document; first puts a section ahead'],
  ['key 1\n  chord minor\nkey 2\n  chord dominant7', 'hold both for one chord (minor7); a chord lasts as long as its note, and another chord key changes it'],
  ['key c1\n  chord minor', 'a MIDI keyboard key, by its note, held as a chord key'],
  ['master\n  key d minor\n  snap on', 'key mode: 1-7 play the chord on each step of the key, 8 plays V7; snap on moves notes outside the key into it'],
  ['cc 20\n  chord minor7', 'a controller button (a CC) held as a chord key'],
  ['pad 1\n  variable vibrato_depth = 40', 'held, a pad or key sets the variable for everything sounding; let go, it goes back'],
  ['play\n  mode arp\n  sync off', 'arpeggios and bass lines step together on the beat of master tempo, from the next step; sync off starts them at the key press'],
  ['bass\n  mode walk', 'a walking bass through the chord, each fourth step a semitone into the root'],
  ['display\n  front pink\n  slices colors', "Terrain's colours: the front slice's fill, and a palette colour for each slice (or name them: slices pink blue)"],
  ['# comment', 'ignored, on its own line or after a value'],
];

// The sequencer (loop, track, phrase, song): each block is a whole document
export const LOOPS = [
  ['loop dusk\n  step 1/8\n  note c4\n  rest', 'one loop per document; master tempo sets the speed'],
  ['loop glow\n  track air\n    volume 25\n    note g4 for 16\n  track pulse\n    step 1/16\n    note g3 for 2\n    rest', 'up to eight tracks, each repeating after its own last step (at most 1024); track volume 0 to 100'],
  ['song\n  1 bar air\n  2 bars air pulse\n  2 beats pulse\n\nloop glow\n  track air\n    note g4 for 16\n  track pulse\n    note g3', 'each row: how long, then the tracks to hear; the song plays once'],
  ['song\n  2 bars verse: bass\n  2 bars bass.lift\n\nloop dawn\n  track bass\n    phrase verse\n      note a2 for 4\n    phrase lift\n      note c3 for 4', 'a label picks the phrase of that name on each track; track.phrase picks one for one track'],
  ['loop evening\n  track keys\n    instrument felt\n    note c4 for 2\n\ninstrument felt\n  oscillator soft\n    wave triangle\n    volume 20', 'a track can play its own instrument, defined at the left margin with at least one oscillator'],
  ['loop a\n  note c4 chord major7 for 4', 'a named chord for four steps'],
  ['loop a\n  note g3\n    chord sus4 for 2\n    chord dominant7 for 2', 'hold the shared notes through a chord change; the lengths add up'],
  ['loop a\n  rest for 2', 'two silent steps; notes, chords and rests last one step unless given a length'],
  ['loop a\n  quantize 50\n  length 2 bars\n  note c4 at 5 late 0.2 for 1.5 velocity 90', 'timing as played: at a step (notes can overlap), a little late or early, part of a step long, how hard; quantize 0 to 100 pulls it onto the grid'],
];

// One way of writing keys throughout (Cmd on a Mac, Ctrl elsewhere)
export const KEYS = [
  ['Z X C … P', 'notes, chromatic from C3 on Z (click the keyboard strip first)'],
  ['1 2 3 … 0', 'more notes, or chords where a key section gives them one (1-8 in the starting document); with master key set, 1-8 play the key\'s chords'],
  ['- =', 'on the keyboard: every key down or up an octave (or ‹ › on the strip)'],
  ['Esc', 'from the keyboard back to the text; closes a dialog'],
  ['/', 'command palette, on an empty line'],
  ['Cmd/Ctrl + P', 'command palette, anywhere'],
  ['Cmd/Ctrl + ↑ / ↓', 'nudge the number under the cursor (add Shift for ×10)'],
  ['Cmd/Ctrl + K', 'focus the playing keyboard'],
  ['Space', 'play or stop the loop or song, with the keyboard focused'],
  ['Cmd/Ctrl + S', 'save instrument'],
  ['Cmd/Ctrl + /', 'comment a line in or out'],
  ['Cmd/Ctrl-click, F12', "go to a variable's definition"],
  ['Shift + Alt + F', 'format document: tidy indents and spacing (lines it does not know stay put)'],
  ['Cmd/Ctrl + = / −', 'text size'],
  ['Cmd/Ctrl + ] / [', 'line spacing'],
  ['Cmd/Ctrl + J', 'Claude panel (when running on your computer)'],
];

function exampleFor(type, schema, name) {
  if (type === 'instrument') return 'instrument felt\n  attack 15\n  oscillator soft\n    wave triangle';
  const lines = [`${type}${name ? ' ' + name : ''}`];
  const attrs = Object.entries(schema.attributes || {}).slice(0, 3);
  for (const [attrName, attrSchema] of attrs) {
    if (attrSchema.default !== undefined && attrSchema.default !== null) {
      lines.push(`  ${attrName} ${attrSchema.default}`);
    }
  }
  return lines.join('\n');
}

function buildContent() {
  const root = document.createElement('div');

  const addGroup = (title, entries) => {
    const h = document.createElement('h3');
    h.textContent = title;
    root.appendChild(h);
    const dl = document.createElement('div');
    dl.className = 'cheat-group';
    for (const [code, desc] of entries) {
      const row = document.createElement('div');
      row.className = 'cheat-row';
      const pre = document.createElement('pre');
      pre.textContent = code;
      const span = document.createElement('span');
      span.textContent = desc;
      row.appendChild(pre);
      row.appendChild(span);
      dl.appendChild(row);
    }
    root.appendChild(dl);
  };

  addGroup('basics', GENERAL);
  addGroup('loops and songs', LOOPS);

  addGroup('components', Object.entries(COMPONENT_SCHEMAS).map(([type, schema]) =>
    [exampleFor(type, schema, 'name'), schema.description || type]
  ));

  addGroup('sections', Object.entries(TRIGGER_SCHEMAS).map(([type, schema]) => {
    const name = { instrument: 'felt', note: 'c4', key: 'f', pad: '1', cc: '74' }[type];
    return [exampleFor(type, schema, name), schema.description || type];
  }));

  addGroup('keys', KEYS);

  return root;
}

// The Basics of the markdown reference: each block is a whole document
// that parses clean, so an instrument written in its style plays as written
const BASICS = [
  ['variable level = 50', 'reusable value'],
  ['variable cutoff = 2000 [200, 8000]', 'variable with a range (slider + CC target)'],
  ['variable pattern = up [up, updown, down]\n\nplay\n  mode arp\n  direction pattern\n\npad 1\n  cycles pattern\n\npad 2\n  sets pattern down', "a variable of choices (words, or three or more numbers); a setting that takes words can use it. A pad, key or button that cycles it steps to the next choice on each tap, wrapping round; one that sets it gives one value that stays. Both rewrite the variable's line"],
  ['oscillator lead\n  volume 50', 'set an attribute (2-space indent)'],
  ['variable level = 50\n\noscillator lead\n  volume level', 'bind an attribute to a variable'],
  ['variable vibrato_rate = 4\n\nlfo vibrato\n  rate vibrato_rate + 2', 'math expressions (+ - * / parentheses)'],
  ['oscillator lead\n  pitch 0\n    modulation vibrato\n\nlfo vibrato\n  rate 5', 'modulate the attribute above (4-space indent)'],
  ['oscillator lead\n  pitch 0\n    modulation vibrato * 0.5\n\nlfo vibrato\n  rate 5', 'modulation at half depth'],
  ['variable wobble = 0.5 [0, 1]\n\noscillator lead\n  pitch 0\n    modulation vibrato * wobble\n\nlfo vibrato\n  rate 5', 'the amount can be a variable (or an expression of them)'],
  ['oscillator lead\n  wave sawtooth\n  filter tone\n  attack 300\n    modulation velocity * -0.5\n\nlowpass tone\n  frequency 800\n    modulation key * 0.5', 'built-in sources: velocity (0 to 1), key (octaves from middle C), bend (-1 to 1); they count as depth 100'],
  ['variable cutoff = 800 [200, 4000]\n  modulation sweep\n\nlfo sweep\n  rate 0.2\n  depth 30\n\nlowpass tone\n  frequency cutoff\n\nmaster\n  filter tone', 'a modulation under a variable moves every attribute that uses it'],
  ['oscillator lead\n  wave sawtooth\n  filter tone\n\nlowpass tone\n  frequency 600\n    modulation sweep\n\nenvelope sweep\n  attack 10\n  decay 300\n  sustain 20', "an oscillator's own filter: each note gets one, so an envelope on it sweeps every key press"],
  ['master\n  attack 10\n  release 800\n\noscillator lead\n  release 2000\n\noscillator pad\n  wave triangle', "an oscillator's attack, decay, sustain and release are master's unless it sets its own (lead keeps master's attack, pad all four)"],
  ['key 1\n  chord 0 4 7 11', 'a chord by semitones above the root, where a chord name would go'],
  ['note c\n  chord minor', 'a note section without an octave sets the chord of every C; note c4 is that one note'],
  ['variable level = 50\n\noscillator lead\n  volume level\n\nnote c\n  variable level = 20\n  oscillator low\n    octave -1', 'components and variables in note c sound on every C; note c4 can set its own'],
  ['oscillator reed\n  wave pulse\n  duty 30\n    modulation pwm\n\nlfo pwm\n  rate 0.5\n  depth 15', 'a pulse is high for duty percent of each cycle (50 is a square); an lfo on duty sweeps its width'],
  ['oscillator organ\n  wave harmonics 1 0.5 0.33\n\noscillator glass\n  wave shape sin(x) + 0.3 * sin(3 * x)', 'waves of your own: harmonic strengths (the fundamental first), or one cycle as a formula of x from 0 to 2 pi (sin, cos, abs, pow, pi)'],
  ['oscillator lead\n  wave sawtooth\n  effect grit\n\noscillator sub\n  octave -1\n\ndistortion grit\n  amount 60', "an oscillator's own effects, after its filter, in order: lead is distorted, sub stays clean; a delay or reverb there is shared by its notes"],
  ['oscillator lead\n  wave sawtooth\n  unison 5\n  spread 30\n  width 80', 'unison: copies of the oscillator, spread cents from the lowest to the highest and width across the stereo field'],
  ['oscillator lead\n  wave sawtooth\n\nmaster\n  voices mono\n  glide 120\n  velocity soft', 'voices mono plays one note at a time (held legato, the note moves without starting again); glide slides each new note from the last; velocity sets the touch curve'],
  ['lfo pulse\n  rate 1 beat\n\ndelay echo\n  time 1/4d bar\n\nmaster\n  tempo 120\n  effect echo', 'a delay time or lfo rate in bars or beats follows master tempo: 1/8 bar, 2 bars, 1 beat, d for dotted, t for triplet'],
  ['oscillator lead\n  wave sawtooth\n  volume 50\n    modulation pressure', 'pressure is aftertouch on a MIDI keyboard, 0 to 1: the channel\'s pressure plus the key\'s own'],
  ['oscillator lead\n\nlowpass haze\n  frequency 500\n    modulation sweep\n\nenvelope sweep\n  decay 400\n  sustain 10\n\nmaster\n  filter haze', 'an envelope on master starts again with a note played after silence (not on a legato one) and releases with the last note'],
  ['key 1\n  chord minor\n\nkey 2\n  chord dominant7', 'hold two chord keys for one chord: minor and dominant7 make minor7. A chord lasts as long as its note; pressing another chord key changes it'],
  ['key c1\n  chord minor\n\ncc 20\n  chord minor7', 'a MIDI key by its note, or a controller button that sends a CC, held as a chord key'],
  ['play\n  mode arp\n  sync off\n\nbass\n  mode walk\n  rhythm 1/4', 'arpeggio and bass steps fall on one beat of master tempo, starting on the next step; sync off starts them at the key press. A walk steps through the chord into the root'],
  ['play\n  mode arp\n  rate 1/8\n    modulation speed\n\nlfo speed\n  rate 0.1\n  depth 50', 'note-time numbers (arpeggio, strum, envelope times) are read as each note or step starts'],
  ['variable rate = 4\nvariable fast = rate * 2\n\nlfo vibrato\n  rate fast', 'a variable made from others: it follows them as they move (a knob, a held pad)'],
  ['oscillator lead\n  attack 1.5s\n  pitch 7st\n\nlowpass tone\n  frequency c5\n  resonance 2\n\nmaster\n  filter tone', 'units on numbers: ms or s, hz, khz or k, st or cents, % and db; a note name where a frequency goes'],
  ['oscillator kick\n  wave sine\n  octave -2\n  pitch 0\n    modulation drop\n    modulation wobble * 0.2\n\nenvelope drop\n  attack 0\n  decay 120\n  sustain 0\n  depth -2400\n\nlfo wobble\n  rate 6', 'several modulations on one number are summed; a negative depth moves the other way (a pitch drop for a kick)'],
  ['note c4\n  first\n  chord minor\n\nkey 1\n  chord major', 'a held key or pad wins over note c4, which wins over note c; a section that says first goes ahead of the others'],
  ['oscillator lead\n  part chord\n\noscillator low\n  part bass\n\nbass\n  mode root', 'part picks which part an oscillator sounds in: chord, bass or both (written plays before)'],
  ['# a comment on its own line\noscillator lead\n  volume 50   # or after a value', 'comments are ignored by the parser'],
];

// Sections that use a component by name (master's filter, effect,
// compressor): component type -> [{ section, attribute }]
function componentSlots() {
  const slots = new Map();
  for (const [section, schema] of Object.entries(TRIGGER_SCHEMAS)) {
    for (const [attribute, attr] of Object.entries(schema.attributes || {})) {
      for (const type of attr.acceptsComponents || []) {
        if (!slots.has(type)) slots.set(type, []);
        slots.get(type).push({ section, attribute });
      }
    }
  }
  return slots;
}

/**
 * An example value for every attribute, and the lines the block needs
 * above it for that value to mean something (a component or variable it
 * names)
 */
function exampleValue(attrName, attr) {
  if (attr.example) return { value: attr.example, needs: [] };
  if (attr.type === 'component_ref') {
    const name = `my_${attrName}`;
    return { value: name, needs: [`${attr.acceptsComponents[0]} ${name}`, ''] };
  }
  if (attr.needsChoices || attr.withValue) {
    return { value: attr.withValue ? 'pattern down' : 'pattern', needs: ['variable pattern = up [up, updown, down]', ''] };
  }
  if (attr.type === 'variable_ref') {
    return { value: 'cutoff', needs: ['variable cutoff = 2000 [200, 8000]', ''] };
  }
  if (attr.default !== undefined && attr.default !== null) return { value: String(attr.default), needs: [] };
  if (attr.unset !== undefined) return { value: String(attr.unset), needs: [] };
  if (attr.values) return { value: attr.values.find(v => v !== 'none') ?? attr.values[0], needs: [] };
  return { value: String(attr.min ?? 0), needs: [] };
}

/**
 * The same schema-generated reference as markdown — handed to the Claude
 * panel's CLI turns as SYNTAX.md so the assistant only writes syntax the
 * parser actually accepts. Descriptions sit on their own comment lines
 * and every attribute has an example value, so each block parses clean.
 */
export function syntaxMarkdown() {
  const lines = [
    '# HOT MIX syntax reference',
    '',
    'A HOT MIX document is an indented plain-text instrument definition.',
    'Components, sections and variables start at the left margin.',
    'Attributes are indented 2 spaces under their component/section;',
    'modulation lines are indented 4 spaces under the attribute they modulate.',
    'Each block below is a complete document that parses without errors.',
    '',
    '## Basics',
    '',
  ];
  for (const [code, desc] of BASICS) {
    lines.push(desc, '', '```', code, '```', '');
  }

  lines.push('## Loops and songs', '', 'Inside a loop, `note` starts a timed event; a `note` section at the left margin sets up that key.', '');
  for (const [code, desc] of LOOPS) lines.push(desc, '', '```', code, '```', '');

  const slots = componentSlots();
  const emit = (title, entries) => {
    lines.push(`## ${title}`, '');
    for (const [type, schema, name] of entries) {
      const needs = [];
      const body = [`${type}${name ? ' ' + name : ''}`];
      for (const [attrName, attrSchema] of Object.entries(schema.attributes || {})) {
        let comment = attrSchema.description || '';
        if (attrSchema.acceptsComponents) comment += ` (the name of a ${attrSchema.acceptsComponents.join(', ')})`;
        else if (attrSchema.values) comment += ` (one of: ${attrSchema.values.join(', ')}${attrSchema.allowCustom ? ', ...' : ''})`;
        else if (attrSchema.min !== undefined && attrSchema.max !== undefined) {
          // The slider's range, and how far the text may go past it
          const { min, max } = textRange(attrSchema);
          const wider = min !== attrSchema.min || max !== attrSchema.max
            ? `; written, ${Number.isFinite(min) ? min : 'any'}..${Number.isFinite(max) ? max : 'any'}` : '';
          comment += ` (${attrSchema.min}..${attrSchema.max}${attrSchema.unit ? ' ' + attrSchema.unit : ''}${wider})`;
        }
        const wiring = modulationHelp(attrSchema);
        if (wiring) comment += `. Modulation: ${wiring}`;
        const example = exampleValue(attrName, attrSchema);
        // (each needed line once: a section may name the same variable twice)
        for (let i = 0; i < example.needs.length; i += 2) {
          if (!needs.includes(example.needs[i])) needs.push(...example.needs.slice(i, i + 2));
        }
        if (comment) body.push(`  # ${comment.trim()}`);
        body.push(`  ${attrName} ${example.value}`);
      }
      // An instrument needs an oscillator to make a sound
      if (type === 'instrument') body.push('  oscillator soft', '    wave triangle');
      // A component a section uses by name sounds only once it is named
      const uses = name && slots.get(type);
      if (uses) {
        const { section, attribute } = uses[0];
        body.push('', `# it sounds once ${section} names it`, section, `  ${attribute} ${name}`);
      }
      lines.push(`### ${type} — ${schema.description || ''}`, '', '```', ...needs, ...body, '```', '');
    }
  };

  emit('Components (audio building blocks; globally unique names)',
    Object.entries(COMPONENT_SCHEMAS).map(([t, s]) => [t, s, 'name']));
  emit('Sections',
    Object.entries(TRIGGER_SCHEMAS).map(([t, s]) => [t, s, { instrument: 'felt', note: 'c4', key: 'f', pad: '1', cc: '74' }[t] || '']));

  lines.push(
    '## Wiring notes',
    '',
    '- `master` `filter` / `compressor` / `effect` attributes take a component NAME (e.g. `effect echo`); `filter` and `effect` take several, heard in order, on one line (`effect grit echo room`) or one line each; a filter or effect nothing names does nothing.',
    '- An oscillator\'s own `filter <name>` gives each of its notes a copy of that filter.',
    '- Elements inherit unless set expressly: an oscillator without `attack`, `decay`, `sustain` or `release` uses master\'s.',
    '- Every number can carry `    modulation <source>` (4-space indent), optionally scaled: `modulation vibrato * 0.5`, or by a variable: `modulation vibrato * wobble`. Each attribute above says how its depth reads and whether it moves while sounding or is read as each note starts.',
    `- Sources: an lfo, envelope or noise by name, or built in: ${Object.entries(BUILT_IN_SOURCES).map(([k, v]) => `\`${k}\` (${v})`).join(', ')}. Built-in sources count as depth 100.`,
    '- A `variable` line can carry a modulation too: it moves every attribute that uses the variable, as if written under each.',
    '- An lfo, envelope or noise can be modulated itself (`rate`, `depth`), but not in a loop.',
    '- Components declared inside a `note`/`key` section apply per-voice (e.g. a per-note filter). A `note c` section (no octave) applies to every C; `note c4` adds to it and wins where both set a variable.',
    '- `delay` `time` and `lfo` `rate` can be written in bars or beats (`time 1/8 bar`, `rate 1 beat`, `1/4d bar` dotted, `1/8t bar` triplet) to follow master `tempo`; a plain number is ms or Hz as before.',
    '- Variables: `variable name = value` or with a range `variable cutoff = 2000 [200, 8000]`; reference them by bare name in attribute values and math expressions (`rate vibrato_rate + 2`).',
    '- Numbers are written alone, without units (`attack 100`, not `attack 100ms`); values outside an attribute\'s range are clamped, with a warning (a variable that puts an attribute outside its range is clamped while playing).',
    '- `# comment` lines are ignored, and so is anything after ` # ` on a line.',
    ''
  );
  return lines.join('\n');
}

let panel = null;

let release = null;
let onKey = null;

export function closeCheatsheet({ restore = true } = {}) {
  if (!panel) return;
  panel.remove();
  panel = null;
  document.removeEventListener('keydown', onKey);
  release?.({ restore });
  release = null;
}

export function toggleCheatsheet() {
  if (panel) {
    closeCheatsheet();
    return;
  }

  // One dialog at a time: help and the cheatsheet never stack
  closeHelp();

  panel = document.createElement('div');
  panel.id = 'cheatsheet';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Syntax cheatsheet');

  const header = document.createElement('div');
  header.className = 'cheat-header';
  header.textContent = 'HOT MIX syntax';
  const close = document.createElement('button');
  close.className = 'cheat-close';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Close cheatsheet');
  close.addEventListener('click', () => closeCheatsheet());
  header.appendChild(close);

  const body = document.createElement('div');
  body.className = 'cheat-body';
  body.appendChild(buildContent());

  panel.appendChild(header);
  panel.appendChild(body);
  document.body.appendChild(panel);

  onKey = (e) => {
    if (e.key === 'Escape') closeCheatsheet();
  };
  document.addEventListener('keydown', onKey);
  release = holdFocus(panel, () => closeCheatsheet({ restore: false }));
}
