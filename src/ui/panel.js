import { AttributeType, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils } from '../dsl/schemas.js';
import { instanceStore } from '../dsl/instance-store.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
import { resolveNumeric, voiceValues } from '../engine/resolve.js';
import { variableSliderRange } from './write-back.js';
import { drawPrint, horizonPrint, instrumentName, linkedPair, voiceDestinations, voicePrint, wireControlGroups } from './voice-panel.js';
import { settingDestinations } from './setting-destinations.js';
import './voice-panel.css';
import { expressionReadout, sectionTitle, isCompactKeySection, compactControlLabel, compactCardTitle, groupVariables, isInherited, inheritedValue, shownAttributes, foldLabel } from './panel-layout.js';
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
  generateUI(container, { showKeys = true } = {}) {
    // Clear container
    container.innerHTML = '';
    this._refreshers = [];
    // The whole panel folds each card's inherited rows into one line
    this._foldInherited = true;
    this._voiceLinks = voiceDestinations(this.store);
    this._settings = settingDestinations(this.store);

    // Keep shared controls above the sounds they move. An ordinary
    // oscillator document retains its original panel order.
    for (const name of this._voiceLinks.keys()) this._generateVoiceVariable(container, name);
    this._generateVoices(container, this.store.getTriggersByType('instrument'));

    // Unnamed sections: master, then play, bass and display
    for (const type of ['master', 'play', 'bass', 'display']) this._generateMasterSection(container, type);

    // Generate global components
    this._generateGlobalComponents(container);

    // Generate variables section (if any)
    this._generateVariablesSection(container);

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
    this._voiceLinks = voiceDestinations(this.store);
    this._settings = settingDestinations(this.store);

    if (!context) {
      // No context - leave blank
      return;
    }
    this._renderFocused(container, context);
    this._titleLongLabels(container);
  }

  _renderFocused(container, context) {
    // A linked variable shows the voices it moves. Conversely, inside a
    // voice there is one slider per variable, not one per destination.
    if (context.triggerType === 'cc') {
      const name = this.store.getTriggerAttribute(`cc_${context.name}`, 'controls')?.value;
      if (name && this.store.getVariableMetadata(name)) {
        this._generateVoiceVariable(container, name);
        return;
      }
    }
    if (context.triggerType === 'variable' && this._voiceLinks.has(context.name)) {
      const scopes = this._voiceLinks.get(context.name).map(d => d.scopeKey);
      this._generateVoiceVariable(container, context.name);
      this._generateVoices(container, new Set(scopes));
      return;
    }
    const voice = context.triggerType === 'instrument'
      ? this.store.getInstrumentVoice(`instrument_${context.name}`)
      : context.componentType === 'voice' && this.store.getComponent(context.name);
    const linked = new Set();
    if (voice) {
      for (const [name, destinations] of this._voiceLinks) {
        if (destinations.some(d => d.scopeKey === voice.scopeKey)) linked.add(name);
      }
    }
    for (const [name, destinations] of this._settings) {
      const type = context.componentType ?? context.triggerType;
      if (destinations.some(d => d.type === type && d.name === context.name)) linked.add(name);
    }
    for (const name of linked) this._generateVoiceVariable(container, name);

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

    const otherVars = Object.entries(globalVars).filter(([name]) => !this._voiceLinks.has(name));
    if (!otherVars.length) return;

    const varArray = otherVars.map(([name, varData]) => {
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
   * Create a variable slider control
   */
  _createVariableSlider(name, value, min, max) {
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

    // Create value display
    const valueDisplay = document.createElement('span');
    valueDisplay.className = 'slider-value';
    valueDisplay.textContent = value;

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

    const head = document.createElement('div');
    head.className = 'control-head';
    head.appendChild(label);
    head.appendChild(valueDisplay);
    sliderContainer.appendChild(head);
    sliderContainer.appendChild(slider);

    const destinations = [...(this._voiceLinks.get(name) ?? []), ...(this._settings.get(name) ?? [])];
    if (destinations.length) {
      const list = document.createElement('div');
      list.className = 'voice-destinations';
      list.id = sliderId + '-destinations';
      slider.setAttribute('aria-describedby', list.id);
      const inks = new Set();
      for (const { scopeKey, instrument, attribute, type, name, colorKey } of destinations) {
        const destination = document.createElement('button');
        destination.type = 'button';
        destination.title = `Show ${instrument} ${attribute} in the editor`;
        const owner = type ? name : this.store.getInstrumentVoice(scopeKey).name;
        destination.addEventListener('click', () => this.onSettingLink?.(type ?? 'voice', owner, attribute));
        const key = colorKey ?? `trigger:${scopeKey}`;
        this._paint(destination, key);
        const ink = this.sectionColors.get(key)?.css;
        if (ink) inks.add(ink);
        destination.textContent = `${instrument} ${attribute}`;
        list.appendChild(destination);
      }
      // Share the fill between the voices. Beyond three distinct inks
      // the 6px track is too thin, so the dots carry the colours alone.
      if (inks.size && inks.size <= 3) {
        const stops = [...inks].map((ink, i) => `${ink} ${100 * i / inks.size}%, ${ink} ${100 * (i + 1) / inks.size}%`);
        slider.style.setProperty('--voice-inks', stops.join(', '));
      }
      sliderContainer.appendChild(list);
    }

    if (Object.hasOwn(this.store.variables.global, name)) {
      const numbers = this.store.getTriggersByType('cc')
        .filter(key => this.store.getTriggerAttribute(key, 'controls')?.value === name)
        .map(key => Number(key.slice(3)));
      this.onControl?.(sliderContainer, label, slider, { type: 'variable', name }, numbers);
    }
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

  _generateVoices(container, scopes) {
    const voices = document.createElement('div');
    voices.className = 'voice-bank';
    for (const scopeKey of scopes) {
      if (this.store.getInstrumentVoice(scopeKey)) {
        voices.appendChild(this._createTriggerSection(scopeKey, 'instrument'));
      }
    }
    // When filtering hides the shared control, show the solo portraits again.
    const field = container.querySelector('.voice-landscape');
    if (field) {
      for (const card of voices.children) {
        const name = card.dataset.voiceScope.slice('instrument_'.length);
        if ([field.dataset.air, field.dataset.tines].includes(name)) card.classList.add('pictured');
      }
    }
    if (!voices.childElementCount) return;
    // Only a set of matching Wire portraits shares the horizontal layout.
    if ([...voices.children].every(card => card.dataset.voiceModel === 'wire')) voices.classList.add('wire-bank');
    container.appendChild(voices);
  }

  _generateVoiceVariable(container, name) {
    const { value, min, max } = this.store.getVariableMetadata(name);
    const section = document.createElement('div');
    section.className = 'controls-section module-card module-variable voice-variable';
    section.dataset.sectionName = name;
    section.dataset.componentType = 'variable';
    const control = this._createVariableSlider(name, value, min, max);
    section.appendChild(control);
    const pair = linkedPair(this.store, this._voiceLinks.get(name) ?? []);
    if (pair && !container.querySelector('.voice-landscape')) {
      this._addLandscape(section, control, pair);
    }
    container.appendChild(section);
  }

  _addLandscape(section, control, { tines, air }) {
    section.classList.add('voice-pair');
    const slider = control.querySelector('input');
    // Size for the range, so the thumb never jumps during a drag.
    const wide = [slider.min, slider.max].some(n => n.length > 3) || Number(slider.step) < 1;
    section.classList.toggle('long-readout', wide || section.dataset.sectionName.length > 6);
    const endpoints = document.createElement('div');
    endpoints.className = 'voice-limits';
    endpoints.setAttribute('aria-hidden', 'true');
    const low = document.createElement('span');
    const high = document.createElement('span');
    endpoints.append(low, high);
    control.appendChild(endpoints);

    const field = document.createElement('div');
    field.className = 'voice-landscape';
    for (const [key, voice] of Object.entries({ tines, air })) {
      field.dataset[key] = instrumentName(voice);
      const ink = this.sectionColors.get(`trigger:${voice.scopeKey}`)?.css;
      if (ink) field.style.setProperty('--' + key, ink);
    }
    section.appendChild(field);
    let last;
    const refresh = () => {
      const a = this.store.getInstrumentVoice(tines.scopeKey);
      const b = this.store.getInstrumentVoice(air.scopeKey);
      if (a?.model !== 'kalimba' || b?.model !== 'aurora') return;
      const left = voiceValues(this.store, a, a.scopeKey);
      const right = voiceValues(this.store, b, b.scopeKey);
      const key = [slider.min, slider.max, slider.value, ...Object.values(left), ...Object.values(right)].join(',');
      if (last === key) return;
      low.textContent = slider.min;
      high.textContent = slider.max;
      const fraction = (slider.value - slider.min) / (slider.max - slider.min || 1);
      drawPrint(field, horizonPrint(fraction, left, right));
      last = key;
    };
    refresh();
    this._refreshers.push({ element: field, refresh });
  }

  /** A direct link reads from its variable. Unlink writes only this
   * setting, at the value it has when the button is pressed. */
  _createVoiceLink(voice, attribute, variable) {
    const row = document.createElement('div');
    row.className = 'voice-link';
    const label = document.createElement('span');
    label.textContent = attribute;
    const unlink = document.createElement('button');
    unlink.type = 'button';
    unlink.textContent = 'unlink';
    unlink.setAttribute('aria-label', `Unlink ${instrumentName(voice)} ${attribute} from ${variable}`);
    const number = document.createElement('span');
    number.className = 'linked-number';
    row.append(label, number, this._linkVariables(variable), unlink);

    // Track the destination's 0–100 value, even when the variable's
    // own range is narrower. There is still just one movable slider.
    const read = () => {
      const current = this.store.getComponent(voice.name);
      const ref = this._unwrap(current?.attributes?.[attribute]);
      if (current?.model !== voice.model || ref?.type !== 'variable_ref' || ref.value !== variable) return null;
      return voiceValues(this.store, current, voice.scopeKey)[attribute];
    };
    const refresh = () => {
      const value = read();
      if (value === null) return;
      number.textContent = value;
      row.style.setProperty('--linked-value', `${value}%`);
      unlink.title = `Keep ${attribute} at ${value} and stop following ${variable}`;
    };
    refresh();
    this._refreshers.push({ element: row, refresh });
    unlink.addEventListener('click', () => {
      const value = read();
      if (value === null || !this._updateTextFromUI('voice', voice.name, attribute, value)) return;
      this.onStructureChange?.();
      const id = this._controlId('voice', voice.name, attribute);
      document.getElementById(id)?.focus({ preventScroll: true });
    });
    this.onControl?.(row, label, null, { type: 'voice', name: voice.name, attribute });
    return row;
  }

  /** Redraw only when a setting changes, including through a variable. */
  _addVoicePrint(section, voice) {
    const element = document.createElement('div');
    element.className = 'voice-print';
    element.dataset.instrument = instrumentName(voice);
    section.appendChild(element);
    let last;
    const refresh = () => {
      const current = this.store.getComponent(voice.name);
      if (current?.model !== voice.model) return;
      const values = voiceValues(this.store, current, voice.scopeKey);
      const key = Object.values(values).join(',');
      if (key === last) return;
      drawPrint(element, voicePrint(voice.model, values));
      last = key;
    };
    refresh();
    this._refreshers.push({ element, refresh });
  }

  /**
   * Create a component section
   */
  _createComponentSection(component) {
    const schema = this.schemas.SchemaUtils.getComponentSchema(component.type, component.model);
    if (!schema) return null;
    const role = schema.role || 'source';
    const isVoice = component.type === 'voice';

    const section = document.createElement('div');
    section.className = `controls-section module-card module-${role}`;
    section.dataset.componentName = component.name;
    section.dataset.componentType = component.type;
    if (isVoice) {
      section.classList.add('module-voice');
      section.dataset.voiceModel = component.model;
      section.dataset.voiceScope = component.scopeKey;
      this._paint(section, `trigger:${component.scopeKey}`);
    } else {
      this._paint(section, `component:${component.name}`);
    }

    // Name first (big), kind after (small): "lead  oscillator"
    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = isVoice ? instrumentName(component) : component.name;
    const kindSpan = document.createElement('span');
    kindSpan.className = 'module-kind';
    kindSpan.textContent = isVoice && nameSpan.textContent !== component.model ? component.model : component.type;
    header.appendChild(nameSpan);
    header.appendChild(kindSpan);
    section.appendChild(header);

    if (isVoice) this._addVoicePrint(section, component);
    const groups = isVoice && component.model === 'wire' ? wireControlGroups(section) : null;

    // A voice always offers its four controls in model order. An omitted
    // setting shows its default and gets a text line only when moved.
    const names = isVoice ? Object.keys(schema.attributes) : shownAttributes(component.attributes, schema.attributes);
    for (const attrName of names) {
      const attrValue = component.attributes[attrName];
      const attrSchema = schema.attributes[attrName];
      if (!attrSchema) continue;
      const target = groups?.get(attrName) ?? section;
      const ref = this._unwrap(attrValue);
      if (isVoice && ref?.type === 'variable_ref' &&
          this._voiceLinks.get(ref.value)?.some(d => d.scopeKey === component.scopeKey && d.attribute === attrName)) {
        target.appendChild(this._createVoiceLink(component, attrName, ref.value));
        continue;
      }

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
        isVoice ? {
          resolve: () => {
            const current = this.store.getComponent(component.name);
            return current?.model === component.model ? voiceValues(this.store, current, component.scopeKey)[attrName] : attrSchema.default;
          },
        } : { inherit: this._inheritFor(attrSchema, attrName) }
      );

      if (control) {
        target.appendChild(control);
      }
    }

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

    // The instrument and its voice share a card. Explicit envelope
    // stages and any scoped processors follow the four voice settings.
    const voice = triggerType === 'instrument' && this.store.getInstrumentVoice(scopeKey);
    const section = voice ? this._createComponentSection(voice) : document.createElement('div');
    if (!voice) {
      section.className = 'controls-section trigger-section module-card module-trigger';
      section.dataset.sectionName = scopeKey;
      this._paint(section, `trigger:${scopeKey}`);

      const header = document.createElement('h2');
      const nameSpan = document.createElement('span');
      nameSpan.className = 'module-name';
      nameSpan.textContent = sectionTitle(scopeKey);
      header.appendChild(nameSpan);
      section.appendChild(header);
    }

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
    this._foldInheritedRows(section, `trigger:${scopeKey}`);

    // Show components in this trigger
    for (const [typeKey, instances] of Object.entries(trigger.components)) {
      for (const [name, component] of Object.entries(instances)) {
        if (component === voice) continue;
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

    // Resolve current value: an inherited attribute left unset shows the
    // value it takes (master's, or its unset level)
    const inheritedNow = (raw) => (opts.inherit && this._isUnset(raw) ? opts.inherit() : null);
    const resolve = opts.resolve || (raw => this._resolveDisplayValue(raw, attrSchema));
    const currentValue = inheritedNow(attrValue)?.value ?? resolve(attrValue);

    // Check if this attribute uses a variable (handle both old and new structure)
    const actualValue = this._unwrap(attrValue);
    const usesVariable = actualValue && typeof actualValue === 'object' && actualValue.type === 'variable_ref';

    // Where a value comes from when the text doesn't give a number (a
    // variable, a sum): its own line under the value, the names linked
    const source = document.createElement('span');
    source.className = 'slider-source';
    let lastSource;
    const showSource = (raw) => {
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
      if (text === lastSource) return;
      lastSource = text;
      source.replaceChildren(...(text ? [this._linkVariables(text)] : []));
      source.hidden = !text;
    };
    showSource(attrValue);

    // Create appropriate control based on attribute type
    let control;

    const controlId = this._controlId(ownerType, ownerName, attrName);
    label.htmlFor = controlId;
    const named = (el) => { if (opts.ariaLabel) el.setAttribute('aria-label', opts.ariaLabel); return el; };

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
      }
      // A value typed in the text that isn't a listed choice (a chord
      // written as intervals, `chord 0 4 7`) still shows as the choice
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
      };
      fill(currentValue);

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
            const v = inheritedNow(raw)?.value ?? resolve(raw);
            if (String(v) !== control.value) fill(v);
            showSource(raw);
          },
        });
      }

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

      const unit = this._unitFor(attrSchema);

      // Create value display
      const valueDisplay = document.createElement('span');
      valueDisplay.className = 'slider-value';

      const render = (raw, resolved) => {
        const actual = this._unwrap(raw);
        const shown = resolved !== null && resolved !== undefined ? resolved : (attrSchema.default ?? 0);
        // A number past the slider's end stretches the slider to reach it
        if (attrSchema.openAbove) control.max = Math.max(attrSchema.max ?? 100, Number(shown) || 0);
        control.value = shown;
        this._applySliderFill(control);
        const usesExpression = actual && typeof actual === 'object' && actual.type === 'expression';
        valueDisplay.textContent = this._formatValue(usesExpression ? expressionReadout(resolved) : shown, unit);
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
          valueDisplay.textContent = this._formatValue(value, unit);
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
            render(raw, inheritedNow(raw)?.value ?? resolve(raw));
          },
        });
      }

      // Double-click resets to the schema default
      if (!usesVariable && !usesExpression && attrSchema.default !== undefined) {
        container.addEventListener('dblclick', () => {
          control.value = attrSchema.default;
          valueDisplay.textContent = this._formatValue(attrSchema.default, unit);
          this._applySliderFill(control);
          onChange(attrSchema.default);
        });
        container.title = `double-click resets to ${attrSchema.default}`;
      }

      const head = document.createElement('div');
      head.className = 'control-head';
      head.appendChild(label);
      head.appendChild(valueDisplay);
      container.appendChild(head);
      container.appendChild(control);
      container.appendChild(source);
      if (attrSchema.canReference?.includes(AttributeType.VARIABLE_REF) && Number.isFinite(attrSchema.min)) {
        this.onControl?.(container, label, control, { type: ownerType, name: ownerName, attribute: attrName });
        if (usesExpression || usesVariable) {
          this.onLinkedSource?.(source, actualValue, { type: ownerType, name: ownerName, attribute: attrName });
        }
      }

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
      return window.updateTextFromUIChange(componentType, componentName, attributeName, value);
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
