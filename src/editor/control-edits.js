import { ChangeSet } from '@codemirror/state';
import { InstanceStore } from '../dsl/instance-store.js';
import { Parser } from '../dsl/parser.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
import * as schemas from '../dsl/schemas.js';
import { resolveNumeric } from '../engine/resolve.js';
import { inheritedValue } from '../ui/panel-layout.js';
import {
  formatWriteBackValue as print, insertionPoint, valueSpan, variableSliderRange,
  writeBackChange, writeBackLine, writeBackQuery,
} from '../ui/write-back.js';

// A link is just a global variable and a use of it. Learning adds a cc
// block. Prepare one transaction against the current text, never the live
// store, so a failed edit cannot leave a partial instrument behind.
function read(doc) {
  const store = new InstanceStore();
  const result = new Parser(schemas, store).parse(doc.toString());
  if (!result.success) return null;
  return { doc, store, lines: result.sourceMap.lines };
}

function finish(doc, changes, name, number = null) {
  if (changes.some(c => !c)) return invalid;
  changes.sort((a, b) => a.from - b.from);
  const next = ChangeSet.of(changes, doc.length).apply(doc);
  if (!read(next)) return { error: 'Check the score before changing this link.' };
  return { changes, name, number };
}

const round = n => Number(print(n));
const invalid = { error: 'Choose a numeric control in a valid score.' };

function variablesFor(store, scopeKey, target) {
  const cc = store.getTriggersByType('cc');
  return Object.entries(store.variables.global)
    .filter(([name]) => !store.hasVariableOverride(name, scopeKey))
    .map(([name, { value, min, max }]) => {
      const numbers = cc.filter(key => store.getTriggerAttribute(key, 'controls')?.value === name)
        .map(key => Number(key.slice(3)));
      const slider = target.type === 'variable' && target.name === name && +target.max > +target.min
        ? { min: +target.min, max: +target.max, step: +target.step || 1 } : null;
      const range = variableSliderRange(value, min, max, slider);
      return { name, value, ...range, number: numbers[0] ?? null, numbers };
    });
}

// Prefer a plain reference when it already fits. Otherwise use the
// longest practical travel with readable endpoints and the same sound.
// At either extreme there may be no such slope. Offer the native range
// for preview, but require explicit endpoints before changing the sound.
export function linkRange(info, variable) {
  if (info.linked && variable.name === info.name) return { from: info.from, to: info.to };
  const { min, max, value } = info;
  if (value === variable.value && variable.min >= min && variable.max <= max) {
    return { from: variable.min, to: variable.max };
  }
  const t = (variable.value - variable.min) / (variable.max - variable.min);
  if ((t === 0 && value === max) || (t === 1 && value === min)) return { from: max, to: min };
  const size = Math.min(t > 0 ? (value - min) / t : Infinity, t < 1 ? (max - value) / (1 - t) : Infinity);
  if (size > 0) {
    // The distance on either side of the source sets the ratio. Fit
    // whole units first, then tenths, without throwing away much travel.
    const left = variable.value - variable.min;
    const right = variable.max - variable.value;
    if ([left, right, value].every(Number.isSafeInteger)) {
      let a = left, b = right;
      while (b) [a, b] = [b, a % b];
      const unit = (left + right) / a;
      for (const scale of [1, 10, 100]) {
        const travel = unit * Math.floor(size * scale / unit + 1e-9) / scale;
        if (travel >= size * .8) return { from: round(value - travel * t), to: round(value + travel * (1 - t)) };
      }
    }
    return { from: round(value - size * t), to: round(value + size * (1 - t)) };
  }
  return { from: min, to: max };
}

function expression({ name, min, max }, from, to) {
  if (from === min && to === max) return name;
  const input = min === 0 ? name : `(${name} ${min < 0 ? '+' : '-'} ${print(Math.abs(min))})`;
  const span = print(Math.abs(to - from));
  const ratio = span === print(max - min) ? '' : ` * ${span} / ${print(max - min)}`;
  return `${print(from)} ${to < from ? '-' : '+'} ${input}${ratio}`;
}

// Only direct links and the reversible range form above belong to the
// panel. Never replace other calculations, even if they use one variable.
function readLink(raw, variables) {
  if (raw.sync) return { error: 'Edit this tempo-synced value in the score.' };
  const text = raw.value;
  const name = raw.type === 'expression' ? ExpressionEvaluator.check(text).variables[0] : text;
  const source = variables.find(v => v.name === name);
  if (!source) return { error: 'Choose a global variable or a number.' };
  if (raw.type === 'variable_ref') return { ...source, from: source.min, to: source.max };
  return rangeLink(text, source) ?? { error: 'Edit this expression in the score.' };
}

// Recognise only the exact range the editor would write. A hand-written
// expression with the same endpoints may have a different curve.
export function rangeLink(text, source) {
  if (!source || !(source.max > source.min)) return;
  const from = round(ExpressionEvaluator.evaluate(text, () => source.min));
  const to = round(ExpressionEvaluator.evaluate(text, () => source.max));
  if (text !== expression(source, from, to)) return;
  return { ...source, from, to };
}

// Accept either a panel scope (key_a) or the separate type and name
// passed to write-back (key, a). Voice names are the internal scope IDs.
function describe(context, target) {
  if (!context || typeof target?.type !== 'string') return invalid;
  const { store } = context;
  const { type, name, attribute } = target;
  if (type === 'variable') {
    const variables = variablesFor(store, null, target);
    const source = variables.find(v => v.name === name);
    return source ? { ...source, from: source.min, to: source.max, linked: false, variables }
      : { error: 'Only global variables can be learned.' };
  }

  const trigger = type.split('_')[0];
  const isTrigger = Object.hasOwn(schemas.TRIGGER_SCHEMAS, trigger);
  const component = isTrigger ? null : store.getComponent(name);
  const named = name != null && name !== '';
  const scopeKey = isTrigger ? (named ? `${trigger}_${name}` : type) : component?.scopeKey;
  if (isTrigger && type !== trigger && type !== scopeKey) return invalid;
  if (isTrigger ? !store.components.triggers[scopeKey] : component?.type !== type) return invalid;
  const schema = isTrigger ? schemas.SchemaUtils.getTriggerAttributeSchema(trigger, attribute)
    : schemas.SchemaUtils.getAttributeSchema(type, attribute, component.model);
  if (!schema?.canReference?.includes('variable_ref') || !Number.isFinite(schema.min)) return invalid;
  const raw = isTrigger ? store.getTriggerAttribute(scopeKey, attribute)
    : store.getComponentAttribute(name, attribute).value;
  const variables = variablesFor(store, scopeKey, target);
  const link = raw && typeof raw === 'object' ? readLink(raw, variables) : null;
  if (link?.error) return link;
  const { min, max, step = 1 } = schema;
  const inherited = inheritedValue(schema, attribute, {
    triggers: store.components.triggers, triggerSchemas: schemas.TRIGGER_SCHEMAS,
    resolve: v => resolveNumeric(store, v, scopeKey),
  });
  // An oscillator in an instrument takes that envelope before master's.
  const local = schema.inherits && scopeKey?.startsWith('instrument_')
    ? store.getTriggerAttribute(scopeKey, attribute) : null;
  const fallback = inherited?.value ?? (target.value == null ? schema.default ?? schema.unset : +target.value);
  // Playback bounds a reference at its destination. Before writing a
  // literal, check the source number so unlinking can't silently replace
  // a value like 180 with the slider maximum of 100. A modeled voice
  // explicitly freezes the rounded position heard on its control.
  let value = type !== 'voice' && raw?.type === 'variable_ref'
    ? link.value : resolveNumeric(store, raw ?? local, scopeKey, fallback);
  if (!Number.isFinite(value)) return invalid;
  if (type === 'voice') value = Math.max(min, Math.min(max, Math.round(value)));
  value = round(value);
  if (value < min || value > max) return { error: `Bring this value between ${min} and ${max} first.` };
  const subject = type === 'voice' ? scopeKey.slice('instrument_'.length) : (scopeKey && isTrigger ? scopeKey : name);
  const base = `${subject}_${attribute}`.replace(/\W/g, '_');
  let suggestion = base;
  for (let n = 2; store.getNameInfo(suggestion); n++) suggestion = base + n;
  const query = writeBackQuery(isTrigger ? trigger : type,
    isTrigger ? scopeKey.slice(trigger.length + 1) : name, attribute, Object.keys(schemas.TRIGGER_SCHEMAS));
  // The parser folds out-of-bounds constant expressions into numbers.
  // Protect their original text exactly as we protect live calculations.
  const line = !link && writeBackLine(context.lines, query);
  if (line) {
    const text = context.doc.line(line).text;
    const span = valueSpan(text, 'attribute');
    if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(text.slice(span.from, span.to))) {
      return { error: 'Edit this expression in the score.' };
    }
  }
  return {
    value, min, max, step, suggestion, variables, query,
    linked: !!link, name: link?.name, number: link?.number ?? null, numbers: link?.numbers ?? [],
    from: link?.from ?? min, to: link?.to ?? max,
  };
}

export function controlInfo(doc, target) {
  return describe(read(doc), target);
}

function setAttribute({ lines, doc }, query, value) {
  const line = writeBackLine(lines, query);
  if (line) return writeBackChange(doc.line(line), 'attribute', value);
  const point = insertionPoint(lines, query, n => doc.line(n).text, doc.lines);
  if (!point) return null;
  const at = doc.line(point.after).to;
  return { from: at, to: at, insert: `\n${point.indent}${query.attribute} ${value}` };
}

// A CC can already have comments, duplicated definitions or unrelated
// lines. Only a simple, unambiguous assignment can be moved or removed.
function mapping({ lines, store, doc }, number) {
  const scope = `cc_${number}`;
  let header, controls;
  for (const [line, node] of lines) {
    if (node.kind === 'trigger' && node.type === 'cc' && Number(node.scopeKey.slice(3)) === number) {
      if (header || node.scopeKey !== scope) return null;
      header = line;
    } else if (node.owner?.scopeKey === scope) {
      if (controls || node.attribute !== 'controls') return null;
      controls = line;
    }
  }
  // A local variable has no owner in the source map. Removing its
  // section header would move it into the previous section.
  if (!header) return {};
  for (let n = header + 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (!text.trim() || text.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(text)) break;
    if (n !== controls) return null;
  }
  return { header, controls, name: store.getTriggerAttribute(scope, 'controls')?.value };
}

export function mapControl(doc, target, { name, number, from, to, replace } = {}) {
  const context = read(doc);
  const info = describe(context, target);
  if (info.error) return info;
  const { store, lines } = context;
  name ??= info.name ?? info.suggestion;
  if (typeof name !== 'string' || !schemas.IDENTIFIER.test(name) || name in Object.prototype) {
    return { error: 'Use a name starting with a letter or underscore, followed by letters, numbers or underscores.' };
  }
  if (!info.query && name !== info.name) return { error: 'Choose the original variable.' };

  const changes = [];
  let declaration = '', assignment = '';
  let source = info.variables.find(v => v.name === name);
  if (!source) {
    if (store.getNameInfo(name)) return { error: `${name} is already in use here.` };
    const low = from ?? info.min, high = to ?? info.max;
    if (![low, high].every(Number.isFinite) || low === high ||
        info.value < Math.min(low, high) || info.value > Math.max(low, high)) {
      return { error: 'Include the current value in the new range.' };
    }
    const value = low < high ? info.value : low + high - info.value;
    source = { name, value, min: Math.min(low, high), max: Math.max(low, high) };
    declaration = `variable ${name} = ${print(value)} [${print(source.min)}, ${print(source.max)}]\n`;
  } else if (!source.explicit) {
    const line = doc.line(store.getVariableMetadata(name).lineNumber);
    const span = valueSpan(line.text, 'variable');
    if (!span || line.text.slice(span.to).trimStart().startsWith('[')) return invalid;
    const at = line.from + span.to;
    changes.push({ from: at, to: at, insert: ` [${print(source.min)}, ${print(source.max)}]` });
  }
  if (!(source.max > source.min && source.value >= source.min && source.value <= source.max)) {
    return { error: `Check the range of ${name} in the score.` };
  }
  if (info.query && (!info.linked || name !== info.name || from != null || to != null)) {
    const defaults = linkRange(info, source);
    if (from == null && to == null && source.value > source.min && source.value < source.max &&
        (info.value === info.min || info.value === info.max) && name !== info.name) {
      return { error: 'Choose a range to preview how this link will sound.' };
    }
    from ??= defaults.from;
    to ??= defaults.to;
    if (round(from) === round(to) || ![from, to].every(v => Number.isFinite(v) && v >= info.min && v <= info.max)) {
      return { error: `Choose two different values between ${info.min} and ${info.max}.` };
    }
    changes.push(setAttribute(context, info.query, expression(source, from, to)));
  }

  if (number != null) {
    if (!Number.isInteger(number) || number < 0 || number === 64 || number >= 120) {
      return { error: 'Choose a continuous knob or slider.' };
    }
    const existing = mapping(context, number);
    if (!existing) return { error: `Check the CC ${number} lines in the score.` };
    if (existing.name && existing.name !== name && replace !== existing.name) {
      return { error: `CC ${number} already controls ${existing.name}.`, conflict: existing.name };
    }
    if (!existing.header) assignment = `cc ${number}\n  controls ${name}\n`;
    else if (existing.name !== name) {
      const query = writeBackQuery('cc', String(number), 'controls', ['cc']);
      changes.push(setAttribute(context, query, name));
    }
  }
  if (declaration || assignment) {
    const first = [...lines].find(([, n]) => n.kind !== 'variable' && !n.variable);
    const at = first ? doc.line(first[0]).from : doc.length;
    const lead = !first && !doc.toString().endsWith('\n') ? '\n' : '';
    const insert = lead + declaration + assignment + (first ? '\n' : '');
    changes.push({ from: at, to: at, insert });
  }
  return finish(doc, changes, name, number ?? source.number ?? null);
}

export function unlinkControl(doc, target) {
  const context = read(doc);
  const info = describe(context, target);
  if (!info.linked) return { error: info.error ?? 'Choose a linked setting.' };
  const change = setAttribute(context, info.query, info.value);
  return finish(doc, [change], info.name, info.number);
}

export function unmapControl(doc, name, number) {
  const context = read(doc);
  const found = context && Number.isInteger(number) && mapping(context, number);
  if (!found?.header || !found.controls || found.name !== name) {
    return { error: 'Check the controller assignment in the score.' };
  }
  const changes = [found.header, found.controls].map(n => {
    const line = doc.line(n);
    const comment = line.text.indexOf('#');
    const separator = n === found.controls && n < doc.lines && doc.line(n + 1).text === '';
    const to = comment >= 0 ? line.from + comment : Math.min(line.to + (separator ? 2 : 1), doc.length);
    return { from: line.from, to, insert: '' };
  });
  return finish(doc, changes, name);
}
