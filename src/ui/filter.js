/**
 * Panel filter: a field at the top of the instrument panel that narrows
 * the panel to the sections whose name or type matches what's typed, live.
 *
 *   osci         every oscillator
 *   lead         the section named lead
 *   osc lfo      oscillators and lfos (space-separated terms are OR'd)
 *
 * Tab completes the last term (recent filters first, then types, then
 * names); pressing Tab again cycles. With the field empty, focusing it
 * lists recent filters. Enter keeps the filter in the recent list; Escape
 * clears it. Cmd/Ctrl-Shift-F, or / outside the editor, jumps to the field.
 */

const RECENT_KEY = 'clarity.filterRecent';
const RECENT_MAX = 8;

/** Lower-case terms of a query; empty when there is nothing to filter by */
export function filterTerms(query) {
  return String(query || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
}

/** Does a section with this name and type match any of the terms? */
export function sectionMatches(terms, name, type, model) {
  if (!terms.length) return true;
  const hay = [name, type, model].filter(Boolean).map((s) => String(s).toLowerCase());
  return terms.some((t) => hay.some((h) => h.includes(t)));
}

/**
 * Completions for the last term of `query`: recents that extend the whole
 * query, then words (types, then names) that start with the last term.
 */
export function completions(query, { recent = [], types = [], names = [] } = {}) {
  const q = String(query || '');
  const lower = q.toLowerCase();
  const out = [];
  const add = (s) => { if (s && s.toLowerCase() !== lower && !out.includes(s)) out.push(s); };
  for (const r of recent) if (r.toLowerCase().startsWith(lower)) add(r);
  const m = /(\S*)$/.exec(q);
  const last = m[1].toLowerCase();
  const head = q.slice(0, q.length - m[1].length);
  if (last) {
    for (const w of [...types, ...names]) {
      if (w.toLowerCase().startsWith(last)) add(head + w);
    }
  }
  return out;
}

/** Name and type of a panel section, read from its header */
function describe(card) {
  // (a key section is titled "key 1"; its name in the store is key_1)
  const name = card.dataset.sectionName || card.querySelector(':scope > h2 .module-name')?.textContent || '';
  const type = card.dataset.componentType
    || card.querySelector(':scope > h2 .module-kind')?.textContent
    || name.split('_')[0];
  return { name, type, model: card.dataset.voiceModel };
}

const topCards = (container) =>
  [...container.querySelectorAll('.module-card')].filter((c) => !c.parentElement.closest('.module-card'));

/**
 * Show only matching sections. A section shows when it, or a section inside
 * it, matches; inside a section that doesn't match itself, only the
 * matching inner sections show. Returns how many sections matched.
 */
export function applyFilter(container, query) {
  const terms = filterTerms(query);
  let shown = 0;
  for (const card of topCards(container)) {
    const own = sectionMatches(terms, ...Object.values(describe(card)));
    const inner = [...card.querySelectorAll('.module-card')];
    let innerHit = false;
    for (const c of inner) {
      const hit = own || sectionMatches(terms, ...Object.values(describe(c)));
      c.hidden = !hit;
      innerHit ||= hit;
    }
    card.hidden = !(own || innerHit);
    if (!card.hidden) shown++;
  }
  container.classList.toggle('is-filtered', terms.length > 0);
  return shown;
}

/** Types and names of every section in the panel, for completion */
function vocabulary(container) {
  const types = new Set();
  const names = new Set();
  for (const card of container.querySelectorAll('.module-card')) {
    const { name, type, model } = describe(card);
    if (model) types.add(model);
    if (type) types.add(type);
    if (name) names.add(name);
  }
  return { types: [...types].sort(), names: [...names].sort() };
}

function loadRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; }
}

function saveRecent(query) {
  const q = query.trim();
  if (!q) return;
  const list = [q, ...loadRecent().filter((r) => r !== q)].slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private mode */ }
}

/**
 * Wire the filter field.
 * @param {object} opts
 * @param {HTMLElement} opts.root - .panel-filter wrapper holding the input
 * @param {() => HTMLElement} opts.getContainer - the panel container
 * @param {() => void} opts.onChange - re-render the panel (filter on or off)
 */
export function initFilter({ root, getContainer, onChange }) {
  const input = root.querySelector('input');
  const ghost = root.querySelector('.panel-filter-ghost');
  const list = root.querySelector('.panel-filter-list');
  let cycle = null; // { base, options, i } while Tab is cycling
  let active = -1;  // highlighted row in the list

  const query = () => input.value;

  function options() {
    const vocab = vocabulary(getContainer());
    return completions(query(), { recent: loadRecent(), ...vocab });
  }

  function renderGhost() {
    const first = options()[0];
    const q = query();
    ghost.textContent = first && q && first.toLowerCase().startsWith(q.toLowerCase())
      ? q + first.slice(q.length)
      : '';
  }

  function renderList() {
    const q = query();
    const rows = q ? options().slice(0, 6) : loadRecent();
    list.innerHTML = '';
    rows.forEach((text, i) => {
      const li = document.createElement('li');
      li.textContent = text;
      li.className = i === active ? 'is-active' : '';
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        set(text);
        saveRecent(text);
        hideList();
      });
      list.appendChild(li);
    });
    list.hidden = rows.length === 0 || document.activeElement !== input;
  }

  function hideList() { list.hidden = true; active = -1; }

  function set(text) {
    input.value = text;
    update();
  }

  function update() {
    renderGhost();
    renderList();
    onChange();
  }

  input.addEventListener('input', () => { cycle = null; active = -1; update(); });
  // While the field has focus the panel shows every section, so there is
  // something to narrow down (and to complete from)
  input.addEventListener('focus', () => { onChange(); renderGhost(); renderList(); });
  input.addEventListener('blur', () => {
    saveRecent(query());
    hideList();
    ghost.textContent = '';
    if (!filterTerms(query()).length) onChange();
  });

  input.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll('li')];
    if (e.key === 'Tab' && !e.shiftKey) {
      if (!cycle) {
        const opts = options();
        if (!opts.length) return; // nothing to complete: let Tab move on
        cycle = { base: query(), options: opts, i: 0 };
      } else {
        cycle.i = (cycle.i + 1) % cycle.options.length;
      }
      e.preventDefault();
      input.value = cycle.options[cycle.i];
      renderGhost();
      renderList();
      onChange();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!rows.length) return;
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((r, i) => r.classList.toggle('is-active', i === active));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0 && rows[active]) set(rows[active].textContent);
      saveRecent(query());
      cycle = null;
      hideList();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (query()) set('');
      else input.blur();
      cycle = null;
    }
  });

  // Jump to the field: Cmd/Ctrl-Shift-F anywhere, / outside text fields
  window.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
    if ((e.key === 'f' || e.key === 'F') && e.shiftKey && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      input.focus();
      input.select();
    } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      input.focus();
      input.select();
    }
  });

  return {
    get query() { return input.value; },
    /** Filtering, or about to: the field has focus or holds a query */
    get active() { return document.activeElement === input || filterTerms(input.value).length > 0; },
  };
}
