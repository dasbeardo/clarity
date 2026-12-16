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
import { instanceStore } from '../dsl/instance-store.js';
import { variable_names } from '../dsl/name-pool.js';
import { newInstrument } from '../track-instruments.js';
import wordmark from '../ui/wordmark.svg?raw';

const TRIGGER_DEFAULT_NAMES = { note: 'c4', key: 'f', pad: '1', cc: '74' };

function pickUnusedName() {
  const used = new Set(Object.keys(instanceStore.nameRegistry || {}));
  const available = variable_names.filter(n => !used.has(n));
  if (available.length === 0) {
    let i = 1;
    while (used.has(`voice_${i}`)) i++;
    return `voice_${i}`;
  }
  return available[Math.floor(Math.random() * available.length)];
}

function templateLines(header, attributes) {
  const lines = [header];
  for (const [attrName, schema] of Object.entries(attributes || {})) {
    if (schema.default !== undefined && schema.default !== null) {
      lines.push(`  ${attrName} ${schema.default}`);
    }
  }
  return lines;
}

function insertLines(view, lines) {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  // Insert below the current line, separated by a blank line unless the
  // current line is already empty
  const insert = (line.text.trim() === '' ? '\n' : '\n\n') + lines.join('\n');
  const from = line.to;
  view.dispatch({
    changes: { from, insert },
    selection: { anchor: from + insert.indexOf(lines[0]) + lines[0].length },
    userEvent: 'input.complete',
  });
  view.focus();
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

  for (const [type, schema] of Object.entries(COMPONENT_SCHEMAS)) {
    commands.push({
      name: `New ${titleCase(type)}`,
      description: schema.description || `Create a new ${type}`,
      run: (view) => insertLines(view, templateLines(`${type} ${pickUnusedName()}`, schema.attributes)),
    });
  }

  for (const [type, schema] of Object.entries(TRIGGER_SCHEMAS)) {
    if (type === 'instrument') {
      commands.push({
        name: 'New Instrument',
        description: 'Add an editable felt sound to this score',
        run(view) {
          // Keep the enclosing track intact, even when invoked mid-phrase.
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
      run: (view) => insertLines(view, templateLines(header, schema.attributes)),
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

export function setupPalette(getView, commands) {
  const modal = document.getElementById('command-modal');
  const search = document.getElementById('command-search');
  const list = document.getElementById('command-list');
  if (!modal || !search || !list) {
    console.error('Command modal elements not found');
    return [];
  }

  let open = false;
  let filtered = commands;
  let selectedIndex = 0;

  function render() {
    list.innerHTML = '';
    if (filtered.length === 0) {
      list.innerHTML = '<div class="command-item no-results">No commands found</div>';
      return;
    }
    filtered.forEach((command, index) => {
      const item = document.createElement('div');
      item.className = `command-item ${index === selectedIndex ? 'selected' : ''}`;

      const name = document.createElement('div');
      name.className = 'command-name';
      name.appendChild(document.createTextNode(command.name));

      const desc = document.createElement('div');
      desc.className = 'command-description';
      desc.textContent = command.description;

      if (command.preview) {
        // Theme entries: the wordmark printed in that theme's inks
        const { paper, ink, spot, blend, riso, spray } = command.preview;
        const tile = document.createElement('div');
        tile.className = `theme-tile${riso ? ' riso' : ''}`;
        tile.setAttribute('aria-hidden', 'true');
        tile.style.setProperty('--tile-paper', paper);
        tile.style.setProperty('--tile-ink', ink);
        if (spray) {
          tile.innerHTML = wordmark;
        } else {
          tile.style.setProperty('--tile-spot', spot);
          tile.style.setProperty('--tile-blend', blend);
          const mark = document.createElement('span');
          mark.className = 'theme-tile-mark';
          mark.dataset.t = 'clarity';
          mark.textContent = 'clarity';
          tile.appendChild(mark);
        }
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
  }

  function filter(term) {
    const t = term.toLowerCase();
    filtered = commands.filter(c =>
      c.name.toLowerCase().includes(t) || c.description.toLowerCase().includes(t)
    );
    selectedIndex = 0;
    render();
  }

  function show(view, { term = '', anchor = null } = {}) {
    open = true;
    modal.classList.remove('hidden');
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
    modal.classList.add('hidden');
    const view = getView();
    if (refocus && view) view.focus();
  }

  function execute(command) {
    hide();
    const view = getView();
    if (view) command.run(view);
  }

  search.addEventListener('input', () => filter(search.value));

  openFromOutside = (term) => {
    const view = getView();
    if (!view) return;
    // Below the top bar, right-aligned under the links
    const bar = document.querySelector('.topbar');
    const r = bar?.getBoundingClientRect();
    const anchor = r && r.height ? { left: window.innerWidth - 370, bottom: r.bottom, top: r.bottom } : null;
    show(view, { term, anchor });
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
      if (filtered[selectedIndex]) execute(filtered[selectedIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    } else if (event.key === 'Backspace' && search.value === '') {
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
