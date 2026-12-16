/**
 * Syntax cheatsheet — generated from the schemas, so it can never drift
 * from what the parser actually accepts.
 */
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS } from '../dsl/schemas.js';

const GENERAL = [
  ['variable name = 50', 'reusable value'],
  ['variable cutoff = 2000 [200, 8000]', 'variable with a range (slider + CC target)'],
  ['attribute value', 'set an attribute (2-space indent)'],
  ['attribute variable_name', 'bind an attribute to a variable'],
  ['rate vibrato_rate + 2', 'math expressions (+ - * / parentheses)'],
  ['    modulation vibrato', 'modulate the attribute above (4-space indent)'],
  ['    modulation vibrato * 0.5', 'modulation at half depth'],
  ['# comment', 'ignored by the parser'],
];

const LOOPS = [
  ['loop dusk\n  step 1/8\n  note c4\n  rest', 'One loop per document. Master tempo sets the speed.'],
  ['loop glow\n  track air\n    volume 25\n    note g4 for 16\n  track pulse\n    step 1/16\n    note g3 for 2\n    rest', 'Up to eight tracks. Each repeats after its own last step, up to 256 steps. Set volume from 0 to 100.'],
  ['song\n  1 bar air\n  2 bars air pulse\n  2 beats pulse', 'Each row lists the tracks to hear for that many bars or beats. Plain tracks keep time through gaps. The song ends after the last row.'],
  ['song\n  2 bars verse: bass\n  2 bars bass.lift\n\nloop dawn\n  track bass\n    phrase verse\n      note a2 for 4\n    phrase lift\n      note c3 for 4', 'A label selects matching phrases. Use track.phrase to choose one directly. Named phrases start on entry and continue across adjacent rows.'],
  ['loop evening\n  track keys\n    instrument felt\n    note c4 for 2\n\ninstrument felt\n  oscillator soft\n    wave triangle\n    volume 20', 'Choose a named instrument on the track. Define it at the left margin with at least one oscillator. Omit the instrument line to use the global sound.'],
  ['  note c4 chord major7 for 4', 'Play a named chord for four steps. A new note strikes again.'],
  ['  note g3\n    chord sus4 for 2\n    chord dominant7 for 2', 'Hold shared tones through both chords. Their lengths add up to four steps.'],
  ['  rest for 2', 'Leave two steps silent. Notes, chords and rests last one step by default.'],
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
  addGroup('loops', LOOPS);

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

/**
 * The same schema-generated reference as markdown — handed to the Claude
 * panel's CLI turns as SYNTAX.md so the assistant only writes syntax the
 * parser actually accepts.
 */
export function syntaxMarkdown() {
  const lines = [
    '# Clarity syntax reference',
    '',
    'A Clarity document is an indented plain-text instrument definition.',
    'Attributes are indented 2 spaces under their component/trigger;',
    'modulation lines are indented 4 spaces under the attribute they modulate.',
    '',
    '## Basics',
    '',
  ];
  for (const [code, desc] of GENERAL) {
    lines.push('```', code, '```', desc, '');
  }

  lines.push('## Loops', '', 'Inside a loop, note starts a timed event. A top-level note defines a key scope.', '');
  for (const [code, desc] of LOOPS) lines.push('```', code, '```', desc, '');

  const emit = (title, entries) => {
    lines.push(`## ${title}`, '');
    for (const [type, schema, name] of entries) {
      lines.push(`### ${type} — ${schema.description || ''}`, '', '```');
      lines.push(`${type}${name ? ' ' + name : ''}`);
      for (const [attrName, attrSchema] of Object.entries(schema.attributes || {})) {
        const parts = [`  ${attrName}`];
        if (attrSchema.default !== undefined && attrSchema.default !== null) parts.push(String(attrSchema.default));
        let comment = attrSchema.description || '';
        if (attrSchema.values) comment += ` (one of: ${attrSchema.values.join(', ')})`;
        else if (attrSchema.min !== undefined && attrSchema.max !== undefined) comment += ` (${attrSchema.min}..${attrSchema.max}${attrSchema.unit ? ' ' + attrSchema.unit : ''})`;
        lines.push(parts.join(' ') + (comment ? `   # ${comment}` : ''));
      }
      if (type === 'instrument') lines.push('  oscillator soft', '    wave triangle');
      lines.push('```', '');
    }
  };

  emit('Components (audio building blocks; globally unique names)',
    Object.entries(COMPONENT_SCHEMAS).map(([t, s]) => [t, s, 'name']));
  emit('Triggers (scopes)',
    Object.entries(TRIGGER_SCHEMAS).map(([t, s]) => [t, s, { instrument: 'felt', note: 'c4', key: 'f', pad: '1', cc: '74' }[t] || '']));

  lines.push(
    '## Wiring notes',
    '',
    '- `master` `filter` / `compressor` / `effect` attributes take a component NAME (e.g. `effect echo`).',
    '- An attribute like `pitch 0` can carry `    modulation <lfo|envelope|noise name>` (4-space indent), optionally scaled: `modulation vibrato * 0.5`.',
    '- Components declared inside a `note`/`key` scope apply per-voice (e.g. a per-note filter).',
    '- Variables: `variable name = value` or with a range `variable cutoff = 2000 [200, 8000]`; reference them by bare name in attribute values and math expressions (`rate vibrato_rate + 2`).',
    ''
  );
  return lines.join('\n');
}

let panel = null;

export function toggleCheatsheet() {
  if (panel) {
    panel.remove();
    panel = null;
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
  close.addEventListener('click', () => toggleCheatsheet());
  header.appendChild(close);

  const body = document.createElement('div');
  body.className = 'cheat-body';
  body.appendChild(buildContent());

  panel.appendChild(header);
  panel.appendChild(body);
  document.body.appendChild(panel);

  const onKey = (e) => {
    if (e.key === 'Escape' && panel) {
      toggleCheatsheet();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
}
