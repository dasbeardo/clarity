/**
 * Slash command palette.
 *
 * "New <component>" / "New <trigger>" insert-commands are generated from
 * the schemas (header + one line per attribute with a default), so a new
 * schema entry gets a palette command for free. Editor commands (text
 * size, reset, ...) are passed in by the app.
 *
 * The modal reuses the #command-modal DOM and styles from the block-editor
 * era; positioning is via view.coordsAtPos.
 */
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS } from '../dsl/schemas.js';
import { nextColor } from '../ui/section-colors.js';
import { instanceStore } from '../dsl/instance-store.js';
import { variable_names } from '../dsl/name-pool.js';
import { newInstrument } from '../track-instruments.js';

const TRIGGER_DEFAULT_NAMES = { note: 'c4', key: 'f', pad: '1', cc: '74' };

function pickUnusedName() {
  const used = new Set(instanceStore.nameRegistry ? instanceStore.nameRegistry.keys() : []);
  const available = variable_names.filter(n => !used.has(n));
  if (available.length === 0) {
    let i = 1;
    while (used.has(`voice_${i}`)) i++;
    return `voice_${i}`;
  }
  return available[Math.floor(Math.random() * available.length)];
}

// The document's current section colours (set by the app), so a new
// section is written with the next free colour already pinned
let getSectionColors = () => new Map();
export function setSectionColorSource(fn) { getSectionColors = fn; }

function templateLines(header, attributes) {
  const lines = [header, `  color ${nextColor(getSectionColors())}`];
  for (const [attrName, schema] of Object.entries(attributes || {})) {
    if (schema.default !== undefined && schema.default !== null) {
      lines.push(`  ${attrName} ${schema.default}`);
    }
  }
  return lines;
}

function indentOf(text) {
  const m = text.match(/^[ \t]*/)[0];
  return m.replace(/\t/g, '  ').length;
}

/**
 * Where a new section goes: the 0-based index of the line to insert after
 so it never lands inside a block. On a
 * blank line between sections it goes right there; anywhere in a block
 * (header, attribute, a comment above it) it goes after the block's last
 * line. `blank` says the target line is itself empty.
 */
export function insertionLine(docLines, cursor) {
  const isBlank = (i) => docLines[i].trim() === '';
  const isTopComment = (i) => indentOf(docLines[i]) === 0 && docLines[i].trim().startsWith('#');
  let i = Math.max(0, Math.min(cursor, docLines.length - 1));

  if (isBlank(i)) {
    // Between sections (the next text is at the left margin, or nothing
    // follows) the blank line itself is the spot
    let j = i + 1;
    while (j < docLines.length && isBlank(j)) j++;
    if (j >= docLines.length || indentOf(docLines[j]) === 0) return { after: i, blank: true };
    // Inside a block: finish that block
    i = j;
  }

  // A comment at the margin belongs to the section below it
  while (i < docLines.length - 1 && isTopComment(i)) i++;

  // The block's last non-blank line before the next left-margin line
  let last = i;
  for (let k = i + 1; k < docLines.length; k++) {
    if (isBlank(k)) continue;
    if (indentOf(docLines[k]) === 0) break;
    last = k;
  }
  return { after: last, blank: false };
}

/** 0-based index of a left-margin line reading exactly `header`, or -1 */
export function findSection(docLines, header) {
  const want = header.trim().replace(/\s+/g, ' ');
  return docLines.findIndex(l => indentOf(l) === 0 && l.trim().replace(/\s+/g, ' ') === want);
}

/**
 * The change that inserts `lines` as a new section, given the document
 * text and the caret position. Pure, for tests.
 */
export function sectionInsertion(docText, head, lines) {
  const docLines = docText.split('\n');
  // caret line (0-based)
  const cursor = docText.slice(0, head).split('\n').length - 1;
  const { after, blank } = insertionLine(docLines, cursor);
  const block = lines.join('\n');
  // Insert at the end of line `after`; what follows starts with its newline
  const from = docLines.slice(0, after + 1).join('\n').length;
  const nextText = docLines[after + 1];
  const followed = nextText !== undefined && nextText.trim() !== '';
  const lead = blank
    ? (after > 0 && docLines[after - 1].trim() !== '' ? '\n' : '')
    : '\n\n';
  const insert = lead + block + (followed ? '\n' : '');
  const caret = from + insert.indexOf(lines[0]) + lines[0].length;
  return { from, insert, caret };
}

function insertLines(view, lines, { single = false } = {}) {
  const { state } = view;
  const text = state.doc.toString();
  if (single) {
    // A section there can only be one of: go to it rather than add a copy
    const at = findSection(text.split('\n'), lines[0]);
    if (at >= 0) {
      const line = state.doc.line(at + 1);
      view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true });
      view.focus();
      return;
    }
  }
  const { from, insert, caret } = sectionInsertion(text, state.selection.main.head, lines);
  view.dispatch({
    changes: { from, insert },
    selection: { anchor: caret },
    scrollIntoView: true,
    userEvent: 'input.complete',
  });
  view.focus();
}

/**
 * The kinds of component that can be added, in schema order: the palette's
 * "New ..." entries and the panel's tray (src/ui/tray.js) both read this,
 * so a new kind of component appears in both.
 */
export function componentKinds() {
  return Object.keys(COMPONENT_SCHEMAS);
}

/** A new component's lines: header with a fresh name, colour, defaults */
export function componentLines(type) {
  return templateLines(`${type} ${pickUnusedName()}`, COMPONENT_SCHEMAS[type].attributes);
}

/**
 * What starts a new block of any kind the tray offers (src/ui/tray.js):
 * a component, a section, or a variable. { lines, single }: a single
 * section (master, play, a default-named key) is one per document, so
 * adding it again goes to the one there.
 */
export function blockFor(kind, docText = '') {
  if (COMPONENT_SCHEMAS[kind]) return { lines: componentLines(kind), single: false };
  if (kind === 'loop') {
    // A track playing the document's first instrument, if it has one
    const instrument = /^instrument\s+([A-Za-z_][\w-]*)/m.exec(docText)?.[1];
    return { lines: [`loop ${pickUnusedName()}`, `  track ${pickUnusedName()}`, ...(instrument ? [`    instrument ${instrument}`] : []), '    note c4', '    note e4', '    note g4', '    rest'], single: false };
  }
  if (kind === 'song') {
    // A song's rows name the loop's tracks
    const tracks = [...docText.matchAll(/^[ \t]+track\s+([A-Za-z_][\w-]*)/gm)].map(m => m[1]);
    return { lines: ['song', `  2 bars ${tracks.join(' ') || 'keys'}`], single: true };
  }
  if (kind === 'variable') return { lines: [`variable ${pickUnusedName()} = 50`], single: false };
  if (kind === 'instrument') return { lines: newInstrument('felt', instanceStore).definition.split('\n'), single: false };
  const schema = TRIGGER_SCHEMAS[kind];
  if (!schema) return null;
  const name = TRIGGER_DEFAULT_NAMES[kind];
  return { lines: templateLines(name ? `${kind} ${name}` : kind, schema.attributes), single: true };
}

function titleCase(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Build the full command list: schema-generated inserts + app commands.
 * Command shape: { name, description, run(view) }
 */
export function buildCommands(appCommands = []) {
  const commands = [];

  for (const type of componentKinds()) {
    const schema = COMPONENT_SCHEMAS[type];
    commands.push({
      name: `New ${titleCase(type)}`,
      description: schema.description || `Create a new ${type}`,
      run: (view) => insertLines(view, componentLines(type)),
    });
  }

  for (const [type, schema] of Object.entries(TRIGGER_SCHEMAS)) {
    if (type === 'instrument') {
      commands.push({
        name: 'New Instrument',
        description: 'Add an editable felt sound for a track',
        run(view) {
          // At the end of the document, so a track being written stays whole
          const { definition } = newInstrument('felt', instanceStore);
          const doc = view.state.doc;
          const gap = doc.length ? (doc.line(doc.lines).length ? '\n\n' : '\n') : '';
          view.dispatch({
            changes: { from: doc.length, insert: gap + definition },
            selection: { anchor: doc.length + gap.length + definition.indexOf('\n') },
            scrollIntoView: true, userEvent: 'input.complete',
          });
          view.focus();
        },
      });
      continue;
    }
    const name = TRIGGER_DEFAULT_NAMES[type];
    const header = name ? `${type} ${name}` : type;
    commands.push({
      name: `New ${titleCase(type)}`,
      description: schema.description || `Create a ${type} section`,
      // Unnamed sections (master, play, bass) are one per document, and a
      // named one with this default name already there would be a copy
      run: (view) => insertLines(view, templateLines(header, schema.attributes), { single: true }),
    });
  }

  commands.push({
    name: 'New Variable',
    description: 'Create a reusable variable',
    run: (view) => insertLines(view, [`variable ${pickUnusedName()} = 50`]),
  });

  return [...commands, ...appCommands];
}

/**
 * Wire the palette to a view. Returns the keymap entries to install.
 */
// Set by setupPalette: open the palette from outside the editor (the top
// bar's links), optionally pre-filtered, e.g. openPalette('Theme:')
let openFromOutside = null;
export function openPalette(term = '') {
  openFromOutside?.(term);
}

// Set by setupPalette: the palette asks for a line of text (a name, a
// link to copy) or offers a few choices (delete / keep), in the page
// instead of the browser's prompt and confirm boxes
let askFromOutside = null;
let chooseFromOutside = null;

/**
 * Ask for a line of text in the palette. `prompt` names what's asked
 * ("Save instrument as"), `value` fills the field (selected), `hint` is
 * the line under it. `onSubmit(text)` runs on Enter: return a string to
 * stay open with that string as the hint (a problem, or "Enter again to
 * replace it"), or nothing to close.
 */
export function askInPalette(opts) {
  askFromOutside?.(opts);
}

/** Offer a few choices in the palette: `title` in the field, `choices` as { name, description, run } */
export function chooseInPalette(title, choices) {
  chooseFromOutside?.(title, choices);
}

export function setupPalette(getView, commands) {
  const modal = document.getElementById('command-modal');
  const search = document.getElementById('command-search');
  const list = document.getElementById('command-list');
  if (!modal || !search || !list) {
    console.error('Command modal elements not found');
    return [];
  }

  let open = false;
  let source = commands; // the commands, or a few choices (chooseInPalette)
  let filtered = commands;
  let selectedIndex = 0;
  let asking = null; // { prompt, hint, onSubmit } while the palette asks for text
  const searchPlaceholder = search.placeholder;
  const searchLabel = search.getAttribute('aria-label');

  function renderAsk() {
    list.innerHTML = '';
    const item = document.createElement('div');
    item.className = 'command-item selected command-ask';
    item.id = 'command-option-0';
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'true');
    const name = document.createElement('div');
    name.className = 'command-name';
    name.textContent = asking.prompt;
    const desc = document.createElement('div');
    desc.className = 'command-description';
    desc.textContent = asking.hint;
    item.append(name, desc);
    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      submitAsk();
    });
    list.appendChild(item);
    search.setAttribute('aria-activedescendant', 'command-option-0');
  }

  function submitAsk() {
    const result = asking.onSubmit(search.value);
    if (typeof result === 'string') {
      asking.hint = result;
      renderAsk();
      search.focus();
    } else {
      hide();
    }
  }

  function render() {
    if (asking) { renderAsk(); return; }
    list.innerHTML = '';
    if (filtered.length === 0) {
      list.innerHTML = '<div class="command-item no-results" role="option" aria-disabled="true">No commands found</div>';
      search.removeAttribute('aria-activedescendant');
      return;
    }
    filtered.forEach((command, index) => {
      const item = document.createElement('div');
      item.className = `command-item ${index === selectedIndex ? 'selected' : ''}`;
      item.id = `command-option-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(index === selectedIndex));

      const name = document.createElement('div');
      name.className = 'command-name';
      name.appendChild(document.createTextNode(command.name));

      const desc = document.createElement('div');
      desc.className = 'command-description';
      desc.textContent = command.description;

      if (command.preview) {
        // Theme entries: the wordmark printed in that theme's inks
        const { paper, ink, spot, blend, riso } = command.preview;
        const tile = document.createElement('div');
        tile.className = `theme-tile${riso ? ' riso' : ''}`;
        tile.setAttribute('aria-hidden', 'true');
        tile.style.setProperty('--tile-paper', paper);
        tile.style.setProperty('--tile-ink', ink);
        tile.style.setProperty('--tile-spot', spot);
        tile.style.setProperty('--tile-blend', blend);
        const mark = document.createElement('span');
        mark.className = 'theme-tile-mark';
        mark.dataset.t = 'clarity';
        mark.textContent = 'clarity';
        tile.appendChild(mark);
        const text = document.createElement('div');
        text.className = 'command-text';
        text.append(name, desc);
        item.classList.add('has-preview');
        item.append(tile, text);
      } else {
        item.appendChild(name);
        item.appendChild(desc);
      }
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        execute(command);
      });
      list.appendChild(item);
    });
    // Arrowing past the visible rows keeps the selected one in sight
    list.children[selectedIndex]?.scrollIntoView?.({ block: 'nearest' });
    search.setAttribute('aria-activedescendant', `command-option-${selectedIndex}`);
  }

  function filter(term) {
    const t = term.toLowerCase();
    filtered = source.filter(c =>
      c.name.toLowerCase().includes(t) || c.description.toLowerCase().includes(t)
    );
    // A command named by what was typed comes before one that only mentions it
    if (t) filtered.sort((a, b) => Number(!a.name.toLowerCase().startsWith(t)) - Number(!b.name.toLowerCase().startsWith(t)));
    selectedIndex = 0;
    render();
  }

  function show(view, { term = '', anchor = null } = {}) {
    open = true;
    modal.classList.remove('hidden');
    search.setAttribute('aria-expanded', 'true');
    search.value = term;
    filter(term);

    const coords = anchor || view.coordsAtPos(view.state.selection.main.head);
    if (coords) {
      const modalWidth = 350;
      const modalHeight = modal.offsetHeight || 200;
      let left = coords.left;
      let top = coords.bottom + 5;
      if (left + modalWidth > window.innerWidth) left = window.innerWidth - modalWidth - 10;
      if (top + modalHeight > window.innerHeight) top = coords.top - modalHeight - 5;
      modal.style.left = `${Math.max(10, left)}px`;
      modal.style.top = `${Math.max(10, top)}px`;
    }
    search.focus();
  }

  function hide({ refocus = true } = {}) {
    if (!open) return;
    open = false;
    asking = null;
    source = commands;
    modal.classList.remove('asking');
    search.placeholder = searchPlaceholder;
    search.setAttribute('aria-label', searchLabel);
    modal.classList.add('hidden');
    search.setAttribute('aria-expanded', 'false');
    const view = getView();
    if (refocus && view) view.focus();
  }

  function execute(command) {
    if (command.preview) {
      // Theme rows: apply and stay open, so themes can be compared in turn
      const index = filtered.indexOf(command);
      if (index >= 0) selectedIndex = index;
      command.run(getView());
      render();
      search.focus();
      return;
    }
    hide();
    const view = getView();
    if (view) command.run(view);
  }

  search.addEventListener('input', () => {
    if (asking) {
      // Typing again clears a problem or a "press Enter again" warning
      if (asking.hint !== asking.baseHint) {
        asking.hint = asking.baseHint;
        renderAsk();
      }
      return;
    }
    filter(search.value);
  });

  openFromOutside = (term) => {
    const view = getView();
    if (!view) return;
    // Below the top bar, right-aligned under the links
    const bar = document.querySelector('.topbar');
    const r = bar?.getBoundingClientRect();
    const anchor = r && r.height ? { left: window.innerWidth - 370, bottom: r.bottom, top: r.bottom } : null;
    show(view, { term, anchor });
  };

  function topAnchor() {
    const bar = document.querySelector('.topbar');
    const r = bar?.getBoundingClientRect();
    return r && r.height ? { left: window.innerWidth - 370, bottom: r.bottom, top: r.bottom } : null;
  }

  askFromOutside = ({ prompt, value = '', placeholder = '', hint = 'Enter to confirm · Esc to cancel', onSubmit }) => {
    const view = getView();
    if (!view) return;
    if (open) hide({ refocus: false });
    show(view, { anchor: topAnchor() });
    asking = { prompt, hint, baseHint: hint, onSubmit };
    modal.classList.add('asking');
    search.placeholder = placeholder || prompt;
    search.setAttribute('aria-label', prompt);
    search.value = value;
    search.select();
    renderAsk();
  };

  chooseFromOutside = (title, choices) => {
    const view = getView();
    if (!view) return;
    if (open) hide({ refocus: false });
    source = choices;
    show(view, { anchor: topAnchor() });
    search.placeholder = title;
    search.setAttribute('aria-label', title);
  };

  search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, filtered.length - 1);
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, 0);
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (asking) submitAsk();
      else if (filtered[selectedIndex]) execute(filtered[selectedIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    } else if (event.key === 'Backspace' && search.value === '' && !asking) {
      event.preventDefault();
      hide();
    }
  });

  document.addEventListener('click', (event) => {
    if (event.target.closest?.('.topbar')) return; // a top-bar link just opened it
    if (open && !modal.contains(event.target)) hide({ refocus: false });
  });

  // Keymap: '/' opens the palette only at the start of a(n empty) line, so
  // expressions like `depth d / 2` still type a literal slash.
  // Mod-P always opens it.
  return [
    {
      key: '/',
      run: (view) => {
        const { state } = view;
        const head = state.selection.main.head;
        const line = state.doc.lineAt(head);
        const before = line.text.slice(0, head - line.from);
        if (before.trim() !== '') return false; // literal slash
        show(view);
        return true;
      },
    },
    {
      key: 'Mod-p',
      run: (view) => {
        show(view);
        return true;
      },
    },
  ];
}
