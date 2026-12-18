import { controlInfo, linkRange, mapControl, rangeLink, unlinkControl, unmapControl } from '../editor/control-edits.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
import { createMidiLearn } from './midi-learn.js';
import { ccStep, wireScale } from './cc-scale.js';
import './control-links.css';

// The setting can change from a slider to a link when the panel redraws.
const controlId = ({ type, name, attribute }) => `edit-${type}-${name ?? ''}-${attribute ?? ''}`;

function button(text, action) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.addEventListener('click', action);
  return el;
}

// The score owns the mapping. Only a pending gesture and the last chosen
// variable live here. Re-open from the current text, including handwritten CCs.
export function createControlLinks({ getDoc, apply, midi, connected, metadata }) {
  let current, lastName, waiting;
  function close(restore = false) {
    if (!current) return;
    const { sheet, row, origin, events } = current;
    current = null;
    events.abort();
    row.classList.remove('editing-control', 'listening');
    row.removeAttribute('data-incoming');
    row.style.removeProperty('--incoming');
    row.removeAttribute('data-travel');
    row.style.removeProperty('--low');
    row.style.removeProperty('--high');
    for (const el of row.querySelectorAll('[aria-controls="control-edit"]')) {
      el.setAttribute('aria-expanded', 'false');
      el.removeAttribute('aria-controls');
    }
    sheet.remove();
    const learn = row.querySelector('.learn-cc');
    if (learn) learn.textContent = row.dataset.caption;
    if (restore === true && origin?.isConnected) origin.focus({ preventScroll: true });
    if (waiting) showPickup(waiting);
  }

  function showPickup(hint) {
    waiting = hint;
    document.querySelectorAll('[data-pickup]').forEach(el => {
      el.removeAttribute('data-pickup');
      el.style.removeProperty('--physical');
      el.querySelector('.learn-cc').textContent = el.dataset.caption;
    });
    if (!hint) return;
    for (const row of document.querySelectorAll('[data-variable]')) {
      if (row.dataset.variable !== hint.name || row === current?.row) continue;
      row.dataset.pickup = hint.direction;
      row.style.setProperty('--physical', `${100 * hint.raw / 127}%`);
      row.querySelector('.learn-cc').textContent = `turn ${hint.direction} to ${hint.value}`;
    }
  }

  function attach(row, label, slider, target, numbers) {
    const variable = target.type === 'variable';
    const title = variable ? `Learn MIDI for ${target.name}` : `Link ${label.textContent} or learn MIDI`;
    const open = event => {
      if (current?.row === row) return close(true);
      const bounds = slider && { min: +slider.min, max: +slider.max, step: +slider.step, value: +slider.value };
      edit(row, { ...target, ...bounds }, label.textContent, event.currentTarget);
    };
    const trigger = button(label.textContent, open);
    trigger.className = 'control-name';
    trigger.id = controlId(target);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = title;
    trigger.setAttribute('aria-label', title);
    trigger.addEventListener('dblclick', event => event.stopPropagation());
    if (slider && !slider.hasAttribute('aria-label')) slider.setAttribute('aria-label', label.textContent);
    label.replaceWith(trigger);
    if (!variable) return;

    row.dataset.variable = target.name;
    row.dataset.caption = numbers.length ? `cc ${numbers.join(' · ')}` : 'learn';
    let list = row.querySelector('.voice-destinations');
    if (!list) {
      list = document.createElement('div');
      list.className = 'voice-destinations';
      row.append(list);
    }
    const learn = button(row.dataset.caption, open);
    learn.className = 'learn-cc';
    learn.title = title;
    learn.setAttribute('aria-expanded', 'false');
    list.append(learn);
  }

  function linkedSource(el, raw, target) {
    const variable = el.querySelector('.var-link');
    if (!variable) return;
    const name = variable.textContent;
    if (raw.type === 'expression') {
      if (ExpressionEvaluator.check(raw.value).variables.length !== 1) return;
      const range = rangeLink(raw.value, { ...metadata(name), name });
      if (!range) return;
      el.replaceChildren(variable, ` · ${range.from} → ${range.to}`);
    }
    const unlink = button('unlink', () => {
      const result = unlinkControl(getDoc(), target);
      if (!result.error) apply(result.changes, `Unlinked ${target.attribute}.`, controlId(target));
      else edit(el.parentElement, target, target.attribute);
    });
    unlink.setAttribute('aria-label', `Unlink ${target.attribute} from ${name}`);
    el.append(unlink);
  }

  function edit(row, target, label, origin) {
    close();
    const doc = getDoc();
    midi.clear();
    const info = controlInfo(doc, target);
    const variable = target.type === 'variable';
    const sheet = document.createElement('form');
    sheet.noValidate = true;
    sheet.id = 'control-edit';
    sheet.className = 'control-sheet';
    sheet.setAttribute('aria-label', variable ? `MIDI for ${label}` : `Link ${label}`);
    sheet.classList.toggle('midi-strip', variable);
    // The instrument stays in view. The existing label opens and closes
    // its own editor, so the control needs no second title or window.
    sheet.innerHTML = `
        <div data-range>
          <label>follows<select aria-label="Follows"></select></label>
          <label data-new>name<input name="control" autocapitalize="none" autocomplete="off" spellcheck="false"></label>
          <div class="link-travel">
            <label>from<input type="number" name="from" step="any"></label>
            <button type="button" data-reverse aria-label="Swap ends" title="Swap ends">
              <svg viewBox="0 0 100 32" aria-hidden="true">
                <path d="M6 2V30 M50 2V30 M94 2V30"/>
                <line x1="6" x2="94"/><circle r="4"/>
              </svg>
              swap
            </button>
            <label>to<input type="number" name="to" step="any"></label>
          </div>
          <div class="link-sound"><span data-readout></span><button type="button" data-unlink>unlink</button></div>
        </div>
        <div data-midi>
          <div class="cc-field">
            <label for="cc-number">cc</label>
            <input name="cc" id="cc-number" aria-label="CC number" type="number" min="0" max="119" inputmode="numeric" placeholder="–">
          </div>
          <div class="cc-scale">
            <div class="cc-marks" aria-hidden="true"></div>
            <input type="range" aria-label="Choose CC number" min="0" max="118" step="1" value="0">
          </div>
          <div class="cc-footer">
            <span data-hint role="status"></span>
            <button type="button" data-learn>learn</button>
          </div>
          <div data-bindings></div>
        </div>
        <p data-error role="alert"></p>
        <div class="control-actions">
          <button type="button" data-close>cancel</button>
          <button type="submit">link</button>
        </div>`;
    const find = sel => sheet.querySelector(sel);
    const { control, from, to, cc } = sheet.elements;
    const scale = find('.cc-scale input');
    const marks = find('.cc-marks');
    for (const input of [from, to, cc, control]) {
      input.addEventListener('focus', () => input.select());
    }
    const select = find('select');
    const learn = find('[data-learn]');
    const hint = find('[data-hint]');
    const error = find('[data-error]');
    const save = find('[type=submit]');
    const unlink = find('[data-unlink]');
    const keyboard = origin?.matches(':focus-visible');
    const events = new AbortController();
    const { signal } = events;
    const actions = find('.control-actions');
    for (const el of row.querySelectorAll('.control-name, .learn-cc')) {
      el.setAttribute('aria-controls', sheet.id);
      el.setAttribute('aria-expanded', 'true');
    }
    if (variable) actions.prepend(find('.cc-footer'));
    find('[data-close]').onclick = () => close(true);
    current = { sheet, row, origin, events };
    row.classList.add('editing-control');
    row.removeAttribute('data-pickup');
    row.style.removeProperty('--physical');
    if (variable) row.append(sheet);
    else row.after(sheet);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }, { capture: true, signal });
    document.addEventListener('click', event => {
      if (!row.contains(event.target) && !sheet.contains(event.target)) close();
    }, { capture: true, signal });
    const viewport = window.visualViewport;
    const reveal = () => {
      if (!sheet.isConnected) return;
      const scroller = sheet.closest('.container');
      if (!scroller || !viewport || !matchMedia('(max-width: 760px)').matches) {
        sheet.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return;
      }
      // Safari's keyboard floats over the layout viewport. Scroll only
      // the instrument pane and leave room above the browser controls.
      const frame = scroller.getBoundingClientRect();
      const bottom = Math.min(frame.bottom - 8, viewport.offsetTop + viewport.height - 24);
      const top = Math.max(frame.top, viewport.offsetTop) + 8;
      let bounds = sheet.getBoundingClientRect();
      if (bounds.height > bottom - top && sheet.contains(document.activeElement)) {
        bounds = document.activeElement.getBoundingClientRect();
      }
      if (bounds.bottom > bottom) scroller.scrollTop += bounds.bottom - bottom;
      else if (bounds.top < top) scroller.scrollTop -= top - bounds.top;
    };
    requestAnimationFrame(reveal);
    viewport?.addEventListener('resize', reveal, { signal });
    sheet.addEventListener('focusin', () => requestAnimationFrame(reveal));
    // Leave the phone keyboard down until the player requests it.
    if (keyboard) {
      sheet.tabIndex = -1;
      sheet.focus({ preventScroll: true });
    }
    find('[data-range]').hidden = variable || !!info.error;
    if (info.error) {
      error.textContent = info.error;
      find('[data-midi]').hidden = save.hidden = true;
      find('.cc-footer').hidden = true;
      return;
    }

    const proposal = createMidiLearn();
    // The ruler selects a CC. The hollow mark on the instrument's
    // own slider shows the position of the physical knob.
    wireScale(scale, marks, number => {
      if (cc.valueAsNumber === number && !proposal.gesture) return;
      cc.value = number;
      cc.oninput();
    });
    let source, replace;
    function commit(result, message) {
      if (result.error) {
        error.textContent = result.error;
        replace = result.conflict;
        if (replace) {
          save.textContent = 'move';
          save.setAttribute('aria-label', `Move CC ${cc.value}`);
        }
        reveal();
        return;
      }
      close();
      lastName = result.name;
      if (result.changes.length) apply(result.changes, message, controlId(target));
      const { gesture } = proposal;
      if (gesture) midi.prime(gesture.number, gesture.raw, gesture.port, gesture.channel);
    }

    function preview() {
      replace = undefined;
      error.textContent = '';
      save.disabled = variable && !cc.value;
      save.textContent = info.linked ? 'apply' : 'link';
      save.setAttribute('aria-label', cc.value ? `Link CC ${cc.value}` : save.textContent);
      if (variable) return;
      const a = from.valueAsNumber, b = to.valueAsNumber;
      const t = source ? (source.value - source.min) / (source.max - source.min)
        : (info.value - a) / (b - a);
      const y = n => 27 - 22 * (n - info.min) / (info.max - info.min);
      const valid = [a, b, t].every(Number.isFinite) && a !== b &&
        Math.min(a, b) >= info.min && Math.max(a, b) <= info.max && t >= 0 && t <= 1;
      find('svg').style.visibility = valid ? '' : 'hidden';
      const mapped = a + t * (b - a);
      const value = target.type === 'voice' ? Math.round(mapped) : mapped;
      row.toggleAttribute('data-travel', valid);
      const readout = find('[data-readout]');
      const same = +info.value.toFixed(3) === +value.toFixed(3);
      readout.textContent = valid ? `${label} ${same ? 'stays at' : 'moves to'} ${+value.toFixed(3)}`
        : `range  ${info.min} – ${info.max}`;
      if (!valid) return;
      const percent = n => 100 * (n - info.min) / (info.max - info.min);
      row.style.setProperty('--low', `${percent(Math.min(a, b))}%`);
      row.style.setProperty('--high', `${100 - percent(Math.max(a, b))}%`);
      find('line').setAttribute('y1', y(a));
      find('line').setAttribute('y2', y(b));
      find('circle').setAttribute('cx', 6 + 88 * t);
      find('circle').setAttribute('cy', y(value));
    }

    function choose() {
      source = info.variables.find(v => v.name === select.value);
      find('[data-new]').hidden = !!source;
      // A knob belongs to the shared variable. Every new destination
      // follows its existing assignments automatically.
      find('[data-midi]').hidden = !variable && !!source;
      cc.value = '';
      if (variable && connected()) proposal.arm();
      else proposal.type(null);
      const range = source ? linkRange(info, source) : { from: info.min, to: info.max };
      from.value = range.from;
      to.value = range.to;
      const bindings = find('[data-bindings]');
      bindings.replaceChildren();
      for (const number of variable ? source.numbers : []) {
        const remove = button(`remove cc ${number}`, () => {
          proposal.type(null);
          commit(unmapControl(doc, source.name, number), `Removed CC ${number} from ${source.name}.`);
        });
        bindings.append(remove);
      }
      showLearning();
    }

    for (const v of info.variables) {
      select.add(new Option(v.numbers.length ? `${v.name} · cc ${v.numbers.join(', ')}` : v.name, v.name));
    }
    select.add(new Option('new control', ''));
    select.value = info.name ?? (info.variables.some(v => v.name === lastName) ? lastName : info.variables[0]?.name ?? '');
    control.value = info.suggestion ?? '';
    select.onchange = () => { choose(); requestAnimationFrame(reveal); };
    control.oninput = from.oninput = to.oninput = preview;
    find('[data-reverse]').onclick = () => {
      [from.value, to.value] = [to.value, from.value];
      preview();
    };
    unlink.hidden = !info.linked;
    unlink.onclick = () => {
      proposal.type(null);
      commit(unlinkControl(doc, target), `Unlinked ${label}.`);
    };
    choose();

    function showLearning() {
      const active = proposal.listening;
      const canLearn = connected() && !find('[data-midi]').hidden;
      learn.hidden = !canLearn || active;
      learn.textContent = cc.value ? 'retry' : 'learn';
      row.classList.toggle('listening', active);
      const n = cc.valueAsNumber;
      const valid = cc.validity.valid && Number.isInteger(n) && n !== 64;
      scale.value = valid ? ccStep(n) : 0;
      scale.setAttribute('aria-valuetext', valid ? `CC ${n}` : 'Choose a CC');
      marks.classList.toggle('chosen', valid);
      marks.style.setProperty('--number', `${100 * Number(scale.value) / 118}%`);
      if (!proposal.gesture) row.removeAttribute('data-incoming');
      if (active) hint.textContent = 'Turn a knob or choose a CC.';
      else if (cc.value && !valid) hint.textContent = n === 64 ? 'CC 64 is the sustain pedal.' : 'Use a CC from 0 to 119.';
      else if (proposal.gesture) hint.textContent = 'Knob detected';
      else if (cc.value) hint.textContent = variable ? `CC ${n} → ${label}` : 'Optional MIDI control';
      else if (!connected()) hint.textContent = 'Drag or type a CC number.';
      else hint.textContent = 'Optional MIDI control';
      preview();
      if (cc.value && !valid) save.disabled = true;
    }
    learn.onclick = () => {
      cc.value = '';
      if (proposal.listening) proposal.type(null);
      else proposal.arm();
      showLearning();
    };
    cc.oninput = () => {
      proposal.type(cc.valueAsNumber);
      showLearning();
    };
    learn.disabled = !connected();
    current.capture = (...args) => {
      const wasListening = proposal.listening;
      if (!proposal.capture(...args)) return false;
      if (wasListening) {
        cc.value = proposal.gesture.number;
        showLearning();
      }
      if (variable && proposal.gesture) {
        row.style.setProperty('--incoming', `${proposal.gesture.raw * 100 / 127}%`);
        row.toggleAttribute('data-incoming', true);
      }
      return true;
    };
    current.inputsChanged = port => {
      if (port != null && proposal.gesture?.port === port) return close();
      learn.disabled = !connected();
      if (learn.disabled && proposal.listening) proposal.type(null);
      showLearning();
    };
    sheet.onsubmit = event => {
      event.preventDefault();
      if (getDoc() !== doc) return close();
      if (cc.validity.badInput) return cc.reportValidity();
      if (variable && !cc.value) return;
      const name = source?.name ?? control.value.trim();
      if (!source && info.variables.some(v => v.name === name)) {
        error.textContent = 'Choose that control in the follows menu.';
        return;
      }
      commit(mapControl(doc, target, {
        name, replace, number: cc.value ? cc.valueAsNumber : null,
        ...(!variable && { from: from.valueAsNumber, to: to.valueAsNumber }),
      }), variable ? `CC ${cc.value} controls ${name}.` : `${label} follows ${name}.`);
    };
  }

  return {
    attach, linkedSource, showPickup, close,
    refresh() {
      if (current && !current.sheet.isConnected) close();
      if (waiting) showPickup(waiting);
    },
    capture: (...args) => current?.capture?.(...args),
    inputsChanged: port => current?.inputsChanged?.(port),
    reset() { close(); lastName = null; showPickup(null); },
  };
}
