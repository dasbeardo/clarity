import {
  AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, IDENTIFIER, identifierRule,
  BUILT_IN_SOURCES, MODULATOR_TYPES, VARIABLE_MODULATION, textRange,
} from './schemas.js';
import { instanceStore } from './instance-store.js';
import { ExpressionEvaluator } from './expression.js';
import { parseSynced } from './tempo-sync.js';
import { parseLoop, scoreIdentifier } from './loop.js';
import { parseSong, attachSong } from './song.js';
import { resolveNumeric } from '../engine/resolve.js';
/**
 * ============================================================================
 * GENERIC PARSER
 * ============================================================================
 *
 * Parses the document text and builds the instance store.
 * Handles 4 element types: triggers (sections), components, attributes,
 * variables, plus an optional arranged loop and song (see loop.js, song.js).
 * Uses schemas for validation and type checking.
 *
 * Pass 1 reads every line. Names (variables, components) may be used
 * before they are declared, so every name a value refers to is resolved in
 * pass 2, once the whole document is known; errors there still point at
 * the line that holds the name.
 */

const NUMERIC_TYPES = new Set([
  AttributeType.NUMBER, AttributeType.INTEGER, AttributeType.PERCENTAGE,
  AttributeType.TIME_MS, AttributeType.TIME_SEC, AttributeType.FREQUENCY,
]);

// A plain number: 50, -3, 0.5, .25
const NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;

// A number with a unit: 300ms, 1.5 s, 2k, 2khz, 50%, 7st, -6db
const WITH_UNIT = /^(-?(?:\d+\.?\d*|\.\d+))\s*(ms|s|hz|khz|k|cents?|st|db|%|bpm)$/i;
const UNIT_WORDS = {
  time: 'milliseconds (ms) or seconds (s)',
  frequency: 'Hz (hz, khz or k)',
  cents: 'cents (or st for semitones)',
  semitones: 'semitones (st)',
  percent: 'a percentage (%)',
  db: 'decibels (db)',
  bpm: 'beats per minute (bpm)',
};
/** What units an attribute takes, by its schema: null if none */
function unitKind(schema) {
  if (!schema) return null;
  if (schema.type === AttributeType.TIME_MS) return 'time';
  if (schema.type === AttributeType.FREQUENCY || schema.unit === 'Hz') return 'frequency';
  if (schema.unit === 'cents') return 'cents';
  if (schema.unit === 'semitones') return 'semitones';
  if (schema.type === AttributeType.PERCENTAGE) return 'percent';
  if (schema.unit === 'dB') return 'db';
  if (schema.unit === 'bpm') return 'bpm';
  return null;
}
/**
 * A number written with a unit, in the attribute's own unit: { n } or
 * { error }. null when the text has no unit.
 */
function withUnit(text, schema) {
  const m = WITH_UNIT.exec(text);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  const kind = unitKind(schema);
  const factor = {
    time: { ms: 1, s: 1000 },
    frequency: { hz: 1, khz: 1000, k: 1000 },
    cents: { cent: 1, cents: 1, st: 100 },
    semitones: { st: 1 },
    percent: { '%': 1 },
    db: { db: 1 },
    bpm: { bpm: 1 },
  }[kind]?.[unit];
  if (factor === undefined) {
    return { error: kind ? `takes ${UNIT_WORDS[kind]}, not ${unit}` : 'is a plain number: write it without a unit' };
  }
  return { n: n * factor };
}

// A note name where a frequency goes: c5, f#3, bb2
const NOTE_FOR_FREQUENCY = /^([a-g])([#b]?)(-?\d)$/i;
function noteFrequency(text) {
  const m = NOTE_FOR_FREQUENCY.exec(text);
  if (!m) return null;
  const pc = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  const midi = (parseInt(m[3], 10) + 1) * 12 + pc;
  return Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100;
}

/**
 * A value read from variables carries the attribute's range, so the
 * engine keeps it inside while playing (src/engine/resolve.js): a variable
 * set to 500 plays a volume of 100. Not enumerable, so it stays out of
 * comparisons and serialised copies.
 */
function withRange(ref, schema) {
  const { min, max } = textRange(schema);
  if (min !== -Infinity || max !== Infinity) {
    Object.defineProperty(ref, 'range', { value: { min, max }, enumerable: false });
  }
  return ref;
}

/**
 * Remove a trailing comment: whitespace, then # followed by whitespace or
 * the end of the line. A # inside a value (a CSS colour such as #ff0000)
 * is kept.
 */
function stripComment(line) {
  const m = /\s#(\s|$)/.exec(line);
  return m ? line.slice(0, m.index) : line;
}

// Variables a stored value uses
/**
 * A variable's choices from the text in its brackets: all numbers (three
 * or more), or all words. Null when they mix or a word isn't a name.
 */
function readChoices(parts) {
  if (parts.length < 2 || parts.some(p => p === '')) return null;
  if (parts.every(p => NUMBER.test(p))) return parts.length >= 3 ? parts.map(parseFloat) : null;
  if (parts.every(p => IDENTIFIER.test(p))) return parts;
  return null;
}

function variablesIn(value) {
  if (!value || typeof value !== 'object') return [];
  if (value.type === 'variable_ref') return [value.value];
  if (value.type === 'expression') {
    const check = ExpressionEvaluator.check(value.value);
    return check.ok ? check.variables : [];
  }
  return [];
}

function orList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

// One name is stored as a plain reference, several as a list
function listValue(items) {
  return items.length > 1 ? items.slice() : items[0];
}

function article(word) {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

// Edit distance, for "did you mean" on misspelled words at the margin
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/**
 * Match a source-map node against a query descriptor. The query only needs
 * the identifying fields for its kind.
 */
function sourceNodeMatches(node, query) {
  if (!node || !query || node.kind !== query.kind) return false;
  switch (query.kind) {
    case 'variable':
    case 'component':
      return node.name === query.name;
    case 'trigger':
      return node.scopeKey === query.scopeKey;
    case 'song':
    case 'loop':
      return (query.name === undefined || node.name === query.name) &&
        (query.track === undefined || node.track === query.track) &&
        (query.phrase === undefined || node.phrase === query.phrase) &&
        (query.label === undefined || node.label === query.label) &&
        (query.line === undefined || node.line === query.line) &&
        (query.attribute === undefined || node.attribute === query.attribute);
    case 'attribute':
    case 'modulation': {
      if (node.attribute !== query.attribute) return false;
      if (!node.owner || !query.owner || node.owner.kind !== query.owner.kind) return false;
      return node.owner.kind === 'component'
        ? node.owner.name === query.owner.name
        : node.owner.scopeKey === query.owner.scopeKey;
    }
    default:
      return false;
  }
}

/**
 * Parse context - tracks parsing state
 */
class ParseContext {
  constructor() {
    this.reset();
  }

  reset() {
    // Current scope stack
    // Each entry: { type: 'global'|'master'|'note'|'key', key: null|'master'|'note_c4'|'key_a', indent: 0 }
    this.scopeStack = [{ type: 'global', key: null, indent: -1 }];

    // Current component being defined (for attributes)
    // { type, name, scope, scopeKey, indent }
    this.currentComponent = null;

    // Current trigger (section) being defined
    // { type, key }
    this.currentTrigger = null;

    // Current attribute being defined (for modulation)
    this.currentAttribute = null;

    // After a line that failed to open a block, the lines indented deeper
    // than it are skipped (its error explains them)
    this.skipIndent = null;

    // Line number for error reporting
    this.lineNumber = 0;

    // Errors and warnings
    this.errors = [];
    this.warnings = [];

    // line number -> node descriptor (what the line defines/belongs to)
    this.sourceMap = new Map();

    // Where things were declared, for duplicate and unused diagnostics
    this.sectionLines = new Map();   // scopeKey -> line
    this.componentLines = new Map(); // name -> line
    this.variableLines = new Map();  // name -> line (global)
    this.attributeLines = new Map(); // ownerId|attr -> line
    this.lists = new Map(); // ownerId|attr -> { names, refs }: a setting that takes several names, in order

    // Names in values, resolved in pass 2
    this.pending = [];
    // Components some attribute refers to
    this.usedNames = new Set();
    // Components a section (master) refers to: they sound outside any note
    this.masterUsed = new Set();
  }

  getCurrentScope() {
    return this.scopeStack[this.scopeStack.length - 1];
  }

  pushScope(type, key, indent) {
    this.scopeStack.push({ type, key, indent });
  }

  popScopesToIndent(indent) {
    while (this.scopeStack.length > 1 && this.scopeStack[this.scopeStack.length - 1].indent >= indent) {
      this.scopeStack.pop();
    }
  }

  addError(message, line = this.lineNumber) {
    this.errors.push({ line, message });
  }

  addWarning(message, line = this.lineNumber) {
    this.warnings.push({ line, message });
  }
}

/**
 * Parser class
 */
class Parser {
  constructor(schemas, instanceStore) {
    this.schemas = schemas;
    this.store = instanceStore;
    this.context = new ParseContext();
  }

  /**
   * Main parse function
   * @param {string} text - Document text
   * @returns {object} { success, errors, warnings, sourceMap, loop, loopTempo }
   */
  parse(text) {
    // Reset store and context
    this.store.reset();
    this.context.reset();

    const lines = text.split('\n');
    let loop = null;
    let song = null;
    let look = null;

    // PASS 1: read every line (sections, components, variables, attributes)
    for (let i = 0; i < lines.length; i++) {
      this.context.lineNumber = i + 1;
      const line = stripComment(lines[i]);

      // Skip empty lines and comments
      if (line.trim() === '' || line.trim().startsWith('#')) {
        continue;
      }

      // A loop or song is read as one block, apart from the instrument
      // store. Inside a loop, "note" is a timed event, never a note section.
      if (/^\s*(loop|song)(?:\s|$)/.test(line)) {
        const isLoop = /^\s*loop/.test(line);
        if (isLoop && loop) this.context.addError('Only one loop is allowed. Put parallel parts in separate tracks inside it.');
        if (!isLoop && song) this.context.addError('Only one song is allowed. Put the sections in order under one song.');
        this._closeBlocks();
        const block = (isLoop ? parseLoop : parseSong)(lines, i, this._getIndent, this.context);
        if (isLoop) loop ??= block;
        else song ??= block;
        i = block.endLine - 1;
        continue;
      }
      // An easter egg: "hot mix classic" at the margin puts the app in its
      // one-bit look for as long as the line is there (src/ui/themes.js).
      // "clarity classic", the first spelling, still works.
      if (/^(?:hot\s+mix|clarity)\s+classic\s*$/i.test(line)) {
        this._closeBlocks();
        look = 'classic';
        continue;
      }
      if (/^\s*\d+\s+(?:bars?|beats?)(?:\s|$)/.test(line)) {
        this.context.addError('Indent each section under "song", e.g. "  2 bars keys bass".');
        continue;
      }
      if (/^\s*(track|phrase)(?:\s|$)/.test(line) && !this.context.currentComponent) {
        // A stray track or phrase ends any skipping, as any other line
        // would; at the margin it also closes the block above it, and the
        // lines indented under it are skipped like any unknown section's
        const indent = this._getIndent(line);
        const skip = this.context.skipIndent;
        if (skip !== null && indent <= skip) this.context.skipIndent = null;
        if (indent === 0) {
          this._closeBlocks();
          this.context.skipIndent = 0;
        }
        this.context.addError(/^\s*track/.test(line)
          ? 'Indent each track under a loop, e.g. "loop dusk" then "  track bass".'
          : 'Indent each phrase directly under a track, e.g. "track keys" then "phrase verse".');
        continue;
      }

      this.parseLine(line);
    }

    // PASS 2: resolve every name now that the whole document is known
    this._resolvePending();
    this._checkModulations();
    this._checkPlayReferences();
    this._checkUnusedComponents();
    this._checkPairedAttributes();
    this._checkFeedback();
    this._checkInstruments(loop);
    if (song) attachSong(song, loop, this.context.errors);

    // Source map: line <-> node lookups for editor features
    // (cursor->panel sync, UI->text write-back, diagnostics)
    const lineMap = this.context.sourceMap;
    const sourceMap = {
      lines: lineMap,
      lineToNode: (line) => lineMap.get(line) || null,
      nodeToLine: (query) => {
        for (const [line, node] of lineMap) {
          if (sourceNodeMatches(node, query)) return line;
        }
        return null;
      },
    };

    // A partially typed tempo must not silently reset a playing loop
    let loopTempo = null;
    if (loop) {
      const spec = TRIGGER_SCHEMAS.master.attributes.tempo;
      const raw = this.store.getTriggerAttribute('master', 'tempo');
      loopTempo = raw == null ? spec.default : resolveNumeric(this.store, raw, null, NaN);
      const { min: tempoMin, max: tempoMax } = textRange(spec);
      if (!Number.isFinite(loopTempo) || loopTempo < tempoMin || loopTempo > tempoMax) {
        const line = sourceMap.nodeToLine({
          kind: 'attribute', owner: { kind: 'trigger', scopeKey: 'master' }, attribute: 'tempo',
        });
        this.context.errors.push({ line: line ?? loop.line, message: `Set tempo between ${tempoMin} and ${tempoMax} bpm.` });
      }
    }

    // Pass 2 finds some problems after later lines: list them in line order
    const byLine = (a, b) => (a.line ?? Infinity) - (b.line ?? Infinity);
    this.context.errors.sort(byLine);
    this.context.warnings.sort(byLine);

    return {
      success: this.context.errors.length === 0,
      errors: this.context.errors,
      warnings: this.context.warnings,
      sourceMap,
      loop,
      loopTempo,
      look,
    };
  }

  /**
   * Parse a single line (its trailing comment already removed)
   * @param {string} line - Line text
   */
  parseLine(line) {
    const ctx = this.context;
    const indent = this._getIndent(line);
    const content = line.trim();
    const words = content.split(/\s+/);
    const first = words[0];

    // The left margin holds only variables, sections and components; any
    // margin line closes the block above it
    if (indent === 0) {
      ctx.popScopesToIndent(0);
      ctx.currentComponent = null;
      ctx.currentTrigger = null;
      ctx.currentAttribute = null;
      ctx.skipIndent = null;

      if (first === 'variable') {
        this._parseVariable(content, indent);
      } else if (this._isTriggerType(first)) {
        this._parseTrigger(words, indent);
      } else if (this._isComponentType(first)) {
        this._parseComponent(words, indent);
      } else {
        this._marginError(first);
        ctx.skipIndent = 0;
      }
      return;
    }

    if (ctx.skipIndent !== null) {
      if (indent > ctx.skipIndent) return;
      ctx.skipIndent = null;
    }

    // Dedenting to (or above) an attribute ends its modulation block; to
    // (or above) a component ends the component's attribute block
    if (ctx.currentAttribute && indent <= ctx.currentAttribute.indent) {
      ctx.currentAttribute = null;
    }
    if (ctx.currentComponent && indent <= ctx.currentComponent.indent) {
      ctx.currentComponent = null;
    }

    if (first === 'variable') {
      this._parseVariable(content, indent);
      return;
    }

    if (first === 'modulation') {
      this._parseModulation(content, indent);
      return;
    }

    if (ctx.currentComponent) {
      // Inside a component everything is one of its attributes (so an
      // oscillator's `play sparkle` is its play attribute, not a section)
      this._parseAttribute(words, indent);
      return;
    }

    const trigger = ctx.currentTrigger;
    if (trigger) {
      if (this.schemas.SchemaUtils.getTriggerAttributeSchema(trigger.type, first)) {
        // A word that is one of the section's own attributes is an
        // attribute (master's `compressor squash`), even if it also names
        // a component type
        this._parseAttribute(words, indent);
      } else if (this._isComponentType(first)) {
        this._parseComponent(words, indent);
      } else if (this._isTriggerType(first)) {
        ctx.addError(`Sections start at the left margin: "${content}" can't go inside ${this._sectionLabel(trigger)}`);
        ctx.skipIndent = indent;
      } else {
        this._parseAttribute(words, indent);
      }
      return;
    }

    ctx.addError(`"${first}" is indented but isn't inside a component or section`);
  }

  /**
   * Close any open section, component and attribute block
   */
  _closeBlocks() {
    const ctx = this.context;
    ctx.popScopesToIndent(0);
    ctx.currentComponent = null;
    ctx.currentTrigger = null;
    ctx.currentAttribute = null;
    ctx.skipIndent = null;
  }

  /**
   * A margin line that is not a variable, section or component
   */
  _marginError(word) {
    const utils = this.schemas.SchemaUtils;
    const isAttribute = word === 'modulation' ||
      utils.getAllComponentTypes().some(t => utils.getAttributeSchema(t, word)) ||
      utils.getAllTriggerTypes().some(t => utils.getTriggerAttributeSchema(t, word));
    if (isAttribute) {
      this.context.addError(`Attribute "${word}" must be indented inside a component or section`);
      return;
    }
    const known = [...utils.getAllComponentTypes(), ...utils.getAllTriggerTypes(), 'variable'];
    const close = known
      .map(k => [k, distance(word.toLowerCase(), k)])
      .filter(([k, d]) => d <= Math.max(1, Math.floor(k.length / 4)))
      .sort((a, b) => a[1] - b[1])[0];
    this.context.addError(`Unknown component or section "${word}"${close ? `: did you mean "${close[0]}"?` : ''}`);
  }

  /**
   * Record the node descriptor for the line currently being parsed
   */
  _recordSource(node) {
    if (node) {
      this.context.sourceMap.set(this.context.lineNumber, node);
    }
  }

  /**
   * Node descriptor for an attribute/modulation line, tagged with the
   * component or trigger that owns it
   */
  _ownerNode(kind, attribute) {
    const c = this.context.currentComponent;
    if (c) {
      return { kind, attribute, owner: { kind: 'component', type: c.type, name: c.name } };
    }
    const t = this.context.currentTrigger;
    if (t) {
      return { kind, attribute, owner: { kind: 'trigger', type: t.type, scopeKey: t.key } };
    }
    return null;
  }

  /**
   * Get indentation level
   */
  _getIndent(line) {
    let indent = 0;
    for (const char of line) {
      if (char === ' ') indent++;
      else if (char === '\t') indent += 2;
      else break;
    }
    return indent;
  }

  _isTriggerType(word) {
    return this.schemas.SchemaUtils.getAllTriggerTypes().includes(word);
  }

  _isComponentType(word) {
    return this.schemas.SchemaUtils.getAllComponentTypes().includes(word);
  }

  _sectionLabel(trigger) {
    const i = trigger.key.indexOf('_');
    return i === -1 ? trigger.key : `${trigger.type} ${trigger.key.slice(i + 1)}`;
  }

  /**
   * Parse variable declaration
   * Format: variable [name] = [value] or variable [name] = [value] [min, max]
   */
  _parseVariable(content, indent = 0) {
    const ctx = this.context;
    // A modulation line under this one belongs to the variable; any other
    // line ends that (as under an attribute)
    ctx.currentAttribute = { name: null, indent, owner: { kind: 'variable', name: null }, schema: null, modulationLine: null };
    const match = content.match(/^variable\s+([^\s=]+)\s*=\s*(.*)$/);
    if (!match) {
      ctx.addError(`Write a variable as "variable name = value": ${content}`);
      return;
    }

    const [, name, rest] = match;
    const badName = identifierRule(name);
    if (badName) {
      ctx.addError(`Invalid variable name "${name}": ${badName}`);
      return;
    }

    // Range syntax: value [min, max]
    const rangeMatch = rest.match(/^(.+?)\s*\[([^\]]*)\]$/);
    let valueStr = rest.trim();
    let min = null, max = null;
    let choices = null;

    if (rangeMatch) {
      valueStr = rangeMatch[1].trim();
      const rangeStr = rangeMatch[2].trim();
      const rangeParts = rangeStr.split(',').map(s => s.trim());

      if (rangeParts.length === 2 && NUMBER.test(rangeParts[0]) && NUMBER.test(rangeParts[1])) {
        min = parseFloat(rangeParts[0]);
        max = parseFloat(rangeParts[1]);
      } else {
        // Choices (Nick, Dec 22): words [up, updown, down], or three or
        // more numbers as presets [400, 800, 2000]; two numbers stay a range
        choices = readChoices(rangeParts);
        if (!choices) {
          ctx.addWarning(`Invalid range for variable "${name}": expected [min, max], or choices like [up, down] or [400, 800, 2000]; got [${rangeStr}]`);
        }
      }
    }

    // A section setting a variable of words: `variable pattern = down`
    const declared = !choices && this.store.getNameInfo(name)?.type === 'variable'
      ? this.store.getVariableMetadata(name)?.choices : null;
    if (declared && declared.some(c => typeof c === 'string')) choices = declared;

    let value;
    // A variable made from others: `variable b = a * 2` (worked out as
    // they move; the names are checked in pass 2)
    let formula = null;
    if (choices && choices.some(c => typeof c === 'string')) {
      // A variable of words: its value is one of them
      if (!choices.includes(valueStr)) {
        ctx.addError(`Variable "${name}" is "${valueStr}", which isn't one of its choices: ${choices.join(', ')}`);
        return;
      }
      value = valueStr;
    } else {
      value = this._constantNumber(valueStr);
      if (value === null) {
        const check = valueStr ? ExpressionEvaluator.check(valueStr) : { ok: false };
        if (check.ok && check.variables.length) {
          formula = { text: valueStr, variables: check.variables };
        } else {
          ctx.addError(`Variable "${name}" needs a number${valueStr ? `, not "${valueStr}"` : ''}`);
          return;
        }
      }
      if (value !== null && choices && !choices.includes(value)) {
        ctx.addWarning(`Variable "${name}" is ${valueStr}, which isn't one of its choices (${choices.join(', ')})`);
      }
    }

    const currentScope = ctx.getCurrentScope();
    const isGlobal = currentScope.type === 'global';
    const info = this.store.getNameInfo(name);
    if (formula && !isGlobal && info && info.type === 'variable') {
      ctx.addError(`A section sets "${name}" to a number; write "${valueStr}" where "${name}" is declared`);
      return;
    }

    if (!isGlobal && info && info.type === 'variable') {
      // An override of a variable inside a section
      const schema = this.schemas.SchemaUtils.getTriggerSchema(currentScope.type);
      if (schema && schema.canOverrideVariables === false) {
        ctx.addError(`A ${currentScope.type} section can't set variables`);
        return;
      }
      this.store.setVariableOverride(name, value, currentScope.key);
      this._recordSource({ kind: 'variable', name });
      ctx.currentAttribute = { name, indent, owner: { kind: 'override', name }, schema: null, modulationLine: null };
      return;
    }

    if (isGlobal && info && info.type === 'variable' && ctx.variableLines.has(name)) {
      ctx.addWarning(`Variable "${name}" is already declared on line ${ctx.variableLines.get(name)}; this value replaces it`);
    }

    const success = this.store.addVariable(
      name,
      value,
      isGlobal ? 'global' : 'trigger',
      isGlobal ? null : currentScope.key,
      min,
      max,
      ctx.lineNumber,
      choices
    );

    if (!success) {
      ctx.addError(`Name "${name}" is already in use`);
      return;
    }
    if (formula) {
      this.store.setVariableFormula(name, formula.text);
      ctx.pending.push({ kind: 'formula', line: ctx.lineNumber, name, text: formula.text, variables: formula.variables });
    }
    if (isGlobal) ctx.variableLines.set(name, ctx.lineNumber);
    this._recordSource({ kind: 'variable', name });
    ctx.currentAttribute = { name, indent, owner: { kind: 'variable', name }, schema: VARIABLE_MODULATION, modulationLine: null };
  }

  /**
   * A number, or an expression of numbers only (1/16); null otherwise
   */
  _constantNumber(text) {
    if (NUMBER.test(text)) return parseFloat(text);
    const check = ExpressionEvaluator.check(text);
    if (!check.ok || check.variables.length) return null;
    return ExpressionEvaluator.evaluate(text, () => null);
  }

  /**
   * Parse a section header at the left margin
   * Format: master | note [name] | key [char] | play [name] ...
   */
  _parseTrigger(words, indent) {
    const ctx = this.context;
    const triggerType = words[0];
    const triggerName = words.slice(1).join(' ');

    const schema = this.schemas.SchemaUtils.getTriggerSchema(triggerType);
    if (!schema) {
      ctx.addError(`Unknown section type: ${triggerType}`);
      ctx.skipIndent = indent;
      return;
    }

    if (schema.requiresName && !triggerName) {
      ctx.addError(`Section "${triggerType}" needs a name`);
      ctx.skipIndent = indent;
      return;
    }

    if (schema.allowsName === false && triggerName) {
      ctx.addError(`"${triggerType}" takes no name: write "${triggerType}" on its own`);
      ctx.skipIndent = indent;
      return;
    }

    if (triggerType === 'instrument' && !scoreIdentifier.test(triggerName)) {
      ctx.addError('Give the instrument a name, e.g. "instrument tines".');
      ctx.skipIndent = indent;
      return;
    }

    if (triggerName && schema.validateName) {
      const why = schema.validateName(triggerName);
      if (why) {
        ctx.addError(`"${triggerType} ${triggerName}" can never play: expected ${why}`);
        ctx.skipIndent = indent;
        return;
      }
    }

    // Unnamed sections (master, play, bass) are their own scope
    const scopeKey = triggerName ? `${triggerType}_${triggerName}` : triggerType;

    if (ctx.sectionLines.has(scopeKey)) {
      ctx.addWarning(`"${triggerName ? `${triggerType} ${triggerName}` : triggerType}" is already defined on line ${ctx.sectionLines.get(scopeKey)}; these lines add to it`);
    } else {
      ctx.sectionLines.set(scopeKey, ctx.lineNumber);
    }

    ctx.pushScope(triggerType, scopeKey, indent);
    ctx.currentTrigger = { type: triggerType, key: scopeKey };
    ctx.currentComponent = null;
    this._recordSource({ kind: 'trigger', type: triggerType, scopeKey });
  }

  /**
   * Parse component declaration
   * Format: [type] [name]
   */
  _parseComponent(words, indent) {
    const ctx = this.context;
    const componentType = words[0];
    const componentName = words.slice(1).join(' ');

    const schema = this.schemas.SchemaUtils.getComponentSchema(componentType);
    if (!schema) {
      ctx.addError(`Unknown component type: ${componentType}`);
      ctx.skipIndent = indent;
      return;
    }

    if (!componentName) {
      ctx.addError(`Component "${componentType}" requires a name`);
      ctx.skipIndent = indent;
      return;
    }

    const badName = identifierRule(componentName);
    if (badName) {
      ctx.addError(`Invalid component name "${componentName}": ${badName}`);
      ctx.skipIndent = indent;
      return;
    }

    const currentScope = ctx.getCurrentScope();
    const isGlobal = currentScope.type === 'global';

    if (!isGlobal) {
      const triggerSchema = this.schemas.SchemaUtils.getTriggerSchema(currentScope.type);
      if (triggerSchema && !triggerSchema.canContainComponents) {
        const hint = currentScope.type === 'bass'
          ? 'the bass part is played by oscillators with "part bass"'
          : `declare "${componentType} ${componentName}" at the left margin`;
        ctx.addError(`A ${currentScope.type} section can't contain components: ${hint}`);
        ctx.skipIndent = indent;
        return;
      }
    }

    // Long effect tails need a shared bus rather than one per note
    if (currentScope.type === 'instrument' && ['delay', 'reverb'].includes(componentType)) {
      ctx.addError(`Define ${componentType} at the left margin and use "effect ${componentName}" on master.`);
    }

    const success = this.store.addComponent(
      componentType,
      componentName,
      isGlobal ? 'global' : 'trigger',
      isGlobal ? null : currentScope.key,
      {}
    );

    if (!success) {
      ctx.addError(`Component name "${componentName}" is already in use`);
      ctx.skipIndent = indent;
      return;
    }
    ctx.componentLines.set(componentName, ctx.lineNumber);

    // Set as current component for attribute parsing (indent tracked so a
    // dedent back to this level ends the component's attribute block)
    ctx.currentComponent = {
      type: componentType,
      name: componentName,
      scope: isGlobal ? 'global' : 'trigger',
      scopeKey: currentScope.key,
      indent
    };
    this._recordSource({ kind: 'component', type: componentType, name: componentName, scopeKey: currentScope.key });
  }

  /**
   * The component or section the current attribute line belongs to
   */
  _currentOwner() {
    const c = this.context.currentComponent;
    if (c) {
      return { kind: 'component', type: c.type, name: c.name, scopeKey: c.scope === 'global' ? null : c.scopeKey, id: `c:${c.name}` };
    }
    const t = this.context.currentTrigger;
    if (t) {
      return { kind: 'trigger', type: t.type, key: t.key, scopeKey: t.key, id: `t:${t.key}` };
    }
    return null;
  }

  _ownerLabel(owner) {
    return owner.kind === 'component' ? `${owner.type} "${owner.name}"` : this._sectionLabel(owner);
  }

  _setValue(owner, attributeName, value) {
    if (owner.kind === 'component') {
      this.store.updateComponentAttribute(owner.name, attributeName, value);
    } else {
      this.store.setTriggerAttribute(owner.key, attributeName, value);
    }
  }

  _setModulation(owner, attributeName, ref) {
    if (owner.kind === 'variable') {
      this.store.setVariableModulation(owner.name, ref);
    } else if (owner.kind === 'component') {
      this.store.updateComponentAttributeModulation(owner.name, attributeName, ref);
    } else {
      this.store.setTriggerAttributeModulation(owner.key, attributeName, ref);
    }
  }

  /**
   * Parse attribute
   * Format: [name] [value|reference|expression]
   */
  _parseAttribute(words, indent) {
    const ctx = this.context;
    let attributeName = words[0];
    let valueStr = words.slice(1).join(' ');
    const owner = this._currentOwner();

    // `plays` was renamed `part` (Dec 22); the old word still works
    if (attributeName === 'plays' && owner?.kind === 'component' &&
        this.schemas.SchemaUtils.getAttributeSchema(owner.type, 'part')) {
      ctx.addWarning(`"plays" is now "part": write "part ${valueStr || 'both'}"`);
      attributeName = 'part';
    }

    if (!owner) {
      ctx.addError(`Attribute "${attributeName}" must be indented inside a component or section`);
      return;
    }

    let attrSchema;
    if (owner.kind === 'component') {
      attrSchema = this.schemas.SchemaUtils.getAttributeSchema(owner.type, attributeName);
    } else {
      const triggerSchema = this.schemas.SchemaUtils.getTriggerSchema(owner.type);
      if (!triggerSchema || !triggerSchema.canHaveAttributes) {
        ctx.addError(`Section "${owner.type}" cannot have attributes`);
        return;
      }
      attrSchema = this.schemas.SchemaUtils.getTriggerAttributeSchema(owner.type, attributeName);
    }

    this._recordSource(this._ownerNode('attribute', attributeName));

    // A word written on its own (`first`) is turned on
    if (!valueStr && attrSchema?.flag) valueStr = 'on';

    if (!valueStr) {
      ctx.addError(`Attribute "${attributeName}" requires a value`);
      return;
    }

    // A setting that takes several names (master's effects) adds each
    // line's names to the list, in order, rather than replacing it
    if (attrSchema?.list) {
      this._parseListAttribute(owner, attributeName, valueStr, attrSchema);
      ctx.currentAttribute = { name: attributeName, indent, owner, schema: attrSchema, modulationLine: null };
      return;
    }

    const attrKey = `${owner.id}|${attributeName}`;
    if (ctx.attributeLines.has(attrKey)) {
      ctx.addWarning(`"${attributeName}" is already set on line ${ctx.attributeLines.get(attrKey)}; this line replaces it`);
    }
    ctx.attributeLines.set(attrKey, ctx.lineNumber);

    if (!attrSchema && owner.kind === 'trigger' && owner.type === 'instrument') {
      ctx.addError(`Unknown instrument setting "${attributeName}". Set attack, decay, sustain or release here. Indent oscillator settings under their oscillator.`);
      return;
    }

    if (!attrSchema) {
      this._warnUnknownAttribute(owner, attributeName);
      // Still set it - allows for forward compatibility
      const value = ExpressionEvaluator.isExpression(valueStr)
        ? { type: 'expression', value: valueStr }
        : (NUMBER.test(valueStr) ? parseFloat(valueStr) : valueStr);
      this._setValue(owner, attributeName, value);
      ctx.currentAttribute = { name: attributeName, indent, owner, schema: null };
      return;
    }

    const value = this._readValue(valueStr, attrSchema, attributeName, owner);
    if (value !== undefined) {
      this._setValue(owner, attributeName, value);
    }
    // Compressor times were seconds until Dec 22; now milliseconds
    if (owner.type === 'compressor' && ['attack', 'release'].includes(attributeName) &&
        typeof value === 'number' && value > 0 && value < 1) {
      ctx.addWarning(`Compressor times are in milliseconds: ${attributeName} ${valueStr} is ${valueStr} ms; for ${valueStr} seconds write ${+(value * 1000).toFixed(3)}`);
    }

    // Set as current attribute for potential modulation
    ctx.currentAttribute = { name: attributeName, indent, owner, schema: attrSchema, modulationLine: null };
  }

  /**
   * `effect echo room`, or one `effect` line each: the names go on in
   * order. One name is stored as a single reference, as any other setting
   * is; several, as a list.
   */
  _parseListAttribute(owner, attributeName, valueStr, attrSchema) {
    const ctx = this.context;
    const key = `${owner.id}|${attributeName}`;
    let list = ctx.lists.get(key);
    if (!list) ctx.lists.set(key, list = { names: [], refs: [] });
    const wants = orList((attrSchema.acceptsComponents || []).map(article));
    for (const name of valueStr.split(/[\s,]+/).filter(Boolean)) {
      if (!IDENTIFIER.test(name)) {
        ctx.addError(`"${attributeName}" takes the names of ${wants}, not "${name}"`);
        continue;
      }
      ctx.pending.push({
        line: ctx.lineNumber, owner, attributeName, schema: attrSchema, text: name,
        kind: 'component', name, list, index: list.names.length,
      });
      list.names.push(name);
    }
    this._setValue(owner, attributeName, listValue(list.names));
  }

  _warnUnknownAttribute(owner, attributeName) {
    const utils = this.schemas.SchemaUtils;
    const schema = owner.kind === 'component' ? utils.getComponentSchema(owner.type) : utils.getTriggerSchema(owner.type);
    const valid = Object.keys(schema?.attributes || {});
    let message = `Unknown attribute "${attributeName}" for ${owner.kind === 'component' ? `component type "${owner.type}"` : `section "${owner.type}"`}`;
    if (schema?.attributeHint) message += `: ${schema.attributeHint}`;
    else if (valid.length) message += ` (it takes ${valid.join(', ')})`;
    this.context.addWarning(message);
  }

  /**
   * Read an attribute's value against its schema. Returns the value to
   * store, or undefined when the value is wrong (the error says why and
   * the attribute keeps its default). Names are queued for pass 2.
   */
  _readValue(valueStr, attrSchema, attributeName, owner) {
    const ctx = this.context;
    const T = this.schemas.AttributeType;
    const pending = { line: ctx.lineNumber, owner, attributeName, schema: attrSchema, text: valueStr };

    if (attrSchema.type === T.ENUM) {
      if (attrSchema.values.includes(valueStr)) return valueStr;
      // A variable of words (`mode pattern`): pass 2 puts in its value
      const customOk = attrSchema.allowCustom && !(attrSchema.validate && attrSchema.validate(valueStr));
      if (IDENTIFIER.test(valueStr) && !customOk) {
        ctx.pending.push({ ...pending, kind: 'word', name: valueStr });
        return undefined;
      }
      if (attrSchema.allowCustom) {
        const why = attrSchema.validate ? attrSchema.validate(valueStr) : null;
        if (why) {
          ctx.addError(`Invalid ${attributeName} "${valueStr}": expected ${why}`);
          return undefined;
        }
        return valueStr;
      }
      ctx.addError(`Invalid enum value "${valueStr}" for attribute "${attributeName}". Valid values: ${attrSchema.values.join(', ')}`);
      return undefined;
    }

    if (attrSchema.withValue) {
      // `sets pattern updown`: a variable and the value a tap gives it
      const m = valueStr.match(/^(\S+)\s+(\S+)$/);
      if (!m || !IDENTIFIER.test(m[1])) {
        ctx.addError(`Write "${attributeName}" as the variable and its value: ${attributeName} pattern updown`);
        return undefined;
      }
      ctx.pending.push({ ...pending, kind: 'variable', name: m[1], setTo: m[2] });
      return undefined;
    }

    if (attrSchema.type === T.COMPONENT_REF || attrSchema.type === T.VARIABLE_REF) {
      const wants = attrSchema.type === T.VARIABLE_REF
        ? 'a variable'
        : orList((attrSchema.acceptsComponents || []).map(article));
      if (!IDENTIFIER.test(valueStr)) {
        ctx.addError(`"${attributeName}" takes the name of ${wants}, not "${valueStr}"`);
        return undefined;
      }
      ctx.pending.push({ ...pending, kind: attrSchema.type === T.VARIABLE_REF ? 'variable' : 'component', name: valueStr });
      return valueStr; // replaced by a reference in pass 2
    }

    // A delay time or lfo rate in bars or beats follows master tempo
    if (attrSchema.tempoSync) {
      const bars = parseSynced(valueStr);
      if (bars !== null) {
        return withRange({ type: 'expression', value: valueStr, sync: { bars, as: attrSchema.tempoSync } }, attrSchema);
      }
    }

    // Numeric attribute
    if (NUMBER.test(valueStr)) {
      return this._clamp(parseFloat(valueStr), attrSchema, attributeName, valueStr);
    }

    // A number with a unit: 300ms, 1.5s, 2k, 50%, 7st
    const unitValue = withUnit(valueStr, attrSchema);
    if (unitValue) {
      if (unitValue.error) {
        ctx.addError(`"${attributeName}" ${unitValue.error}`);
        return undefined;
      }
      return this._clamp(unitValue.n, attrSchema, attributeName, valueStr);
    }

    const canReference = !!attrSchema.canReference?.includes(T.VARIABLE_REF);

    // A sharp note (a#5) can't be a variable's name: it is the note
    if (unitKind(attrSchema) === 'frequency' && !IDENTIFIER.test(valueStr) && noteFrequency(valueStr) !== null) {
      return this._clamp(noteFrequency(valueStr), attrSchema, attributeName, valueStr);
    }

    if (IDENTIFIER.test(valueStr)) {
      // A note name where a frequency goes (c5), unless a variable has
      // that name (pass 2 decides)
      const noteHz = unitKind(attrSchema) === 'frequency' ? noteFrequency(valueStr) : null;
      ctx.pending.push({ ...pending, kind: 'name', name: valueStr, canReference, noteHz });
      return valueStr; // replaced by a reference in pass 2
    }

    const check = ExpressionEvaluator.check(valueStr);
    if (!check.ok) {
      let hint = '';
      if (/^-?\d*\.?\d+\s*[a-z%]+$/i.test(valueStr)) hint = ': the units are ms, s, hz, khz (or k), st, cents, db and %';
      else if (/^-?[\d.]+(\s+-?[\d.]+)+$/.test(valueStr)) hint = ': one number per line';
      ctx.addError(`"${valueStr}" is not a number${hint}`);
      return undefined;
    }

    if (check.variables.length === 0) {
      // Numbers only (1/16): out of range, the clamped number replaces it
      const n = ExpressionEvaluator.evaluate(valueStr, () => null);
      if (n === null) {
        ctx.addError(`"${valueStr}" is not a number`);
        return undefined;
      }
      const clamped = this._clamp(n, attrSchema, attributeName, valueStr);
      return clamped === n ? { type: 'expression', value: valueStr } : clamped;
    }

    if (!canReference) {
      ctx.addError(`"${attributeName}" takes a number and can't use variables`);
      return undefined;
    }
    ctx.pending.push({ ...pending, kind: 'expression', variables: check.variables });
    return withRange({ type: 'expression', value: valueStr }, attrSchema);
  }

  /**
   * Out-of-range numbers are clamped, with a warning on the line
   */
  _clamp(n, schema, attributeName, text, line = this.context.lineNumber) {
    // The slider's range is only where the panel's control runs; the text
    // may go as far as the attribute's hard range (textRange)
    const { min, max } = textRange(schema);
    const span = `${min === -Infinity ? 'any' : min} to ${max === Infinity ? 'any' : max}`;
    if (n < min) {
      this.context.addWarning(`${attributeName} ${text} is below the range ${span}; playing ${min}`, line);
      return min;
    }
    if (n > max) {
      this.context.addWarning(`${attributeName} ${text} is above the range ${span}; playing ${max}`, line);
      return max;
    }
    return n;
  }

  /**
   * Warn when a value computed from variables falls outside the range
   * (its variables can still move, so it is not rewritten)
   */
  _warnRange(n, schema, attributeName, text, line) {
    const { min, max } = textRange(schema);
    if (typeof n !== 'number' || !Number.isFinite(n)) return;
    if (n < min || n > max) {
      this.context.addWarning(`${attributeName} ${text} is ${n}, outside the range ${min} to ${max}`, line);
    }
  }

  /**
   * Parse modulation line
   * Format: modulation <source> [* amount]
   * The source is an lfo, envelope or noise by name, or velocity, key or
   * bend; the amount a number, a variable or an expression of them.
   */
  _parseModulation(content, indent) {
    const ctx = this.context;
    const rest = content.replace(/^modulation\s*/, '').trim();
    if (!rest) {
      ctx.addError('Modulation requires a modulator name (e.g., "modulation vibrato")');
      return;
    }

    const match = rest.match(/^([a-zA-Z_][\w]*)(?:\s*\*\s*(.+))?$/);
    if (!match) {
      ctx.addError(`Invalid modulation syntax: "${rest}" (expected "name" or "name * amount")`);
      return;
    }

    const attr = ctx.currentAttribute;
    if (!attr) {
      ctx.addError('Modulation must be nested under an attribute or a variable');
      return;
    }

    if (attr.owner.kind === 'variable' || attr.owner.kind === 'override') {
      this._recordSource({ kind: 'modulation', attribute: 'modulation', variable: attr.owner.name });
    } else {
      this._recordSource(this._ownerNode('modulation', 'modulation'));
    }

    if (attr.owner.kind === 'override') {
      ctx.addError(`Write the modulation under the variable's own line ("variable ${attr.name} = ..."), not under a section's value for it`);
      return;
    }
    if (!attr.schema || !attr.schema.acceptsModulation) {
      const why = attr.schema?.noModulation
        || (attr.owner.kind === 'variable' ? 'the variable line above has a mistake' : null)
        || (attr.schema && !NUMERIC_TYPES.has(attr.schema.type) ? 'it isn\'t a number' : null);
      ctx.addError(`"${attr.name}" can't be modulated${why ? `: ${why}` : ''}`);
      return;
    }

    attr.modulationLine = ctx.lineNumber;

    const amount = this._readAmount(match[2]);
    if (amount === undefined) return;

    const modulationRef = {
      type: 'component_ref',
      value: match[1],
      componentType: null,  // resolved in pass 2
      amount,
    };
    // Several modulation lines under one number are all heard, summed:
    // one is stored as a reference, several as a list (modulationRefs
    // reads both)
    attr.modulations = [...(attr.modulations || []), modulationRef];
    this._setModulation(attr.owner, attr.name, attr.modulations.length > 1 ? attr.modulations.slice() : modulationRef);
    ctx.pending.push({
      kind: 'modulation', line: ctx.lineNumber, owner: attr.owner, attributeName: attr.name,
      schema: attr.schema, name: match[1], ref: modulationRef,
    });
  }

  /**
   * A modulation amount: a number, or a variable or expression read live.
   * undefined when it is wrong (the error says why).
   */
  _readAmount(text) {
    const ctx = this.context;
    if (text === undefined) return 1;
    const t = text.trim();
    if (NUMBER.test(t)) return parseFloat(t);
    const check = ExpressionEvaluator.check(t);
    if (!check.ok) {
      ctx.addError(`Modulation amount "${t}" is not a number, a variable or an expression of them`);
      return undefined;
    }
    if (check.variables.length === 0) {
      const n = ExpressionEvaluator.evaluate(t, () => null);
      if (n === null) {
        ctx.addError(`Modulation amount "${t}" is not a number`);
        return undefined;
      }
      return n;
    }
    ctx.pending.push({ kind: 'amount', line: ctx.lineNumber, text: t, variables: check.variables });
    return IDENTIFIER.test(t) ? { type: 'variable_ref', value: t } : { type: 'expression', value: t };
  }

  /**
   * PASS 2: resolve every name a value or modulation refers to
   */
  _resolvePending() {
    const ctx = this.context;
    this._checkFormulas();
    for (const p of ctx.pending) {
      const info = this.store.getNameInfo(p.name || '') || null;
      const err = (message) => ctx.addError(message, p.line);
      switch (p.kind) {
        case 'component': {
          if (p.owner.kind === 'trigger') ctx.masterUsed.add(p.name);
          const accepts = p.schema.acceptsComponents || [];
          const wants = orList(accepts.map(article));
          let ref;
          if (!info) {
            err(`Nothing is named "${p.name}": "${p.attributeName}" needs ${wants}`);
          } else if (!accepts.includes(info.type)) {
            err(`"${p.name}" is ${article(info.type)}; "${p.attributeName}" needs ${wants}`);
          } else {
            ref = { type: 'component_ref', value: p.name, componentType: info.type };
            ctx.usedNames.add(p.name);
          }
          if (p.list) {
            // (each name of a list in turn; the last one leaves the whole list)
            p.list.refs[p.index] = ref ?? null;
            this._setValue(p.owner, p.attributeName, listValue(p.list.refs.filter(Boolean)));
          } else {
            this._setValue(p.owner, p.attributeName, ref);
          }
          break;
        }
        case 'word': {
          // `mode pattern`: the attribute takes the variable's word now; a
          // tap that cycles it rewrites the variable's line, and re-parses
          const meta = info && info.type === 'variable' ? this.store.getVariableMetadata(p.name) : null;
          // (a held pad that sets it gives its word while held)
          const held = meta ? this.store.heldVariable?.(p.name) : undefined;
          const word = meta && typeof meta.value === 'string'
            ? (typeof held === 'string' && meta.choices?.includes(held) ? held : meta.value) : null;
          const s = p.schema;
          if (word !== null && (s.values.includes(word) || (s.allowCustom && !(s.validate && s.validate(word))))) {
            this._setValue(p.owner, p.attributeName, word);
            this.store.setWordLink(p.owner.kind === 'component' ? p.owner.name : p.owner.key, p.attributeName, p.name);
          } else if (word !== null) {
            err(`"${p.name}" is "${word}", which "${p.attributeName}" doesn't take. Valid values: ${s.values.join(', ')}`);
          } else if (meta) {
            err(`"${p.name}" holds a number; "${p.attributeName}" takes a word (${s.values.slice(0, 6).join(', ')}${s.values.length > 6 ? ', ...' : ''})`);
          } else if (s.allowCustom && s.validate) {
            err(`Invalid ${p.attributeName} "${p.name}": expected ${s.validate(p.name)}`);
          } else {
            err(`Invalid enum value "${p.name}" for attribute "${p.attributeName}". Valid values: ${s.values.join(', ')}`);
          }
          break;
        }
        case 'variable': {
          if (info && info.type === 'variable' && p.schema.needsChoices && !this.store.getVariableMetadata(p.name)?.choices) {
            err(`"${p.attributeName}" needs a variable with choices, like: variable ${p.name} = up [up, updown, down]`);
          } else if (info && info.type === 'variable' && p.setTo !== undefined) {
            const meta = this.store.getVariableMetadata(p.name);
            const words = typeof meta.value === 'string';
            const to = words ? p.setTo : this._constantNumber(p.setTo);
            if (to === null) {
              err(`"${p.name}" holds a number, not "${p.setTo}"`);
            } else if (meta.choices && !meta.choices.includes(to)) {
              err(`"${p.setTo}" isn't one of ${p.name}'s choices: ${meta.choices.join(', ')}`);
            } else {
              this._setValue(p.owner, p.attributeName, { type: 'variable_ref', value: p.name, set: to });
            }
          } else if (info && info.type === 'variable') {
            this._setValue(p.owner, p.attributeName, { type: 'variable_ref', value: p.name });
          } else {
            err(info
              ? `"${p.name}" is ${article(info.type)}; "${p.attributeName}" needs a variable`
              : `No variable is named "${p.name}"`);
            this._setValue(p.owner, p.attributeName, undefined);
          }
          break;
        }
        case 'name': {
          const acceptsMod = p.schema.acceptsModulation || [];
          if (info && info.type === 'variable' && typeof this.store.getVariableMetadata(p.name)?.value === 'string') {
            err(`"${p.name}" holds words; "${p.attributeName}" takes a number`);
            this._setValue(p.owner, p.attributeName, undefined);
          } else if (info && info.type === 'variable') {
            if (p.canReference) {
              this._setValue(p.owner, p.attributeName, withRange({ type: 'variable_ref', value: p.name }, p.schema));
              this._warnRange(this.store.resolveVariable(p.name, p.owner.scopeKey), p.schema, p.attributeName, p.text, p.line);
            } else {
              err(`"${p.attributeName}" takes a number and can't use the variable "${p.name}"`);
              this._setValue(p.owner, p.attributeName, undefined);
            }
          } else if (info && acceptsMod.includes(info.type)) {
            // BACKWARDS COMPATIBILITY: "pitch vibrato" is "pitch 0" with a
            // nested "modulation vibrato"
            ctx.addWarning(
              `Deprecated syntax: "${p.attributeName} ${p.name}". ` +
              `Use "${p.attributeName} ${p.schema.default}" with nested "modulation ${p.name}" instead.`,
              p.line
            );
            this._setValue(p.owner, p.attributeName, p.schema.default);
            this._setModulation(p.owner, p.attributeName, { type: 'component_ref', value: p.name, componentType: info.type, amount: 1 });
          } else if (info) {
            err(`"${p.name}" is ${article(info.type)}, not a number${p.canReference ? ' or a variable' : ''}`);
            this._setValue(p.owner, p.attributeName, undefined);
          } else if (p.noteHz !== null && p.noteHz !== undefined) {
            this._setValue(p.owner, p.attributeName, this._clamp(p.noteHz, p.schema, p.attributeName, p.text, p.line));
          } else {
            err(`Unknown name "${p.name}": "${p.attributeName}" needs a number${p.canReference ? ' or a variable' : ''}`);
            this._setValue(p.owner, p.attributeName, undefined);
          }
          break;
        }
        case 'expression': {
          const unknown = p.variables.filter(v => this.store.getNameInfo(v)?.type !== 'variable');
          if (unknown.length) {
            err(`Unknown variable${unknown.length > 1 ? 's' : ''} ${unknown.map(v => `"${v}"`).join(', ')} in "${p.text}"`);
            this._setValue(p.owner, p.attributeName, undefined);
            break;
          }
          const n = ExpressionEvaluator.evaluate(p.text, (v) => this.store.resolveVariable(v, p.owner.scopeKey));
          this._warnRange(n, p.schema, p.attributeName, p.text, p.line);
          break;
        }
        case 'modulation': {
          const accepts = p.schema.acceptsModulation || [];
          if (Object.hasOwn(BUILT_IN_SOURCES, p.name)) {
            p.ref.componentType = p.name;
            p.ref.builtIn = true;
          } else if (info && info.type === 'variable') {
            err(`"${p.name}" is a variable, and a variable can't modulate; to scale a modulation by it, write "modulation <lfo> * ${p.name}"`);
          } else if (!info) {
            err(`Modulator "${p.name}" not found or is not a component`);
          } else if (!accepts.includes(info.type)) {
            err(`Component "${p.name}" is type "${info.type}", but "${p.attributeName}" can only be modulated by ${orList(MODULATOR_TYPES.map(article))}, velocity, key or bend`);
          } else {
            p.ref.componentType = info.type;
          }
          break;
        }
        case 'amount': {
          const unknown = p.variables.filter(v => this.store.getNameInfo(v)?.type !== 'variable');
          if (unknown.length) {
            err(`Unknown variable${unknown.length > 1 ? 's' : ''} ${unknown.map(v => `"${v}"`).join(', ')} in the modulation amount "${p.text}"`);
          }
          break;
        }
      }
    }
  }

  /**
   * Variables made from others: every name must be a variable, and none
   * may be made from itself, however far round
   */
  _checkFormulas() {
    const ctx = this.context;
    const formulas = new Map(ctx.pending.filter(p => p.kind === 'formula').map(p => [p.name, p]));
    const broken = new Set();
    for (const p of formulas.values()) {
      const unknown = p.variables.filter(v => this.store.getNameInfo(v)?.type !== 'variable');
      if (unknown.length) {
        ctx.addError(`Unknown variable${unknown.length > 1 ? 's' : ''} ${unknown.map(v => `"${v}"`).join(', ')} in "${p.text}"`, p.line);
        broken.add(p.name);
      }
    }
    const reaches = (from, target, seen = new Set()) => {
      const f = formulas.get(from);
      if (!f || seen.has(from)) return false;
      seen.add(from);
      return f.variables.some(v => v === target || reaches(v, target, seen));
    };
    for (const p of formulas.values()) {
      if (broken.has(p.name)) continue;
      if (reaches(p.name, p.name)) {
        ctx.addError(p.variables.includes(p.name)
          ? `"${p.name}" can't be made from itself`
          : `"${p.name}" is made from variables that are made from it: take one out`, p.line);
        broken.add(p.name);
      }
    }
    for (const name of broken) this.store.setVariableFormula(name, null);
    // The number it gives now, for the panel and the range checks
    for (const p of formulas.values()) {
      const info = this.store.getNameInfo(p.name);
      const data = info?.scopeKey
        ? this.store.variables.triggers[info.scopeKey]?.[p.name]
        : this.store.variables.global[p.name];
      const n = broken.has(p.name) ? 0 : this.store.resolveVariable(p.name, info?.scopeKey ?? null);
      if (data) data.value = typeof n === 'number' ? n : 0;
    }
  }

  /**
   * After every name is known: modulation loops, velocity and key where no
   * note is, and a variable's modulation reaching uses that can't move
   */
  _checkModulations() {
    const ctx = this.context;
    const store = this.store;
    const mods = ctx.pending.filter(p => p.kind === 'modulation' && p.ref.componentType);

    // What each modulator component is moved by (its own lines and the
    // lines under the variables its attributes use)
    const sourcesOf = (name) => {
      const component = store.getComponent(name);
      if (!component || !MODULATOR_TYPES.includes(component.type)) return [];
      const found = [];
      for (const value of Object.values(component.attributes || {})) {
        if (!value || typeof value !== 'object' || value.type) continue;
        for (const ref of [value.modulation ?? []].flat()) {
          if (ref?.componentType) found.push(ref.value);
        }
        for (const v of variablesIn(value.value)) {
          for (const ref of [store.getVariableModulation(v) ?? []].flat()) {
            if (ref?.componentType) found.push(ref.value);
          }
        }
      }
      return found;
    };
    const reaches = (from, target, seen = new Set()) => {
      if (from === target) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return sourcesOf(from).some(next => reaches(next, target, seen));
    };
    // Modulator components that use a variable
    const usersOf = (variable) => {
      const users = [];
      for (const instances of Object.values(store.components.global)) {
        for (const component of Object.values(instances)) {
          if (!MODULATOR_TYPES.includes(component.type)) continue;
          const uses = Object.values(component.attributes || {}).some(value =>
            value && typeof value === 'object' && !value.type && variablesIn(value.value).includes(variable));
          if (uses) users.push(component.name);
        }
      }
      return users;
    };

    // Every line of a loop is marked, then none of them plays
    const looped = [];
    for (const p of mods) {
      if (p.ref.builtIn) continue;
      const owners = p.owner.kind === 'component' ? [p.owner.name]
        : p.owner.kind === 'variable' ? usersOf(p.owner.name) : [];
      const loop = owners.find(owner => reaches(p.name, owner));
      if (loop) {
        ctx.addError(p.name === loop
          ? `"${loop}" can't modulate itself`
          : `"${p.name}" and "${loop}" modulate each other in a loop: take one of the lines out`, p.line);
        looped.push(p);
      }
    }
    for (const p of looped) p.ref.componentType = null;

    // velocity and key describe a note; master's own output has none
    for (const p of mods) {
      if (!['velocity', 'key'].includes(p.name)) continue;
      const live = p.schema.modulationTiming === 'live';
      const onMaster = p.owner.kind === 'trigger' && p.owner.type === 'master';
      const masterComponent = p.owner.kind === 'component' && ctx.masterUsed.has(p.owner.name);
      if (live && (onMaster || masterComponent)) {
        ctx.addWarning(`"${p.name}" belongs to a note, and ${onMaster ? 'master' : `"${p.owner.name}" (used by master)`} works on every note at once, so it does nothing here`, p.line);
      }
    }

    // A variable's modulation moves only the uses that can move
    for (const p of mods) {
      if (p.owner.kind !== 'variable') continue;
      const stuck = ctx.pending.filter(q =>
        ((q.kind === 'name' && q.name === p.owner.name) || (q.kind === 'expression' && q.variables.includes(p.owner.name))) &&
        q.schema && !q.schema.acceptsModulation);
      if (!stuck.length) continue;
      const list = stuck.slice(0, 3).map(q => `${q.attributeName} on line ${q.line}`).join(', ');
      const why = stuck[0].schema.noModulation ? ` (${stuck[0].schema.noModulation})` : '';
      ctx.addWarning(`"${p.owner.name}" moves only what can be modulated: ${list} stays where it is${why}`, p.line);
    }
  }

  /**
   * An oscillator's `play <name>` must name a `play <name>` section
   */
  _checkPlayReferences() {
    const oscillators = this.store.components.global.oscillators || {};
    for (const [name, osc] of Object.entries(oscillators)) {
      const ref = osc.attributes && osc.attributes.play;
      const playName = ref && typeof ref === 'object' ? ref.value : ref;
      if (!playName || playName === 'main') continue;
      if (this.store.components.triggers[`play_${playName}`]) continue;
      let line = null;
      for (const [n, node] of this.context.sourceMap) {
        if (node.kind === 'attribute' && node.attribute === 'play' &&
            node.owner && node.owner.kind === 'component' && node.owner.name === name) line = n;
      }
      this.context.warnings.push({
        line,
        message: `No "play ${playName}" section: oscillator "${name}" uses the main play`,
      });
    }
  }

  /**
   * Every instrument needs a sound, and every track's instrument must
   * exist. Definitions may follow the score, so this runs in pass 2.
   */
  _checkInstruments(loop) {
    const names = new Set();
    const error = (line, message) => this.context.errors.push({ line, message });
    for (const [line, node] of this.context.sourceMap) {
      if (node.kind !== 'trigger' || node.type !== 'instrument') continue;
      const name = node.scopeKey.slice('instrument_'.length);
      if (names.has(name)) {
        error(line, `An instrument named "${name}" already exists. Give each sound a different name.`);
        continue;
      }
      names.add(name);
      const { oscillators } = this.store.getTriggerScopedComponents(node.scopeKey);
      if (!Object.values(oscillators ?? {}).some(osc => osc.attributes.part?.value !== 'bass' && osc.attributes.part !== 'bass')) {
        error(line, `Add an oscillator to instrument "${name}". A track needs at least one oscillator with part chord or both.`);
      }
    }
    for (const track of loop?.tracks ?? []) {
      if (track.instrument && !names.has(track.instrument)) {
        error(track.instrumentLine, `Unknown instrument "${track.instrument}". Define "instrument ${track.instrument}" at the left margin or remove this line to use the main sound.`);
      }
    }
  }

  /**
   * A delay's feedback past 95 grows into a runaway unless master's
   * limiter guards the output: without it, 95 is played
   */
  _checkFeedback() {
    if (this.store.getTriggerAttribute('master', 'limiter') === 'on') return;
    for (const component of Object.values(this.store.components.global.delays || {})) {
      const raw = component.attributes?.feedback;
      const n = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
      if (typeof n !== 'number' || n <= 95) continue;
      this.store.updateComponentAttribute(component.name, 'feedback', 95);
      this.context.addWarning(`feedback ${n} only with "limiter on" under master (the echoes would grow without end); playing 95`,
        this.context.attributeLines.get(`c:${component.name}|feedback`) ?? null);
    }
  }

  /**
   * Settings that only mean something together (a band's low and high):
   * one without the other is ignored, and the editor says so
   */
  _checkPairedAttributes() {
    const { SchemaUtils: utils } = this.schemas;
    const check = (instances) => {
      for (const component of Object.values(instances || {})) {
        const attrs = utils.getComponentSchema(component?.type)?.attributes || {};
        for (const [attr, schema] of Object.entries(attrs)) {
          if (!schema.pairedWith || component.attributes[attr] === undefined) continue;
          if (component.attributes[schema.pairedWith] !== undefined) continue;
          this.context.addWarning(
            `"${attr}" needs "${schema.pairedWith}" too: write both, or use frequency and width`,
            this.context.attributeLines.get(`c:${component.name}|${attr}`) ?? null
          );
        }
      }
    };
    for (const instances of Object.values(this.store.components.global)) check(instances);
    for (const scope of Object.values(this.store.components.triggers)) {
      for (const instances of Object.values(scope || {})) check(instances);
    }
  }

  /**
   * A global component that only sounds when a section names it (a
   * master filter, effect or compressor) does nothing until one does
   */
  _checkUnusedComponents() {
    const { SchemaUtils: utils, TRIGGER_SCHEMAS: triggers } = this.schemas;
    const usedBy = new Map(); // component type -> [{ section, attribute }]
    for (const [section, schema] of Object.entries(triggers)) {
      for (const [attribute, attrSchema] of Object.entries(schema.attributes || {})) {
        for (const type of attrSchema.acceptsComponents || []) {
          if (!usedBy.has(type)) usedBy.set(type, []);
          usedBy.get(type).push({ section, attribute });
        }
      }
    }
    for (const instances of Object.values(this.store.components.global)) {
      for (const [name, component] of Object.entries(instances)) {
        const slots = usedBy.get(component.type);
        if (!slots || this.context.usedNames.has(name) || !utils.getComponentSchema(component.type)) continue;
        const how = orList(slots.map(s => `"${s.attribute} ${name}" under ${s.section}`));
        this.context.addWarning(
          `${component.type} "${name}" isn't used, so it does nothing: add ${how}`,
          this.context.componentLines.get(name) ?? null
        );
      }
    }
  }
}

/**
 * Create global parser instance
 * Note: This will be initialized after schemas and instanceStore are loaded
 */
let parser = null;

function initializeParser() {
  if (typeof COMPONENT_SCHEMAS === 'undefined' || typeof instanceStore === 'undefined') {
    console.error('Cannot initialize parser: schemas or instanceStore not loaded');
    return;
  }

  parser = new Parser({
    AttributeType,
    ComponentRole,
    COMPONENT_SCHEMAS,
    TRIGGER_SCHEMAS,
    SchemaUtils
  }, instanceStore);

}

export { ExpressionEvaluator, Parser, parser, initializeParser, stripComment };
