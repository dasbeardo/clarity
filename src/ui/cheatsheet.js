/**
 * Syntax cheatsheet — generated from the schemas, so it can never drift
 * from what the parser actually accepts.
 */
import { holdFocus } from './dialog.js';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, BUILT_IN_SOURCES, modulationHelp } from '../dsl/schemas.js';

const GENERAL = [
  ['variable name = 50', 'reusable value'],
  ['variable cutoff = 2000 [200, 8000]', 'variable with a range (slider + CC target)'],
  ['attribute value', 'set an attribute (2-space indent)'],
  ['attribute variable_name', 'bind an attribute to a variable'],
  ['rate vibrato_rate + 2', 'math expressions (+ - * / parentheses)'],
  ['    modulation vibrato', 'modulate the attribute above (4-space indent)'],
  ['    modulation vibrato * 0.5', 'modulation at half depth'],
  ['    modulation vibrato * wobble', 'the amount can be a variable or an expression'],
  ['    modulation velocity', 'how hard the key was struck (0 to 1)'],
  ['    modulation key * 0.5', 'which note: octaves from middle C, so higher notes go further'],
  ['    modulation bend', 'the pitch wheel or strip (-1 to 1)'],
  ['variable cutoff = 800\n  modulation sweep', 'a modulated variable moves everything that uses it'],
  ['# comment', 'ignored by the parser'],
];

function exampleFor(type, schema, name) {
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

  addGroup('components', Object.entries(COMPONENT_SCHEMAS).map(([type, schema]) =>
    [exampleFor(type, schema, 'name'), schema.description || type]
  ));

  addGroup('scopes & triggers', Object.entries(TRIGGER_SCHEMAS).map(([type, schema]) => {
    const name = { note: 'c4', key: 'f', pad: '1', cc: '74' }[type];
    return [exampleFor(type, schema, name), schema.description || type];
  }));

  addGroup('playing', [
    ['Z-/ · A-; · Q-P · 1-0', 'chromatic keyboard from C3 (click the panel first)'],
    ['Cmd/Ctrl + ↑/↓', 'nudge the value under the cursor (Shift = ×10)'],
    ['/', 'command palette (empty line) · Cmd/Ctrl+P anywhere'],
    ['Cmd/Ctrl + K', 'focus the playing keyboard'],
    ['Shift + Alt + F', 'format document: tidy indents and spacing'],
  ]);

  return root;
}

// The Basics of the markdown reference: each block is a whole document
// that parses clean, so an instrument written in its style plays as written
const BASICS = [
  ['variable level = 50', 'reusable value'],
  ['variable cutoff = 2000 [200, 8000]', 'variable with a range (slider + CC target)'],
  ['oscillator lead\n  volume 50', 'set an attribute (2-space indent)'],
  ['variable level = 50\n\noscillator lead\n  volume level', 'bind an attribute to a variable'],
  ['variable vibrato_rate = 4\n\nlfo vibrato\n  rate vibrato_rate + 2', 'math expressions (+ - * / parentheses)'],
  ['oscillator lead\n  pitch 0\n    modulation vibrato\n\nlfo vibrato\n  rate 5', 'modulate the attribute above (4-space indent)'],
  ['oscillator lead\n  pitch 0\n    modulation vibrato * 0.5\n\nlfo vibrato\n  rate 5', 'modulation at half depth'],
  ['variable wobble = 0.5 [0, 1]\n\noscillator lead\n  pitch 0\n    modulation vibrato * wobble\n\nlfo vibrato\n  rate 5', 'the amount can be a variable (or an expression of them)'],
  ['oscillator lead\n  wave sawtooth\n  filter tone\n  attack 300\n    modulation velocity * -0.5\n\nlowpass tone\n  frequency 800\n    modulation key * 0.5', 'built-in sources: velocity (0 to 1), key (octaves from middle C), bend (-1 to 1); they count as depth 100'],
  ['variable cutoff = 800 [200, 4000]\n  modulation sweep\n\nlfo sweep\n  rate 0.2\n  depth 30\n\nlowpass tone\n  frequency cutoff\n\nmaster\n  filter tone', 'a modulation under a variable moves every attribute that uses it'],
  ['play\n  mode arp\n  rate 1/8\n    modulation speed\n\nlfo speed\n  rate 0.1\n  depth 50', 'note-time numbers (arpeggio, strum, envelope times) are read as each note or step starts'],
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
  if (attr.type === 'component_ref') {
    const name = `my_${attrName}`;
    return { value: name, needs: [`${attr.acceptsComponents[0]} ${name}`, ''] };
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
    '# Clarity syntax reference',
    '',
    'A Clarity document is an indented plain-text instrument definition.',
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
        else if (attrSchema.min !== undefined && attrSchema.max !== undefined) comment += ` (${attrSchema.min}..${attrSchema.max}${attrSchema.unit ? ' ' + attrSchema.unit : ''})`;
        const wiring = modulationHelp(attrSchema);
        if (wiring) comment += `. Modulation: ${wiring}`;
        const example = exampleValue(attrName, attrSchema);
        for (const line of example.needs) needs.push(line);
        if (comment) body.push(`  # ${comment.trim()}`);
        body.push(`  ${attrName} ${example.value}`);
      }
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
    Object.entries(TRIGGER_SCHEMAS).map(([t, s]) => [t, s, { note: 'c4', key: 'f', pad: '1', cc: '74' }[t] || '']));

  lines.push(
    '## Wiring notes',
    '',
    '- `master` `filter` / `compressor` / `effect` attributes take a component NAME (e.g. `effect echo`); a filter or effect master does not name does nothing.',
    '- Every number can carry `    modulation <source>` (4-space indent), optionally scaled: `modulation vibrato * 0.5`, or by a variable: `modulation vibrato * wobble`. Each attribute above says how its depth reads and whether it moves while sounding or is read as each note starts.',
    `- Sources: an lfo, envelope or noise by name, or built in: ${Object.entries(BUILT_IN_SOURCES).map(([k, v]) => `\`${k}\` (${v})`).join(', ')}. Built-in sources count as depth 100.`,
    '- A `variable` line can carry a modulation too: it moves every attribute that uses the variable, as if written under each.',
    '- An lfo, envelope or noise can be modulated itself (`rate`, `depth`), but not in a loop.',
    '- Components declared inside a `note`/`key` section apply per-voice (e.g. a per-note filter).',
    '- Variables: `variable name = value` or with a range `variable cutoff = 2000 [200, 8000]`; reference them by bare name in attribute values and math expressions (`rate vibrato_rate + 2`).',
    '- Numbers are written alone, without units (`attack 100`, not `attack 100ms`); values outside an attribute\'s range are clamped, with a warning.',
    '- `# comment` lines are ignored, and so is anything after ` # ` on a line.',
    ''
  );
  return lines.join('\n');
}

let panel = null;

let release = null;
let onKey = null;

function closeCheatsheet({ restore = true } = {}) {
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

  panel = document.createElement('div');
  panel.id = 'cheatsheet';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Syntax cheatsheet');

  const header = document.createElement('div');
  header.className = 'cheat-header';
  header.textContent = 'clarity syntax';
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
