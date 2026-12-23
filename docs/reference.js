/**
 * The reference page, written from src/dsl/schemas.js when the page loads:
 * every component and section, every attribute with its type, range,
 * unit, default, inheritance and allowed values. A new attribute in the
 * schemas appears here with no change to the docs.
 *
 * Plain strings only (no DOM), so test/docs.test.js can check that every
 * attribute has its anchor.
 */
import { CHORD_DEFINITIONS } from '../src/dsl/chords.js';
import {
  AttributeType, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, BUILT_IN_SOURCES,
  initializeChordValues, modulationHelp, textRange,
} from '../src/dsl/schemas.js';

initializeChordValues();

// Components by what they do, in the order a sound is built
const COMPONENT_GROUPS = [
  ['sound', ['oscillator']],
  ['movement', ['lfo', 'envelope', 'noise']],
  ['filters', ['lowpass', 'highpass', 'bandpass', 'notch']],
  ['effects', ['delay', 'reverb', 'distortion', 'pan', 'compressor']],
];

// Where each section or component is explained in the guide
const GUIDE = {
  oscillator: 'oscillators.html', lfo: 'modulation.html', envelope: 'modulation.html', noise: 'modulation.html',
  lowpass: 'filters.html', highpass: 'filters.html', bandpass: 'filters.html', notch: 'filters.html',
  delay: 'effects.html', reverb: 'effects.html', distortion: 'effects.html', pan: 'effects.html', compressor: 'effects.html',
  master: 'envelopes.html', play: 'arpeggios.html', bass: 'arpeggios.html', display: 'index.html#the-screen',
  note: 'chords.html', key: 'chords.html', pad: 'midi.html', cc: 'midi.html', instrument: 'songs.html',
};

// What goes after the section word
const NAME_HINT = { key: 'key', note: 'note', pad: 'number', cc: 'number', instrument: 'name' };

const TYPE_WORDS = {
  [AttributeType.NUMBER]: 'number',
  [AttributeType.INTEGER]: 'whole number',
  [AttributeType.PERCENTAGE]: 'percent',
  [AttributeType.TIME_MS]: 'milliseconds',
  [AttributeType.TIME_SEC]: 'seconds',
  [AttributeType.FREQUENCY]: 'hertz',
  [AttributeType.ENUM]: 'word',
  [AttributeType.VARIABLE_REF]: 'variable name',
  [AttributeType.COMPONENT_REF]: 'component name',
};

/** The anchor of an attribute: `oscillator-wave`, `master-tempo` */
export const anchorFor = (type, attribute) => `${type}-${attribute}`;

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const code = (text) => `<code>${esc(text)}</code>`;

function headerLine(type, schema, isComponent) {
  if (isComponent) return `${type} <name>`;
  if (schema.requiresName) return `${type} <${NAME_HINT[type] || 'name'}>`;
  if (schema.validateName) return `${type} [name]`;
  return type;
}

function rangeText(attr) {
  if (attr.min === undefined || attr.max === undefined) return '';
  const unit = attr.unit || (attr.type === AttributeType.TIME_MS ? 'ms' : attr.type === AttributeType.TIME_SEC ? 's' : attr.type === AttributeType.PERCENTAGE ? '%' : '');
  // The slider's range, and how far the text may go past it
  const { min, max } = textRange(attr);
  const end = (n) => (Number.isFinite(n) ? n : 'any');
  const wider = min !== attr.min || max !== attr.max ? ` (written: ${end(min)} to ${end(max)})` : '';
  return `${attr.min} to ${attr.max}${unit ? ' ' + unit : ''}${wider}`;
}

function defaultText(attr) {
  if (attr.inherits) return `${attr.inherits}'s, unless set`;
  if (attr.default !== undefined && attr.default !== null) return code(attr.default);
  if (attr.unset !== undefined) return `${code(attr.unset)} unless set`;
  return 'not set';
}

function valuesText(attr) {
  if (attr.acceptsComponents) return `the name of a ${attr.acceptsComponents.map(code).join(', ')}`;
  if (attr.values) {
    const list = attr.values.map(code).join(' ');
    return attr.allowCustom ? `${list}, or another` : list;
  }
  return '';
}

function attributeRows(type, schema) {
  return Object.entries(schema.attributes || {}).map(([name, attr]) => {
    const facts = [
      ['type', TYPE_WORDS[attr.type] || attr.type],
      ['range', rangeText(attr)],
      ['values', valuesText(attr)],
      ['default', defaultText(attr)],
      ['variable', attr.canReference?.includes(AttributeType.VARIABLE_REF) ? 'can be a variable or math' : ''],
      ['modulation', esc(modulationHelp(attr))],
    ].filter(([, value]) => value);
    return `
      <div class="ref-attr" id="${anchorFor(type, name)}">
        <h4><a href="#${anchorFor(type, name)}">${esc(name)}</a></h4>
        <p>${esc(attr.description || '')}</p>
        <dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      </div>`;
  }).join('');
}

function entry(type, schema, isComponent) {
  const guide = GUIDE[type] ? ` <a class="ref-guide" href="./${GUIDE[type]}">guide</a>` : '';
  return `
    <section class="ref-entry" id="${type}">
      <h3><a href="#${type}">${esc(type)}</a>${guide}</h3>
      <p>${esc(schema.description || '')}</p>
      <p class="ref-header">${code(headerLine(type, schema, isComponent))}</p>
      ${attributeRows(type, schema)}
    </section>`;
}

export function referenceHTML() {
  const listed = new Set(COMPONENT_GROUPS.flatMap(([, types]) => types));
  const groups = COMPONENT_GROUPS.map(([title, types]) => [title, types.filter((t) => COMPONENT_SCHEMAS[t])]);
  // A component added to the schemas but not to a group above still shows
  const others = Object.keys(COMPONENT_SCHEMAS).filter((t) => !listed.has(t));
  if (others.length) groups.push(['more components', others]);

  const toc = [
    ...groups.map(([title, types]) => `<li><span>${title}</span> ${types.map((t) => `<a href="#${t}">${t}</a>`).join(' ')}</li>`),
    `<li><span>sections</span> ${Object.keys(TRIGGER_SCHEMAS).map((t) => `<a href="#${t}">${t}</a>`).join(' ')}</li>`,
  ].join('');

  const sources = Object.entries(BUILT_IN_SOURCES)
    .map(([name, what]) => `<dt>${code(name)}</dt><dd>${esc(what)}</dd>`).join('');

  return `
    <ul class="ref-toc">${toc}</ul>
    <p id="components"><strong>Components</strong> make or shape sound. Each has a name of your choosing, unique in the document. <strong>Sections</strong> set up how the instrument plays.</p>
    ${groups.map(([title, types]) => `<h2 class="ref-group" id="group-${title.replace(/\s+/g, '-')}">${title[0].toUpperCase() + title.slice(1)}</h2>${types.map((t) => entry(t, COMPONENT_SCHEMAS[t], true)).join('')}`).join('')}
    <h2 id="sections">Sections</h2>
    <p>Sections set up the whole instrument (<code>master</code>, <code>play</code>, <code>bass</code>, <code>display</code>), a note or key, a MIDI pad or knob, or a sound for a track.</p>
    ${Object.entries(TRIGGER_SCHEMAS).map(([t, s]) => entry(t, s, false)).join('')}
    <h2 id="sources">Built-in modulation sources</h2>
    <p>Write these after <code>modulation</code> like the name of an lfo. Each counts as depth 100.</p>
    <dl class="ref-sources">${sources}</dl>
    <h2 id="other-words">Other words</h2>
    <dl class="ref-sources">
      <dt>${code('variable name = value [min, max]')}</dt><dd>a value with an optional range. <a href="./variables.html">Variables</a></dd>
      <dt>${code('modulation source * depth')}</dt><dd>under an attribute or a variable, four spaces in. <a href="./modulation.html">Modulation</a></dd>
      <dt>${code('loop')}, ${code('step')}, ${code('note')}, ${code('rest')}, ${code('chord')}, ${code('for')}, ${code('at')}, ${code('late')}, ${code('velocity')}, ${code('quantize')}, ${code('length')}</dt><dd>a score. <a href="./loops.html">Loops</a></dd>
      <dt>${code('track')}, ${code('volume')}, ${code('instrument')}</dt><dd>parts of a loop. <a href="./loops.html#tracks">Tracks</a></dd>
      <dt>${code('song')}, ${code('phrase')}</dt><dd>an arrangement of tracks. <a href="./songs.html">Songs</a></dd>
      <dt>${code('#')}</dt><dd>a comment, on its own line or after a value</dd>
    </dl>`;
}

const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

/** Every chord name, its semitones, and its notes on C (src/dsl/chords.js) */
export function chordsHTML() {
  const rows = CHORD_DEFINITIONS.map(({ name, semitones }) => `<tr><td><code>${esc(name)}</code></td><td>${semitones.join(' ')}</td><td>${
    semitones.map((s) => NOTE_NAMES[((s % 12) + 12) % 12]).join(' ')}</td></tr>`).join('');
  return `<table class="docs-table"><thead><tr><th>chord</th><th>semitones</th><th>on c</th></tr></thead><tbody>${rows}</tbody></table>`;
}
