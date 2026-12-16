import { AttributeType, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils } from '../dsl/schemas.js';
import { instanceStore } from '../dsl/instance-store.js';
import { ExpressionEvaluator } from '../dsl/expression.js';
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
  generateUI(container) {
    // Clear container
    container.innerHTML = '';

    // Unnamed sections: master, then play and bass
    for (const type of ['master', 'play', 'bass']) this._generateMasterSection(container, type);

    // Generate global components
    this._generateGlobalComponents(container);

    // Generate variables section (if any)
    this._generateVariablesSection(container);

    // Generate note-specific sections
    this._generateNoteScopes(container);

    // Named play sections, then key- and pad-specific sections
    this._generateKeyScopes(container, 'play');
    this._generateKeyScopes(container);
    this._generateKeyScopes(container, 'pad');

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

    if (!context) {
      // No context - leave blank
      return;
    }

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
      if (['master', 'play', 'bass'].includes(context.triggerType) && !context.name) {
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

    console.log(`_generateSingleVariable called for ${varName}, group:`, variableGroup);

    if (variableGroup.length > 1) {
      // Show the entire group
      console.log(`Showing group of ${variableGroup.length} variables`);
      const group = variableGroup.map(name => {
        const metadata = this.store.getVariableMetadata(name);
        return { name, ...metadata };
      });
      this._generateVariableGroup(container, group);
    } else {
      // Show just this variable
      console.log(`Showing single variable ${varName}`);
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
    const min = parseFloat(slider.min) || 0;
    const max = parseFloat(slider.max) || 100;
    const value = parseFloat(slider.value) || 0;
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

    const controlContainer = document.createElement('div');
    controlContainer.className = 'slider-container';

    const label = document.createElement('label');
    label.textContent = varName;

    // Create slider
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.value = value;

    // Use custom range if specified, otherwise auto-detect
    if (min !== null && max !== null) {
      slider.min = min;
      slider.max = max;
      // Auto-detect step based on range
      const range = max - min;
      if (range <= 1) {
        slider.step = 0.01;
      } else if (range <= 20) {
        slider.step = 0.1;
      } else {
        slider.step = 1;
      }
    } else {
      // Auto-detect sensible range based on current value
      if (value <= 1) {
        slider.min = 0;
        slider.max = 1;
        slider.step = 0.01;
      } else if (value <= 10) {
        slider.min = 0;
        slider.max = 20;
        slider.step = 0.1;
      } else if (value <= 100) {
        slider.min = 0;
        slider.max = 200;
        slider.step = 1;
      } else {
        slider.min = 0;
        slider.max = value * 2;
        slider.step = Math.max(1, Math.floor(value / 100));
      }
    }

    const sliderId = this._controlId('variable', varName, 'value');
    slider.id = sliderId;
    label.htmlFor = sliderId;
    this._applySliderFill(slider);

    // Create value display
    const valueDisplay = document.createElement('span');
    valueDisplay.className = 'slider-value';
    valueDisplay.textContent = value;

    slider.addEventListener('input', () => {
      if (!this.isUpdatingFromText) {
        const newValue = parseFloat(slider.value);
        // Update value display
        valueDisplay.textContent = newValue;
        this._applySliderFill(slider);
        // Update just the value, preserve min/max
        this.store.variables.global[varName].value = newValue;
        this._updateTextFromUI('variable', varName, '', newValue);
      }
    });

    const head = document.createElement('div');
    head.className = 'control-head';
    head.appendChild(label);
    head.appendChild(valueDisplay);
    controlContainer.appendChild(head);
    controlContainer.appendChild(slider);
    section.appendChild(controlContainer);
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
    for (const [attrName, attrValue] of Object.entries(masterAttrs)) {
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
        }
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

    if (Object.keys(globalVars).length === 0) return;

    // Convert to array with metadata and sort by line number
    const varArray = Object.entries(globalVars).map(([name, varData]) => {
      const metadata = typeof varData === 'object' ? varData : { value: varData, min: null, max: null, lineNumber: null };
      return { name, ...metadata };
    });

    console.log('Variables before sorting:', varArray);

    // Sort by line number (variables without line numbers go to end)
    varArray.sort((a, b) => {
      if (a.lineNumber === null) return 1;
      if (b.lineNumber === null) return -1;
      return a.lineNumber - b.lineNumber;
    });

    console.log('Variables after sorting:', varArray);

    // Group consecutive variables (line numbers differ by 1)
    const groups = [];
    let currentGroup = [];
    let lastLineNumber = null;

    for (const varItem of varArray) {
      if (lastLineNumber === null || varItem.lineNumber === lastLineNumber + 1) {
        // Continue current group
        currentGroup.push(varItem);
        console.log(`Adding ${varItem.name} to current group (line ${varItem.lineNumber})`);
      } else {
        // Start new group
        if (currentGroup.length > 0) {
          groups.push(currentGroup);
          console.log(`Starting new group. Previous group had ${currentGroup.length} variables`);
        }
        currentGroup = [varItem];
        console.log(`New group started with ${varItem.name} (line ${varItem.lineNumber})`);
      }
      lastLineNumber = varItem.lineNumber;
    }

    // Add final group
    if (currentGroup.length > 0) {
      groups.push(currentGroup);
    }

    console.log(`Total groups: ${groups.length}`, groups);

    // Create a section for each group
    for (const group of groups) {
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

    // Create slider
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = sliderId;
    slider.value = value;

    // Use custom range if specified, otherwise auto-detect
    if (min !== null && max !== null) {
      slider.min = min;
      slider.max = max;
      // Auto-detect step based on range
      const range = max - min;
      if (range <= 1) {
        slider.step = 0.01;
      } else if (range <= 20) {
        slider.step = 0.1;
      } else {
        slider.step = 1;
      }
    } else {
      // Auto-detect sensible range based on current value
      if (value <= 1) {
        slider.min = 0;
        slider.max = 1;
        slider.step = 0.01;
      } else if (value <= 10) {
        slider.min = 0;
        slider.max = 20;
        slider.step = 0.1;
      } else if (value <= 100) {
        slider.min = 0;
        slider.max = 200;
        slider.step = 1;
      } else {
        slider.min = 0;
        slider.max = value * 2;
        slider.step = Math.max(1, Math.floor(value / 100));
      }
    }

    this._applySliderFill(slider);

    // Create value display
    const valueDisplay = document.createElement('span');
    valueDisplay.className = 'slider-value';
    valueDisplay.textContent = value;

    slider.addEventListener('input', () => {
      if (!this.isUpdatingFromText) {
        const newValue = parseFloat(slider.value);
        // Update value display
        valueDisplay.textContent = newValue;
        this._applySliderFill(slider);
        // Update just the value, preserve min/max
        if (typeof this.store.variables.global[name] === 'object') {
          this.store.variables.global[name].value = newValue;
        } else {
          this.store.variables.global[name] = newValue;
        }
        this._updateTextFromUI('variable', name, '', newValue);
      }
    });

    const head = document.createElement('div');
    head.className = 'control-head';
    head.appendChild(label);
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

    for (const scopeKey of keyTriggers) {
      if (scopeKey === type) continue; // the unnamed section has its own place
      const section = this._createTriggerSection(scopeKey, type);
      if (section) {
        container.appendChild(section);
      }
    }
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

    // Create controls ONLY for attributes that exist in the component
    for (const [attrName, attrValue] of Object.entries(component.attributes)) {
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
        }
      );

      if (control) {
        section.appendChild(control);
      }
    }

    return section;
  }

  /**
   * Create a trigger section
   */
  _createTriggerSection(scopeKey, triggerType) {
    const trigger = this.store.components.triggers[scopeKey];
    if (!trigger) return null;

    const section = document.createElement('div');
    section.className = 'controls-section trigger-section module-card module-trigger';
    this._paint(section, `trigger:${scopeKey}`);

    const header = document.createElement('h2');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'module-name';
    nameSpan.textContent = scopeKey;
    header.appendChild(nameSpan);
    section.appendChild(header);

    // Get trigger schema
    const triggerSchema = this.schemas.SchemaUtils.getTriggerSchema(triggerType);

    // Show trigger attributes if any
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
          this._updateTextFromUI(triggerType, scopeKey.replace(`${triggerType}_`, ''), attrName, value);
        }
      );

      if (control) {
        section.appendChild(control);
      }
    }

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
   * Create an attribute control
   */
  _createAttributeControl(attrName, attrValue, attrSchema, ownerType, ownerName, onChange) {
    const container = document.createElement('div');
    container.className = 'slider-container';

    const label = document.createElement('label');
    label.textContent = attrSchema.ui?.label || attrName;

    // Resolve current value
    let currentValue = this._resolveDisplayValue(attrValue, attrSchema);

    // Check if this attribute uses a variable (handle both old and new structure)
    let actualValue = attrValue;
    if (attrValue && typeof attrValue === 'object' && attrValue.hasOwnProperty('value')) {
      actualValue = attrValue.value;
    }
    const usesVariable = actualValue && typeof actualValue === 'object' && actualValue.type === 'variable_ref';

    // Debug logging
    // console.log('Creating control for', attrName, '- attrValue:', attrValue, 'usesVariable:', usesVariable, 'currentValue:', currentValue);

    if (usesVariable) {
      label.append(' (', this._linkVariables(actualValue.value), ')');
    }

    // Create appropriate control based on attribute type
    let control;

    const controlId = this._controlId(ownerType, ownerName, attrName);
    label.htmlFor = controlId;

    if (attrSchema.type === this.schemas.AttributeType.ENUM) {
      // Dropdown
      control = document.createElement('select');
      control.id = controlId;
      let values = attrSchema.values;
      if (attrSchema.ui && attrSchema.ui.options === 'plays') {
        // An oscillator's play: main, or any named play section
        const named = this.store.getTriggersByType('play')
          .filter(k => k !== 'play').map(k => k.slice('play_'.length));
        values = [...new Set(['main', ...named, ...(currentValue ? [String(currentValue)] : [])])];
      }
      for (const value of values) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        if (value === currentValue) option.selected = true;
        control.appendChild(option);
      }

      control.addEventListener('change', () => {
        if (!this.isUpdatingFromText) {
          onChange(control.value);
        }
      });

    } else if (attrSchema.type === this.schemas.AttributeType.COMPONENT_REF) {
      // Component reference dropdown
      control = document.createElement('select');
      control.id = controlId;

      const noneOption = document.createElement('option');
      noneOption.value = '';
      noneOption.textContent = '(none)';
      control.appendChild(noneOption);

      // Get available components of the right type
      const acceptedTypes = attrSchema.acceptsComponents || [];
      for (const compType of acceptedTypes) {
        const instances = this.store.getComponentsByType(compType, 'global');
        for (const name of Object.keys(instances)) {
          const option = document.createElement('option');
          option.value = name;
          option.textContent = name;
          if (attrValue && attrValue.value === name) option.selected = true;
          control.appendChild(option);
        }
      }

      control.addEventListener('change', () => {
        if (!this.isUpdatingFromText) {
          if (control.value === '') {
            onChange(null);
          } else {
            onChange({ type: 'component_ref', value: control.value });
          }
        }
      });

    } else {
      // Number slider
      control = document.createElement('input');
      control.type = 'range';
      control.id = controlId;
      control.min = attrSchema.min || 0;
      control.max = attrSchema.max || 100;
      control.step = attrSchema.step || 1;
      control.value = currentValue !== null ? currentValue : (attrSchema.default || 0);
      this._applySliderFill(control);

      const unit = this._unitFor(attrSchema);

      // Create value display
      const valueDisplay = document.createElement('span');
      valueDisplay.className = 'slider-value';

      // Check if this attribute uses an expression or variable
      const usesExpression = actualValue && typeof actualValue === 'object' && actualValue.type === 'expression';
      if (usesExpression) {
        valueDisplay.append(`${this._formatValue(currentValue, unit)} (`, this._linkVariables(actualValue.value), ')');
      } else {
        valueDisplay.textContent = this._formatValue(
          currentValue !== null ? currentValue : (attrSchema.default || 0), unit);
      }

      if (usesVariable || usesExpression) {
        control.disabled = true;
      }

      control.addEventListener('input', () => {
        if (!this.isUpdatingFromText) {
          const value = parseFloat(control.value);
          valueDisplay.textContent = this._formatValue(value, unit);
          this._applySliderFill(control);
          onChange(value);
        }
      });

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

      return container;
    }

    container.appendChild(label);
    container.appendChild(control);

    return container;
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

      try {
        const result = ExpressionEvaluator.evaluate(attrValue.value, variableResolver);
        return result !== null ? result : attrSchema.default;
      } catch (error) {
        console.error('Error evaluating expression for display:', attrValue.value, error);
        return attrSchema.default;
      }
    }

    return attrValue;
  }

  /**
   * Update text document from UI changes
   * This is a placeholder - will need to implement reverse generation
   */
  _updateTextFromUI(componentType, componentName, attributeName, value) {
    // Call bridge function in script.js to update text document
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

  console.log('UI generator initialized');
}

export { UIGenerator, uiGenerator, initializeUIGenerator };
