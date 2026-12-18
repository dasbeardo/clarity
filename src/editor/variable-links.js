/**
 * Variable links: wherever a variable is used, its name is a link to the
 * line that defines it. Cmd/Ctrl-click a use (or put the cursor on one and
 * press F12) to scroll there; the definition line flashes.
 *
 * Definitions and uses are read from the text itself (`variable name = ...`
 * lines, then the same names later in value positions), so links work even
 * while the document has errors elsewhere.
 */
import { StateEffect, StateField, RangeSetBuilder } from '@codemirror/state';
import { ViewPlugin, Decoration, EditorView } from '@codemirror/view';

const DEF_RE = /^\s*variable\s+([A-Za-z_]\w*)/;
const WORD_RE = /[A-Za-z_]\w*/g;

/** Map of variable name -> { line, from, to } for its first definition */
export function findDefinitions(doc) {
  const defs = new Map();
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const m = DEF_RE.exec(line.text);
    if (m && !defs.has(m[1])) {
      const from = line.from + m[0].length - m[1].length;
      defs.set(m[1], { line: n, from, to: from + m[1].length });
    }
  }
  return defs;
}

/** Uses of defined variables: [{ name, from, to }], in document order */
export function findUses(doc, defs = findDefinitions(doc)) {
  const uses = [];
  if (!defs.size) return uses;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text.replace(/#.*/, '');
    // Instrument names and voice models are literals even if a variable
    // has the same name.
    if (/^\s*(instrument|voice)\s/.test(text)) continue;
    const def = DEF_RE.exec(text);
    // Skip the first word of a line (a section, attribute or `variable`),
    // and a definition's own name; everything after is a value
    const lead = /^\s*[A-Za-z_]\w*/.exec(text);
    let start = def ? def[0].length : lead ? lead[0].length : 0;
    WORD_RE.lastIndex = start;
    for (let m; (m = WORD_RE.exec(text)); ) {
      if (defs.has(m[0])) uses.push({ name: m[0], from: line.from + m.index, to: line.from + m.index + m[0].length });
    }
  }
  return uses;
}

// --- Flash -----------------------------------------------------------------

const flashEffect = StateEffect.define();
const flashMark = Decoration.line({ class: 'cm-flash-line' });

const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashEffect)) {
        value = e.value === null
          ? Decoration.none
          : Decoration.set([flashMark.range(tr.state.doc.line(e.value).from)]);
      }
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

let flashTimer = null;

/** Move to the definition of `name`, centre it and flash its line. */
export function goToVariable(view, name) {
  const def = findDefinitions(view.state.doc).get(name);
  if (!def) return false;
  return goToText(view, def);
}

// A panel destination points to the line that consumes the variable.
// Keep the mobile keyboard closed until the player taps into the text.
export function goToText(view, def) {
  view.dispatch({
    selection: { anchor: def.from, head: def.to },
    effects: [
      EditorView.scrollIntoView(def.from, { y: 'center' }),
      flashEffect.of(null),
    ],
  });
  // Re-add on the next frame so the animation restarts on repeat jumps
  requestAnimationFrame(() => {
    if (def.line <= view.state.doc.lines) view.dispatch({ effects: flashEffect.of(def.line) });
  });
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => view.dispatch({ effects: flashEffect.of(null) }), 1600);
  if (!matchMedia('(pointer: coarse)').matches) view.focus();
  return true;
}

/** F12: go to the definition of the variable under the cursor */
export function goToDefinitionCommand(view) {
  const pos = view.state.selection.main.head;
  const use = findUses(view.state.doc).find((u) => pos >= u.from && pos <= u.to);
  return use ? goToVariable(view, use.name) : false;
}

// --- Links -----------------------------------------------------------------

const linkMark = Decoration.mark({
  class: 'cm-var-link',
  attributes: { title: 'Cmd/Ctrl-click to go to the definition' },
});

function buildLinks(view) {
  const builder = new RangeSetBuilder();
  for (const u of findUses(view.state.doc)) builder.add(u.from, u.to, linkMark);
  return builder.finish();
}

const linkPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = buildLinks(view); }
  update(update) {
    if (update.docChanged) this.decorations = buildLinks(update.view);
  }
}, {
  decorations: (p) => p.decorations,
  eventHandlers: {
    mousedown(event, view) {
      if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false;
      const link = event.target.closest?.('.cm-var-link');
      if (!link) return false;
      event.preventDefault();
      return goToVariable(view, link.textContent);
    },
  },
});

// Holding Cmd/Ctrl shows links as clickable
const modifierClass = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.onKey = (e) => view.dom.classList.toggle('cm-links-armed', e.metaKey || e.ctrlKey);
    this.onBlur = () => view.dom.classList.remove('cm-links-armed');
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
  }
  destroy() {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
  }
});

export const variableLinks = [linkPlugin, flashField, modifierClass];
