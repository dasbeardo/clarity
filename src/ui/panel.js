import { AttributeType, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, textRange } from '../dsl/schemas.js';
import { knownSamples, fileValue } from '../engine/samples.js';
import { instanceStore } from '../dsl/instance-store.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
import { resolveNumeric } from '../engine/resolve.js';
import { variableSliderRange } from './write-back.js';
import { envelopeShape } from './envelope-shape.js';
import { sectionTitle, isCompactKeySection, compactControlLabel, compactCardTitle, groupVariables, isInherited, inheritedValue, shownAttributes, foldLabel } from './panel-layout.js';
import { swatchFor } from './section-colors.js';
/**
 * ============================================================================
 * GENERIC UI GENERATOR
 * ============================================================================
 *
 * Generates UI controls dynamically from schemas and instance store.
 * Replaces hard-coded createXXXSection functions.
 */

class UIGenerator {
  constructor(store, schemas) {
    this.store = store;
    this.schemas = schemas;
    this.isUpdatingFromText = false;
    this.sectionColors = new Map(); // set by the app after each parse
    // A rangeless variable's slider range, guessed once and kept across
    // rebuilds (re-guessing from the dragged value would shrink it)
    this.variableRanges = new Map();
    // Each drawn control's way of re-reading its value from the store, so
    // a CC knob or another control's edit shows without a rebuild
    this._refreshers = [];
  }

  /**
   * Bring every drawn control up to date with the store, in place. The
   * control being dragged (`except`, usually the focused element) is left
   * alone so its drag isn't fought.
   */
  refreshValues(except = null) {
    for (const { element, refresh } of this._refreshers) {
      if (element === except || !element.isConnected) continue;
      try { refresh(); } catch (e) { /* a control whose source went away */ }
    }
  }

  /** Give a card its section's colour (src/ui/section-colors.js) */
  _paint(section, key) {
    const color = this.sectionColors.get(key);
    if (!color) return;
    section.classList.add('has-section-color');
    section.style.setProperty('--sec', color.css);
  }

  /**
   * Generate entire UI panel from instance store
   * @param {HTMLElement} container - Container element for UI
   */
  generateUI(container, { showKeys = true, variablesFirst = false } = {}) {
    // Clear container
    container.innerHTML = '';
    this._refreshers = [];
    // The whole panel folds each card's inherited rows into one line
    this._foldInherited = true;

    if (variablesFirst) this._generateVariablesSection(container);

    // Unnamed sections: master, then play, bass and display
    for (const type of ['master', 'play', 'bass', 'display']) this._generateMasterSection(container, type);

    // Generate global components
    this._generateGlobalComponents(container);

    if (!variablesFirst) this._generateVariablesSection(container);

    // Generate note-specific sections
    this._generateNoteScopes(container);

    // Named play sections, then key- and pad-specific sections
    this._generateKeyScopes(container, 'play');
    // While the cursor is in a score, the keys are already printed on the
    // keyboard just below it
    if (showKeys) {
      this._generateKeyScopes(container);
      this._generateKeyScopes(container, 'pad');
    }

    this._titleLongLabels(container);
  }

  /**
   * Text with each variable name in it made a link to its definition
   * (calls this.onVariableLink(name); set by the app)
   */
  _linkVariables(text) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of String(text).matchAll(/[A-Za-z_]\w*/g)) {
      if (!this.store?.getVariableMetadata?.(m[0])) continue;
      frag.append(text.slice(last, m.index));
      const link = document.createElement('a');
      link.className = 'var-link';
      link.href = '#';
      link.textContent = m[0];
      link.title = `go to ${m[0]}`;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onVariableLink?.(m[0]);
      });
      frag.append(link);
      last = m.index + m[0].length;
    }
    frag.append(String(text).slice(last));
    return frag;
  }

  /** Labels sit in a narrow column and may be cut short: keep the full text as a tooltip */
  _titleLongLabels(container) {
    for (const label of container.querySelectorAll('.slider-container label')) {
      if (!label.title) label.title = label.textContent;
    }
  }

  /**
   * Generate focused UI for a specific component or trigger
   * @param {HTMLElement} container - Container element for UI
   * @param {Object} context - Current context { type, componentType/triggerType, name }
   */
  generateFocusedUI(container, context) {
    // Clear container
    container.innerHTML = '';
    this._refreshers = [];
    // One section in focus shows every row
    this._foldInherited = false;

    if (!context) {
      // No context - leave blank
      return;
    }
    this._renderFocused(container, context);
    this._titleLongLabels(container);
  }

  _renderFocused(container, context) {
    if (context.type === 'component') {
      // Find the component
      const component = this.store.getComponent(context.name);
      if (component) {
        const section = this._createComponentSection(component);
        if (section) {
          container.appendChild(section);
        }
      }
    } else if (context.type === 'trigger') {
      if (['master', 'play', 'bass', 'display'].includes(context.triggerType) && !context.name) {
        this._generateMasterSection(container, context.triggerType);
      } else if (context.triggerType === 'variable') {
        // Generate variable control (single or group)
        this._generateSingleVariable(container, context);
      } else {
        // Generate trigger section (note or key)
        const scopeKey = context.name ? `${context.triggerType}_${context.name}` : context.triggerType;
        const section = this._createTriggerSection(scopeKey, context.triggerType);
        if (section) {
          container.appendChild(section);
          if (context.triggerType === 'instrument') {
            section.classList.add('instrument-controls');
            // Let the normal two-column layout balance an instrument's
            // oscillators, filters and modulators beside its envelope
            container.append(...section.querySelectorAll(':scope > .module-card'));
          }
        }
      }
    }
  }

  /**
   * Generate control for a single variable (or its group)
   */
  _generateSingleVariable(container, context) {
    const varName = context.name;
    const variableGroup = context.variableGroup || [varName];

    if (variableGroup.length > 1) {
      // Show the entire group
      const group = variableGroup.map(name => {
        const metadata = this.store.getVariableMetadata(name);
        return { name, ...metadata };
      });
      this._generateVariableGroup(container, group);
    } else {
      // Show just this variable
      const metadata = this.store.getVariableMetadata(varName);
      if (!metadata) return;
      const { value, min, max } = metadata;
      this._generateSingleVariableControl(container, varName, value, min, max);
    }
  }

  /**
   * a11y: stable control ids so labels are programmatically associated
   */
  /**
   * Colour swatches: one button per palette colour, and a last one that
   * opens the system colour picker for any other colour. Picking sets
   * `control.value` and fires its change event, as the dropdown does.
   * Returns { el, mark(value) } (mark shows which one is chosen).
   */
  _swatches(control, values, labelText) {
    const el = document.createElement('div');
    el.className = 'choice-swatches';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', labelText);
    const pick = (value) => {
      const option = document.createElement('option');
      option.value = value;
      control.replaceChildren(option);
      control.value = value;
      control.dispatchEvent(new Event('change'));
      mark(value);
    };
    const buttons = values.map(name => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.dataset.value = name;
      b.title = name;
      b.setAttribute('aria-label', name);
      b.style.setProperty('--swatch', `var(--spray-${name})`);
      b.addEventListener('click', () => pick(name));
      return b;
    });
    // Any other colour: the system picker, behind a swatch of its own
    const custom = document.createElement('label');
    custom.className = 'swatch swatch-custom';
    custom.title = 'any colour';
    const input = document.createElement('input');
    input.type = 'color';
    input.setAttribute('aria-label', 'any colour');
    input.addEventListener('change', () => pick(input.value));
    custom.appendChild(input);
    el.append(...buttons, custom);
    const mark = (raw) => {
      const { palette, custom: other } = swatchFor(raw);
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.value === palette));
      custom.classList.toggle('is-chosen', !!other);
      custom.style.setProperty('--swatch', other || 'transparent');
      if (other && /^#[0-9a-f]{6}$/i.test(other)) input.value = other;
    };
    return { el, mark };
  }

  _controlId(ownerType, ownerName, attrName) {
    const raw = `ctl-${ownerType}-${ownerName || ''}-${attrName}`;
    return raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  }

  /**
   * Value-fill track: expose the slider position as a CSS custom property
   * consumed by the track gradient
   */
  _applySliderFill(slider) {
    // (0 is a real bound: a compressor threshold runs -100 to 0)
    const num = (v, fallback) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback);
    const min = num(slider.min, 0);
    const max = num(slider.max, 100);
    const value = num(slider.value, 0);
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    slider.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
  }

  _unitFor(attrSchema) {
    if (attrSchema.unit) return attrSchema.unit;
    const T = this.schemas.AttributeType;
    if (attrSchema.type === T.TIME_MS) return 'ms';
    if (attrSchema.type === T.PERCENTAGE) return '%';
    if (attrSchema.type === T.FREQUENCY) return 'Hz';
    return '';
  }

  /**
   * A click on a control's number turns it into a text field: Enter or
   * leaving it writes the number to the text, Escape keeps the old one.
   * bounds() gives { min, max } to hold a typed number inside (either may
   * be undefined); locked() is true while the number comes from a
   * variable or expression, which the text changes instead.
   */
  _editableNumber(valueDisplay, { current, commit, bounds = () => ({}), locked = () => false }) {
    valueDisplay.classList.add('value-editable');
    valueDisplay.addEventListener('click', (e) => {
      if (locked() || valueDisplay.querySelector('input')) return;
      e.stopPropagation();
      const number = valueDisplay.querySelector('.value-number') || valueDisplay;
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.className = 'value-input value-number';
      input.value = String(current());
      input.setAttribute('aria-label', 'value');
      const fit = () => { input.style.width = `${Math.max(1, input.value.length) + 0.3}ch`; };
      fit();
      const restore = () => { if (input.isConnected) input.replaceWith(number); };
      let done = false;
      const finish = (keep) => {
        if (done) return;
        done = true;
        const typed = parseFloat(input.value.replace(/[−–]/g, '-').replace(',', '.'));
        restore();
        if (!keep || !Number.isFinite(typed)) return;
        const { min, max } = bounds();
        let value = typed;
        if (min !== undefined && min !== null && value < Number(min)) value = Number(min);
        if (max !== undefined && max !== null && value > Number(max)) value = Number(max);
        if (value !== Number(current())) commit(value);
      };
      input.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
      input.addEventListener('input', fit);
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('dblclick', (ev) => ev.stopPropagation());
      number.replaceWith(input);
      input.focus();
      input.select();
    });
  }

  _formatValue(value, unit) {
    if (value === null || value === undefined) return '';
    if (!unit) return `${value}`;
    return unit === '%' ? `${value}%` : `${value} ${unit}`;
  }

  /**
   * Generate UI for a group of variables
   */
  _generateVariableGroup(container, group) {
    const section = document.createElement('div');
    section.className = 'controls-section module-card module-variable';

    const header = document.createElement('h2');
    header.innerHTML = '<span class="module-name">variables</span>';
    section.appendChild(header);

    for (const { name, value, min, max } of group) {
      const sliderContainer = this._createVariableSlider(name, value, min, max);
      section.appendChild(sliderContainer);
    }

    container.appendChild(section);
  }

  /**
   * Generate UI for a single variable (not in a group)
   */
  _generateSingleVariableControl(container, varName, value, min, max) {

    const section = document.createElement('div');
    section.className = 'controls-section module-card module-variable';

    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = varName;
    const kindSpan = document.createElement('span');
    kindSpan.className = 'module-kind';
    kindSpan.textContent = 'variable';
    header.append(nameSpan, kindSpan);
    section.appendChild(header);

    section.appendChild(this._createVariableSlider(varName, value, min, max));
    container.appendChild(section);
  }

  /**
   * Generate master section
   */
  _generateMasterSection(container, type = 'master') {
    const masterAttrs = this.store.getTriggerAttributes(type);

    // Only show master section if it has attributes
    if (Object.keys(masterAttrs).length === 0) return;

    const section = document.createElement('div');
    section.className = 'controls-section module-card module-trigger';
    section.id = `${type}-section`;
    this._paint(section, `trigger:${type}`);

    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = type;
    header.appendChild(nameSpan);
    section.appendChild(header);

    // Generate controls for each attribute
    const schema = this.schemas.TRIGGER_SCHEMAS[type];
    for (const attrName of shownAttributes(masterAttrs, schema.attributes)) {
      const attrValue = masterAttrs[attrName];
      const attrSchema = schema.attributes[attrName];
      if (!attrSchema) continue;

      const control = this._createAttributeControl(
        attrName,
        attrValue,
        attrSchema,
        type,
        null,
        (value) => {
          this.store.setTriggerAttribute(type, attrName, value);
          this._updateTextFromUI(type, '', attrName, value);
        },
        () => this.store.components.triggers[type]?.attributes?.[attrName],
        { inherit: this._inheritFor(attrSchema, attrName) }
      );

      if (control) {
        section.appendChild(control);
      }
    }
    this._addEnvelopeShape(section, schema.attributes, (stage) => this.store.components.triggers[type]?.attributes?.[stage]);

    container.appendChild(section);
  }

  /**
   * Generate global components
   */
  _generateGlobalComponents(container) {
    const globalComponents = this.store.getAllComponentsInScope('global');

    // For each component type
    for (const [typeKey, instances] of Object.entries(globalComponents)) {
      for (const [name, component] of Object.entries(instances)) {
        const section = this._createComponentSection(component);
        if (section) {
          container.appendChild(section);
        }
      }
    }
  }

  /**
   * Generate variables section (grouped by consecutive lines)
   */
  _generateVariablesSection(container) {
    const globalVars = this.store.variables.global;

    if (Object.keys(globalVars).length === 0) return;

    const varArray = Object.entries(globalVars).map(([name, varData]) => {
      const metadata = typeof varData === 'object' ? varData : { value: varData, min: null, max: null, lineNumber: null };
      return { name, ...metadata };
    });

    // One card; each run of consecutive lines in the document is a group,
    // spaced apart as the blank lines space them in the text
    const section = document.createElement('div');
    section.className = 'controls-section module-card module-variable';

    const header = document.createElement('h2');
    header.innerHTML = '<span class="module-name">variables</span>';
    section.appendChild(header);

    groupVariables(varArray).forEach((group, i) => {
      group.forEach(({ name, value, min, max }, j) => {
        const slider = this._createVariableSlider(name, value, min, max);
        if (i > 0 && j === 0) slider.classList.add('group-start');
        section.appendChild(slider);
      });
    });

    container.appendChild(section);
  }

  /**
   * A variable with choices (Nick, Dec 22): a dropdown, and a short list
   * is also a row of words, as an attribute's choices are. Picking one
   * writes it into the variable's line.
   */
  _createVariableChoice(name, value, choices) {
    const container = document.createElement('div');
    container.className = 'slider-container';
    const label = document.createElement('label');
    label.textContent = name;
    const id = this._controlId('variable', name, 'value');
    label.htmlFor = id;
    const control = document.createElement('select');
    control.id = id;
    const words = choices.length <= 6 ? document.createElement('div') : null;
    const fill = (current, list) => {
      control.replaceChildren(...list.map(c => {
        const o = document.createElement('option');
        o.value = String(c);
        o.textContent = String(c);
        o.selected = String(c) === String(current);
        return o;
      }));
      words?.replaceChildren(...list.map(c => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.value = String(c);
        b.textContent = String(c);
        b.setAttribute('aria-pressed', String(String(c) === String(current)));
        return b;
      }));
    };
    fill(value, choices);
    const pick = (v) => {
      if (this.isUpdatingFromText) return;
      const n = Number(v);
      this._updateTextFromUI('variable', name, '', typeof choices[0] === 'number' && Number.isFinite(n) ? n : v);
    };
    control.addEventListener('change', () => pick(control.value));
    if (words) {
      words.className = 'choice-words';
      words.setAttribute('role', 'group');
      words.setAttribute('aria-label', name);
      words.addEventListener('click', (e) => {
        const word = e.target.closest('button[data-value]');
        if (word && word.dataset.value !== control.value) pick(word.dataset.value);
      });
      container.classList.add('has-words');
    }
    this._refreshers.push({
      element: control,
      refresh: () => {
        const meta = this.store.getVariableMetadata(name);
        if (!meta?.choices) return;
        fill(meta.value, meta.choices);
      },
    });
    container.append(label, control, ...(words ? [words] : []));
    return container;
  }

  /**
   * Create a variable slider control
   */
  _createVariableSlider(name, value, min, max) {
    const choices = this.store.getVariableMetadata(name)?.choices;
    if (choices?.length) return this._createVariableChoice(name, value, choices);
    const sliderContainer = document.createElement('div');
    sliderContainer.className = 'slider-container';

    const label = document.createElement('label');
    label.textContent = name;
    const sliderId = this._controlId('variable', name, 'value');
    label.htmlFor = sliderId;

    // Create slider: the text's own [min, max], or a guess kept per variable
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = sliderId;
    const range = variableSliderRange(value, min, max, this.variableRanges.get(name));
    if (!range.explicit) this.variableRanges.set(name, range);
    slider.min = range.min;
    slider.max = range.max;
    slider.step = range.step;
    slider.value = value;

    this._applySliderFill(slider);
    // A variable made from others (variable b = a * 2) follows them: its
    // slider shows the value and can't be dragged
    const isFormula = () => !!this.store.getVariableMetadata(name)?.formula;
    if (isFormula()) slider.disabled = true;

    // Create value display
    const valueDisplay = document.createElement('span');
    valueDisplay.className = 'slider-value';
    valueDisplay.textContent = value;

    this._editableNumber(valueDisplay, {
      current: () => slider.value,
      locked: isFormula,
      bounds: () => {
        const meta = this.store.getVariableMetadata(name);
        return { min: meta?.min ?? undefined, max: meta?.max ?? undefined };
      },
      commit: (newValue) => {
        valueDisplay.textContent = newValue;
        this._updateTextFromUI('variable', name, '', newValue);
      },
    });

    slider.addEventListener('input', () => {
      if (!this.isUpdatingFromText) {
        const newValue = parseFloat(slider.value);
        valueDisplay.textContent = newValue;
        this._applySliderFill(slider);
        // The text is written; the re-parse updates the store (this
        // variable may live in a note or key section, not the global one)
        this._updateTextFromUI('variable', name, '', newValue);
      }
    });

    this._refreshers.push({
      element: slider,
      refresh: () => {
        const meta = this.store.getVariableMetadata(name);
        if (!meta || typeof meta.value !== 'number') return;
        const r = variableSliderRange(meta.value, meta.min, meta.max, this.variableRanges.get(name));
        if (!r.explicit) this.variableRanges.set(name, r);
        slider.min = r.min;
        slider.max = r.max;
        slider.step = r.step;
        slider.value = meta.value;
        valueDisplay.textContent = meta.value;
        this._applySliderFill(slider);
      },
    });

    // Its range, in the cell's corner in the ruled look
    const rangeText = document.createElement('span');
    rangeText.className = 'value-range';
    rangeText.setAttribute('aria-hidden', 'true');
    const showRange = () => {
      const minus = (n) => String(n).replace(/^-/, '−');
      rangeText.textContent = `${minus(slider.min)}–${minus(slider.max)}`;
    };
    showRange();
    slider.addEventListener('input', showRange);
    this._refreshers.push({ element: rangeText, refresh: showRange });

    const head = document.createElement('div');
    head.className = 'control-head';
    head.appendChild(label);
    head.appendChild(rangeText);
    head.appendChild(valueDisplay);
    sliderContainer.appendChild(head);
    sliderContainer.appendChild(slider);

    return sliderContainer;
  }

  /**
   * Generate note scope sections
   */
  _generateNoteScopes(container) {
    const noteTriggers = this.store.getTriggersByType('note');

    for (const scopeKey of noteTriggers) {
      const section = this._createTriggerSection(scopeKey, 'note');
      if (section) {
        container.appendChild(section);
      }
    }
  }

  /**
   * Generate key scope sections
   */
  _generateKeyScopes(container, type = 'key') {
    const keyTriggers = this.store.getTriggersByType(type);

    // Keys and pads that only set a chord (or a strum) share one card, a
    // row each, so eight chord keys don't make eight cards
    const compact = type === 'key' || type === 'pad'
      ? keyTriggers.filter(k => k !== type && isCompactKeySection(this.store.components.triggers[k]))
      : [];
    if (compact.length > 1) {
      const card = this._createCompactKeysCard(compact, type);
      if (card) container.appendChild(card);
    }

    for (const scopeKey of keyTriggers) {
      if (scopeKey === type) continue; // the unnamed section has its own place
      if (compact.length > 1 && compact.includes(scopeKey)) continue;
      const section = this._createTriggerSection(scopeKey, type);
      if (section) {
        container.appendChild(section);
      }
    }
  }

  /** One card for several value-only key (or pad) sections: a row per key */
  _createCompactKeysCard(scopeKeys, type) {
    const triggerSchema = this.schemas.SchemaUtils.getTriggerSchema(type);
    const section = document.createElement('div');
    section.className = 'controls-section trigger-section module-card module-trigger compact-keys';
    section.dataset.componentType = type;

    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = compactCardTitle(type);
    header.appendChild(nameSpan);
    section.appendChild(header);

    for (const scopeKey of scopeKeys) {
      const trigger = this.store.components.triggers[scopeKey];
      const color = this.sectionColors.get(`trigger:${scopeKey}`);
      for (const [attrName, attrValue] of Object.entries(trigger.attributes || {})) {
        const attrSchema = triggerSchema?.attributes[attrName];
        if (!attrSchema) continue;
        const control = this._createAttributeControl(
          attrName,
          attrValue,
          attrSchema,
          scopeKey,
          null,
          (value) => {
            this.store.setTriggerAttribute(scopeKey, attrName, value);
            this._updateTextFromUI(type, scopeKey.replace(`${type}_`, ''), attrName, value);
          },
          () => this.store.components.triggers[scopeKey]?.attributes?.[attrName],
          {
            label: compactControlLabel(scopeKey, attrName, attrSchema.ui?.label || attrName),
            ariaLabel: `${sectionTitle(scopeKey)} ${attrSchema.ui?.label || attrName}`,
          }
        );
        if (!control) continue;
        control.classList.add('compact-row');
        if (color) {
          control.classList.add('has-section-color');
          control.style.setProperty('--sec', color.css);
        }
        section.appendChild(control);
      }
    }
    return section;
  }

  /**
   * Create a component section
   */
  _createComponentSection(component) {
    const role = this.schemas.COMPONENT_SCHEMAS?.[component.type]?.role || 'source';

    const section = document.createElement('div');
    section.className = `controls-section module-card module-${role}`;
    section.dataset.componentName = component.name;
    section.dataset.componentType = component.type;
    this._paint(section, `component:${component.name}`);

    // Name first (big), kind after (small): "lead  oscillator"
    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = component.name;
    const kindSpan = document.createElement('span');
    kindSpan.className = 'module-kind';
    kindSpan.textContent = component.type;
    header.appendChild(nameSpan);
    header.appendChild(kindSpan);
    section.appendChild(header);

    // Get component schema
    const schema = this.schemas.SchemaUtils.getComponentSchema(component.type);
    if (!schema) return null;

    // Controls for the attributes the component writes, then for each
    // inherited one it leaves unset, showing the value it takes
    for (const attrName of shownAttributes(component.attributes, schema.attributes)) {
      const attrValue = component.attributes[attrName];
      const attrSchema = schema.attributes[attrName];
      if (!attrSchema) continue;

      const control = this._createAttributeControl(
        attrName,
        attrValue,
        attrSchema,
        component.type,
        component.name,
        (value) => {
          this.store.updateComponentAttribute(component.name, attrName, value);
          this._updateTextFromUI(component.type, component.name, attrName, value);
        },
        () => this.store.getComponent(component.name)?.attributes?.[attrName],
        { inherit: this._inheritFor(attrSchema, attrName) }
      );

      if (control) {
        section.appendChild(control);
      }
    }

    this._addEnvelopeShape(section, schema.attributes, (stage) => this.store.getComponent(component.name)?.attributes?.[stage]);
    this._foldInheritedRows(section, `component:${component.name}`);
    return section;
  }

  /**
   * In the whole panel, a card's rows that only show inherited values
   * ("from master") fold into one line naming them; a click unfolds them,
   * and they stay unfolded across rebuilds. Two or more rows fold; one is
   * shown as it is.
   */
  _foldInheritedRows(section, key) {
    if (!this._foldInherited) return;
    const rows = [...section.children].filter(el => el.classList.contains('slider-container') && el.classList.contains('inherited'));
    if (rows.length < 2) return;
    this._unfolded ??= new Set();
    const sources = rows.map(r => r.querySelector('.slider-source')?.textContent || '');
    const names = rows.map(r => r.dataset.attr || r.querySelector('label')?.textContent || '');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'inherited-fold';
    const text = document.createElement('span');
    text.textContent = foldLabel(names, sources);
    const mark = document.createElement('span');
    mark.className = 'inherited-fold-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '›';
    toggle.append(text, mark);
    const show = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.title = open ? 'Fold these rows into one line' : 'Show these rows';
      for (const row of rows) row.hidden = !open;
    };
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      if (open) this._unfolded.add(key); else this._unfolded.delete(key);
      show(open);
    });
    rows[0].before(toggle);
    show(this._unfolded.has(key));
  }

  /**
   * Create a trigger section
   */
  _createTriggerSection(scopeKey, triggerType) {
    const trigger = this.store.components.triggers[scopeKey];
    if (!trigger) return null;

    const section = document.createElement('div');
    section.className = 'controls-section trigger-section module-card module-trigger';
    section.dataset.sectionName = scopeKey;
    this._paint(section, `trigger:${scopeKey}`);

    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = sectionTitle(scopeKey);
    header.appendChild(nameSpan);
    section.appendChild(header);

    // Get trigger schema
    const triggerSchema = this.schemas.SchemaUtils.getTriggerSchema(triggerType);

    // Show trigger attributes if any (and the inherited ones left unset)
    const triggerAttrs = trigger.attributes || {};
    for (const attrName of shownAttributes(triggerAttrs, triggerSchema?.attributes)) {
      const attrValue = triggerAttrs[attrName];
      const attrSchema = triggerSchema?.attributes[attrName];
      if (!attrSchema) continue;

      const control = this._createAttributeControl(
        attrName,
        attrValue,
        attrSchema,
        scopeKey,
        null,
        (value) => {
          this.store.setTriggerAttribute(scopeKey, attrName, value);
          this._updateTextFromUI(triggerType, scopeKey.replace(`${triggerType}_`, ''), attrName, value);
        },
        () => this.store.components.triggers[scopeKey]?.attributes?.[attrName],
        { inherit: this._inheritFor(attrSchema, attrName) }
      );

      if (control) {
        section.appendChild(control);
      }
    }
    this._addEnvelopeShape(section, triggerSchema?.attributes, (stage) => this.store.components.triggers[scopeKey]?.attributes?.[stage]);
    this._foldInheritedRows(section, `trigger:${scopeKey}`);

    // Show components in this trigger
    for (const [typeKey, instances] of Object.entries(trigger.components)) {
      for (const [name, component] of Object.entries(instances)) {
        const compSection = this._createComponentSection(component);
        if (compSection) {
          section.appendChild(compSection);
        }
      }
    }

    return section;
  }

  /**
   * Create an attribute control. `read` returns the attribute's current
   * value from the store, for refreshing the control in place.
   */
  _createAttributeControl(attrName, attrValue, attrSchema, ownerType, ownerName, onChange, read = null, opts = {}) {
    const container = document.createElement('div');
    container.className = 'slider-container';
    container.dataset.attr = attrName;

    const label = document.createElement('label');
    label.textContent = opts.label || attrSchema.ui?.label || attrName;
    // (several of them: "filters", "effects")
    if (attrSchema.list && Array.isArray(this._unwrap(attrValue))) label.textContent += 's';

    // Resolve current value: an inherited attribute left unset shows the
    // value it takes (master's, or its unset level)
    const inheritedNow = (raw) => (opts.inherit && this._isUnset(raw) ? opts.inherit() : null);
    let currentValue = inheritedNow(attrValue)?.value ?? this._resolveDisplayValue(attrValue, attrSchema);

    // Check if this attribute uses a variable (handle both old and new structure)
    const actualValue = this._unwrap(attrValue);
    const usesVariable = actualValue && typeof actualValue === 'object' && actualValue.type === 'variable_ref';

    // Where a value comes from when the text doesn't give a number (a
    // variable, a sum): its own line under the value, the names linked
    const source = document.createElement('span');
    source.className = 'slider-source';
    const showSource = (raw) => {
      // A live modulation moves this value: the ruled look marks it, and
      // its title names each source (several are summed)
      const mods = raw && typeof raw === 'object' ? [raw.modulation ?? []].flat().filter(Boolean) : [];
      container.classList.toggle('is-modulated', mods.length > 0);
      if (mods.length) container.title = `moved by ${mods.map(m => m.value).join(' + ')}`;
      else container.removeAttribute('title');
      const inherited = inheritedNow(raw);
      if (inherited) {
        // Not set here: say where the value comes from
        source.textContent = inherited.from === 'unset' ? 'not set' : `from ${inherited.from}`;
        source.hidden = false;
        container.classList.add('inherited');
        return;
      }
      container.classList.remove('inherited');
      const v = this._unwrap(raw);
      const text = v && typeof v === 'object' && (v.type === 'variable_ref' || v.type === 'expression')
        ? String(v.value).replace(/\s#.*$/, '').trim() : '';
      source.replaceChildren(...(text ? [this._linkVariables(text)] : []));
      source.hidden = !text;
    };
    showSource(attrValue);

    // Create appropriate control based on attribute type
    let control;

    const controlId = this._controlId(ownerType, ownerName, attrName);
    label.htmlFor = controlId;
    const named = (el) => { if (opts.ariaLabel) el.setAttribute('aria-label', opts.ariaLabel); return el; };

    if (attrSchema.withValue || attrSchema.needsChoices) {
      // A tap's action (`cycles pattern`, `sets pattern updown`): written
      // in the text; the panel shows what it does
      control = named(document.createElement('span'));
      control.id = controlId;
      control.className = 'ref-chain';
      const v = this._unwrap(attrValue);
      const name = v && typeof v === 'object' ? v.value : v;
      control.textContent = v && typeof v === 'object' && v.set !== undefined ? `${name} → ${v.set}` : String(name ?? '');
      container.append(label, control);
      return container;
    }

    // An attribute that takes words, given by a variable of words (`mode
    // pattern`): the dropdown changes the variable, not this line
    const wordVariable = attrSchema.type === this.schemas.AttributeType.ENUM
      ? this.store.wordLinkOf?.(ownerName || ownerType, attrName) : null;
    if (wordVariable) {
      const meta = this.store.getVariableMetadata(wordVariable);
      const choices = (meta?.choices || []).filter(c => attrSchema.values.includes(c) || attrSchema.allowCustom);
      if (choices.length) attrSchema = { ...attrSchema, values: choices };
      onChange = (value) => this._updateTextFromUI('variable', wordVariable, '', value);
    }

    if (attrSchema.type === this.schemas.AttributeType.ENUM) {
      // Dropdown
      control = named(document.createElement('select'));
      control.id = controlId;
      let values = attrSchema.values;
      if (attrSchema.ui && attrSchema.ui.options === 'plays') {
        // An oscillator's play: main, or any named play section
        const named = this.store.getTriggersByType('play')
          .filter(k => k !== 'play').map(k => k.slice('play_'.length));
        values = ['main', ...named];
      } else if (attrSchema.ui && attrSchema.ui.options === 'samples') {
        // A sample's file: the sounds this browser keeps
        values = knownSamples().map(entry => fileValue(entry.name, entry.id));
      }
      // A value typed in the text that isn't a listed choice (a chord
      // written as intervals, `chord 0 4 7`) still shows as the choice
      // A short list of choices is also a row of words (the ruled look
      // shows the words, the others the dropdown): a click picks one
      // A colour is a row of swatches: the palette, then one more for any
      // colour (the system picker), which writes its hex into the text
      const swatches = attrSchema.ui?.control === 'swatches' ? this._swatches(control, values, label.textContent) : null;
      if (swatches) {
        container.classList.add('has-swatches');
        if (read) this._refreshers.push({ element: swatches.el, refresh: () => swatches.mark(this._resolveDisplayValue(read(), attrSchema)) });
        control.addEventListener('change', () => { if (!this.isUpdatingFromText) onChange(control.value); });
        swatches.mark(currentValue);
        container.appendChild(label);
        container.appendChild(swatches.el);
        container.appendChild(source);
        return container;
      }
      const words = values.length <= 6 ? document.createElement('div') : null;
      if (words) {
        words.className = 'choice-words';
        words.setAttribute('role', 'group');
        words.setAttribute('aria-label', label.textContent);
        words.addEventListener('click', (e) => {
          const word = e.target.closest('button[data-value]');
          if (!word || word.dataset.value === control.value) return;
          control.value = word.dataset.value;
          control.dispatchEvent(new Event('change'));
          for (const b of words.children) b.setAttribute('aria-pressed', String(b === word));
        });
        container.classList.add('has-words');
      }
      const fill = (current) => {
        const list = [...new Set([...values.map(String), ...(current !== null && current !== undefined && current !== '' ? [String(current)] : [])])];
        control.replaceChildren();
        for (const value of list) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = value;
          if (value === String(current)) option.selected = true;
          control.appendChild(option);
        }
        words?.replaceChildren(...list.map(value => {
          const word = document.createElement('button');
          word.type = 'button';
          word.dataset.value = value;
          word.textContent = value;
          word.setAttribute('aria-pressed', String(value === String(current)));
          return word;
        }));
      };
      fill(currentValue);
      if (wordVariable) {
        source.replaceChildren(this._linkVariables(wordVariable));
        source.hidden = false;
      }

      control.addEventListener('change', () => {
        if (!this.isUpdatingFromText) {
          onChange(control.value);
        }
      });
      if (read) {
        this._refreshers.push({
          element: control,
          refresh: () => {
            const raw = read();
            const v = inheritedNow(raw)?.value ?? this._resolveDisplayValue(raw, attrSchema);
            if (String(v) !== control.value) fill(v);
            if (!wordVariable) showSource(raw);
          },
        });
      }
      if (words) {
        container.appendChild(label);
        container.appendChild(control);
        container.appendChild(words);
        container.appendChild(source);
        return container;
      }

    } else if (attrSchema.type === this.schemas.AttributeType.COMPONENT_REF && Array.isArray(this._unwrap(attrValue))) {
      // Several names (master's effects): each in the order it's heard.
      // They're edited in the text, or by dropping another on master.
      control = named(document.createElement('span'));
      control.id = controlId;
      control.className = 'ref-chain';
      const names = this._unwrap(attrValue).map(v => this._refName(v)).filter(Boolean);
      control.textContent = names.join(' → ');
      control.title = `${names.join(', then ')}: change the order or the names in the text`;

    } else if (attrSchema.type === this.schemas.AttributeType.COMPONENT_REF) {
      // Component reference dropdown: (none), then each accepted component
      // once by name (lowpass, highpass, bandpass and notch share a bucket)
      control = named(document.createElement('select'));
      control.id = controlId;

      const noneOption = document.createElement('option');
      noneOption.value = '';
      noneOption.textContent = '(none)';
      control.appendChild(noneOption);

      const names = new Set();
      for (const compType of attrSchema.acceptsComponents || []) {
        const instances = this.store.getComponentsByType(compType, 'global');
        for (const [name, instance] of Object.entries(instances)) {
          if (instance?.type && !attrSchema.acceptsComponents.includes(instance.type)) continue;
          names.add(name);
        }
      }
      const current = this._refName(attrValue);
      if (current) names.add(current); // a reference to something not (yet) defined still shows
      for (const name of names) {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        control.appendChild(option);
      }
      control.value = current || '';

      control.addEventListener('change', () => {
        if (!this.isUpdatingFromText) {
          // The text gets the name; none removes the line
          onChange(control.value === '' ? null : { type: 'component_ref', value: control.value });
        }
      });
      if (read) {
        this._refreshers.push({
          element: control,
          refresh: () => {
            const name = this._refName(read()) || '';
            if ([...control.options].some(o => o.value === name)) control.value = name;
          },
        });
      }

    } else {
      // Number slider (?? not ||: 0 is a real bound, a threshold runs -100 to 0)
      control = named(document.createElement('input'));
      control.type = 'range';
      control.id = controlId;
      control.min = attrSchema.min ?? 0;
      control.max = attrSchema.max ?? 100;
      control.step = attrSchema.step ?? 1;
      const stretch = (n) => {
        if (!Number.isFinite(n)) return;
        control.min = Math.min(attrSchema.min ?? 0, n);
        control.max = Math.max(attrSchema.max ?? 100, n);
      };

      const unit = this._unitFor(attrSchema);

      // Create value display: the number, then its unit apart (the ruled
      // look sets the number large and the unit small)
      const valueDisplay = document.createElement('span');
      valueDisplay.className = 'slider-value';
      const showValue = (value) => {
        const text = this._formatValue(value, unit);
        const num = unit && text.endsWith(unit) ? text.slice(0, -unit.length).trimEnd() : text;
        const rest = text.slice(num.length);
        const n = document.createElement('span');
        n.className = 'value-number';
        n.textContent = num;
        valueDisplay.replaceChildren(n, ...(rest ? [Object.assign(document.createElement('span'), { className: 'value-unit', textContent: rest })] : []));
        // The widest number the range allows, so the ruled cell sizes the
        // value once and it doesn't jump while dragged
        const widest = Math.max(num.length, ...[control.min, control.max].map(v => this._formatValue(Number(v), unit).length - rest.length));
        valueDisplay.style.setProperty('--chars', String(widest));
        valueDisplay.style.setProperty('--unit-chars', String(rest.trim().length));
      };
      // Its range, as the ruled look writes it in the cell's corner
      const range = document.createElement('span');
      range.className = 'value-range';
      range.setAttribute('aria-hidden', 'true');
      const minus = (n) => String(n).replace(/^-/, '−');
      range.textContent = `${minus(control.min)}–${minus(control.max)}`;

      let rawNow = attrValue;
      const render = (raw, resolved) => {
        rawNow = raw;
        const actual = this._unwrap(raw);
        const shown = resolved !== null && resolved !== undefined ? resolved : (attrSchema.default ?? 0);
        // A number written past the slider's ends (the text may go further,
        // textRange) stretches the slider to reach it
        stretch(Number(shown));
        control.value = shown;
        this._applySliderFill(control);
        const usesExpression = actual && typeof actual === 'object' && actual.type === 'expression';
        showValue(usesExpression ? resolved : shown);
        showSource(raw);
        return usesExpression;
      };
      const usesExpression = render(attrValue, currentValue);

      if (usesVariable || usesExpression) {
        control.disabled = true;
      }

      control.addEventListener('input', () => {
        if (!this.isUpdatingFromText) {
          const value = parseFloat(control.value);
          showValue(value);
          this._applySliderFill(control);
          // Moved, the value is written under this owner: set expressly now
          source.hidden = true;
          container.classList.remove('inherited');
          onChange(value);
        }
      });
      if (read) {
        this._refreshers.push({
          element: control,
          refresh: () => {
            const raw = read();
            render(raw, inheritedNow(raw)?.value ?? this._resolveDisplayValue(raw, attrSchema));
          },
        });
      }

      // A number given by a variable: typing changes the variable itself
      const boundVariable = () => {
        const actual = this._unwrap(rawNow);
        if (!actual || typeof actual !== 'object' || actual.type !== 'variable_ref') return null;
        const meta = this.store.getVariableMetadata(actual.value);
        return meta && typeof meta.value === 'number' ? { name: actual.value, meta } : null;
      };
      this._editableNumber(valueDisplay, {
        current: () => boundVariable()?.meta.value ?? control.value,
        locked: () => control.disabled && !boundVariable(),
        bounds: () => {
          const v = boundVariable();
          const { min, max } = textRange(attrSchema);
          const open = (n) => (Number.isFinite(n) ? n : undefined);
          if (v) return { min: v.meta.min ?? open(min), max: v.meta.max ?? open(max) };
          return { min: open(min), max: open(max) };
        },
        commit: (value) => {
          const v = boundVariable();
          if (v) { this._updateTextFromUI('variable', v.name, '', value); return; }
          stretch(value);
          control.value = value;
          showValue(value);
          this._applySliderFill(control);
          source.hidden = true;
          container.classList.remove('inherited');
          onChange(value);
        },
      });

      // Double-click resets to the schema default (not on the number,
      // which a click opens for typing)
      if (!usesVariable && !usesExpression && attrSchema.default !== undefined) {
        container.addEventListener('dblclick', (e) => {
          if (e.target.closest('.slider-value')) return;
          control.value = attrSchema.default;
          showValue(attrSchema.default);
          this._applySliderFill(control);
          onChange(attrSchema.default);
        });
        container.title = `double-click resets to ${attrSchema.default}`;
      }

      const head = document.createElement('div');
      head.className = 'control-head';
      head.appendChild(label);
      head.appendChild(range);
      head.appendChild(valueDisplay);
      container.appendChild(head);
      container.appendChild(control);
      container.appendChild(source);

      return container;
    }

    container.appendChild(label);
    container.appendChild(control);
    container.appendChild(source);

    return container;
  }

  /** Not written: no line, or a line with no value */
  _isUnset(raw) {
    const v = this._unwrap(raw);
    return v === null || v === undefined || v === '';
  }

  /**
   * For an inherited attribute (schema `inherits` or `unset`), a function
   * giving the value in effect when it's left unset; else null
   */
  /**
   * A card whose section has all four envelope stages (an oscillator,
   * an envelope, master, an instrument) draws the shape they make, with
   * the values in effect: its own, else the inherited ones. `read(stage)`
   * gives the stage's written value; it follows every change in place.
   */
  _addEnvelopeShape(section, attributes, read) {
    const stages = ['attack', 'decay', 'sustain', 'release'];
    if (!attributes || !stages.every(st => attributes[st])) return;
    // A drag on the drawing moves the stage's own slider, so the text,
    // the number and the slider's range all behave as if it were dragged
    const stageSlider = (st) => section.querySelector(`:scope > .slider-container[data-attr="${st}"] input[type="range"]`);
    const shape = envelopeShape('shape', {
      onDrag: (st, value) => {
        const slider = stageSlider(st);
        if (!slider || slider.disabled) return;
        slider.value = value;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        refresh();
      },
    });
    const refresh = () => {
      const values = {};
      for (const st of stages) {
        const raw = read(st);
        const unset = raw === null || raw === undefined || this._unwrap(raw) === null || this._unwrap(raw) === undefined;
        const inherited = unset ? this._inheritFor(attributes[st], st)?.()?.value : undefined;
        const v = Number(inherited ?? this._resolveDisplayValue(raw, attributes[st]));
        values[st] = Number.isFinite(v) ? v : undefined;
      }
      shape.update(values);
    };
    refresh();
    this._refreshers.push({ element: shape.element, refresh });
    // Beside the four numbers: right after the last stage's cell
    const cells = [...section.querySelectorAll(':scope > .slider-container')].filter(c => stages.includes(c.dataset.attr));
    const last = cells.at(-1);
    if (last) last.after(shape.element);
    else section.appendChild(shape.element);
  }

  _inheritFor(attrSchema, attrName) {
    if (!isInherited(attrSchema)) return null;
    return () => inheritedValue(attrSchema, attrName, {
      triggers: this.store.components?.triggers,
      triggerSchemas: this.schemas.TRIGGER_SCHEMAS,
      resolve: (raw, schema) => this._resolveDisplayValue(raw, schema || attrSchema),
    });
  }

  /** The store keeps attributes as { value, modulation }: the value part */
  _unwrap(attrValue) {
    if (attrValue && typeof attrValue === 'object' && !attrValue.type &&
        Object.prototype.hasOwnProperty.call(attrValue, 'value')) {
      return attrValue.value;
    }
    return attrValue;
  }

  /** The component name a reference attribute points at, or null */
  _refName(attrValue) {
    const v = this._unwrap(attrValue);
    if (v && typeof v === 'object') return v.type === 'component_ref' || v.type === 'variable_ref' ? String(v.value) : null;
    // (`filter warm # note`: the comment isn't part of the name)
    const name = typeof v === 'string' ? v.replace(/\s+#.*$/, '').trim() : '';
    return name || null;
  }

  /**
   * Resolve display value for UI
   */
  _resolveDisplayValue(attrValue, attrSchema) {
    if (attrValue === null || attrValue === undefined) {
      return attrSchema.default;
    }

    // Handle new { value, modulation } structure - extract the value
    if (typeof attrValue === 'object' &&
        (attrValue.hasOwnProperty('value') || attrValue.hasOwnProperty('modulation')) &&
        !attrValue.type) {
      // Recursively resolve the value part
      return this._resolveDisplayValue(attrValue.value, attrSchema);
    }

    if (typeof attrValue === 'object' && attrValue.type === 'variable_ref') {
      const resolved = this.store.resolveVariable(attrValue.value, null);
      return resolved !== null ? resolved : attrSchema.default;
    }

    if (typeof attrValue === 'object' && attrValue.type === 'component_ref') {
      return attrValue.value;
    }

    // `chord 0 4 7 # comment`: the comment isn't part of the value
    if (typeof attrValue === 'string') {
      return attrValue.replace(/\s+#.*$/, '');
    }

    // `1/8 bar`: the number it plays at master tempo now
    if (typeof attrValue === 'object' && attrValue.type === 'expression' && attrValue.sync) {
      return resolveNumeric(this.store, attrValue, null, attrSchema.default);
    }

    // Handle expressions - evaluate them for display
    if (typeof attrValue === 'object' && attrValue.type === 'expression') {
      // Create a variable resolver
      const variableResolver = (varName) => {
        const resolved = this.store.resolveVariable(varName, null);
        if (resolved === null || resolved === undefined) {
          return null;
        }
        // If the variable itself is an object (e.g., metadata), extract the value
        if (typeof resolved === 'object' && 'value' in resolved) {
          return resolved.value;
        }
        return resolved;
      };

      // A trailing `# comment` is not part of the expression
      const expr = String(attrValue.value).replace(/\s#.*$/, '').trim();
      try {
        const result = ExpressionEvaluator.evaluate(expr, variableResolver);
        return result !== null ? result : attrSchema.default;
      } catch (error) {
        // The editor already marks a bad expression; the panel shows the default
        return attrSchema.default;
      }
    }

    return attrValue;
  }

  /**
   * Write a control's new value back into the document (app.js owns the
   * editor, through window.updateTextFromUIChange)
   */
  _updateTextFromUI(componentType, componentName, attributeName, value) {
    if (typeof window.updateTextFromUIChange === 'function') {
      window.updateTextFromUIChange(componentType, componentName, attributeName, value);
    }
  }

  /**
   * Set flag to prevent circular updates
   */
  setUpdatingFromText(value) {
    this.isUpdatingFromText = value;
  }
}

// Global UI generator instance
let uiGenerator = null;

function initializeUIGenerator() {
  if (typeof instanceStore === 'undefined' || typeof COMPONENT_SCHEMAS === 'undefined') {
    console.error('Cannot initialize UI generator: instanceStore or schemas not loaded');
    return;
  }

  uiGenerator = new UIGenerator(instanceStore, {
    AttributeType,
    COMPONENT_SCHEMAS,
    TRIGGER_SCHEMAS,
    SchemaUtils
  });

}

export { UIGenerator, uiGenerator, initializeUIGenerator };
