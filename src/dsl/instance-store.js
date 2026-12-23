import { ExpressionEvaluator } from './expression.js';
/**
 * ============================================================================
 * INSTANCE STORE
 * ============================================================================
 *
 * Manages component instances, variables, and their scope hierarchies.
 * Provides methods for creating, updating, and querying instances.
 */

/**
 * Scope types
 */
const ScopeType = {
  GLOBAL: 'global',
  TRIGGER: 'trigger'  // For master, note, key
};

/**
 * Instance store - holds all component instances and variables
 */
// 'master' | 'play' | 'bass' -> itself; 'note_c4' -> 'note'; 'key_q' -> 'key'
function scopeTypeOf(scopeKey) {
  const i = scopeKey.indexOf('_');
  return i === -1 ? scopeKey : scopeKey.slice(0, i);
}

class InstanceStore {
  constructor() {
    this.reset();
  }

  /**
   * Reset the store to empty state
   */
  reset() {
    // Component instances organized by scope
    // Structure: { global: { oscillators: {...}, lfos: {...}, ... }, triggers: { master: {...}, note_c4: {...}, key_a: {...} } }
    this.components = {
      global: {
        oscillators: {},
        lfos: {},
        envelopes: {},
        filters: {},
        compressors: {}
      },
      triggers: {}
    };

    // Variables organized by scope
    // Structure: { global: { varName: value }, triggers: { master: { varName: value }, ... } }
    this.variables = {
      global: {},
      triggers: {}
    };

    // Name registry to ensure uniqueness
    // Maps name -> { scope, type, scopeKey }. A Map, so names such as
    // "constructor" or "toString" are ordinary names
    this.nameRegistry = new Map();

    // A modulation line under a (global) variable: name -> component_ref.
    // It moves every attribute that uses the variable.
    this.variableModulations = new Map();

    // An attribute that takes words, given by a variable of words (`mode
    // pattern`): 'owner|attribute' -> variable. The attribute holds the
    // word itself; the panel changes the variable instead.
    this.wordLinks = new Map();
  }

  setWordLink(ownerKey, attribute, variable) {
    this.wordLinks.set(`${ownerKey}|${attribute}`, variable);
  }

  /** The variable of words an attribute takes its value from, or null */
  wordLinkOf(ownerKey, attribute) {
    return this.wordLinks?.get(`${ownerKey}|${attribute}`) || null;
  }

  setVariableModulation(name, ref) {
    this.variableModulations.set(name, ref);
  }

  getVariableModulation(name) {
    return this.variableModulations.get(name) || null;
  }

  // ============================================================================
  // ACTION-BASED MODULATION SYSTEM
  // ============================================================================

  /**
   * Collect actions from a trigger scope
   * Returns an array of actions to be applied to a target (e.g., a note)
   *
   * Actions bubble up from nested layers:
   * - Top level: set attribute values (pitch, volume)
   * - Nested level: apply modulations (LFO, envelope)
   *
   * Example:
   * Key f
   *   pitch 0
   *     modulation vibrato
   *
   * Produces actions:
   * [
   *   { type: 'set_pitch', value: 0, unit: 'cents' },
   *   { type: 'apply_modulation', target: 'pitch', modulator: { type: 'component_ref', value: 'vibrato' } }
   * ]
   *
   * @param {string} scopeKey - Trigger scope key (e.g., 'key_f', 'note_c4')
   * @returns {Array} Array of actions
   */
  collectActions(scopeKey) {
    const actions = [];
    const trigger = this.components.triggers[scopeKey];

    if (!trigger || !trigger.attributes) {
      return actions;
    }


    // Iterate through all trigger attributes
    for (const [attrName, attrData] of Object.entries(trigger.attributes)) {
      const normalized = this._normalizeAttribute(attrData);

      // Handle pitch attribute
      if (attrName === 'pitch') {
        if (normalized.value !== null && normalized.value !== undefined) {
          actions.push({
            type: 'set_pitch',
            value: normalized.value,
            unit: 'cents'
          });
        }

        // Add modulation action if present
        if (normalized.modulation) {
          actions.push({
            type: 'apply_modulation',
            target: 'pitch',
            modulator: normalized.modulation
          });
        }
      }

      // Handle volume attribute
      else if (attrName === 'volume') {
        if (normalized.value !== null && normalized.value !== undefined) {
          actions.push({
            type: 'set_volume',
            value: normalized.value,
            unit: 'percentage'
          });
        }

        // Add modulation action if present
        if (normalized.modulation) {
          actions.push({
            type: 'apply_modulation',
            target: 'volume',
            modulator: normalized.modulation
          });
        }
      }

      // Future: Add support for other attributes as needed
    }

    return actions;
  }

  /**
   * Get the plural form of a component type for storage
   */
  _getComponentStorageKey(componentType) {
    const plurals = {
      oscillator: 'oscillators',
      sample: 'oscillators', // a recording sounds where the oscillators do
      lfo: 'lfos',
      envelope: 'envelopes',
      lowpass: 'filters',
      highpass: 'filters',
      bandpass: 'filters',
      notch: 'filters',
      compressor: 'compressors'
    };
    return plurals[componentType] || componentType + 's';
  }

  /**
   * Register a name in the global registry
   */
  _registerName(name, scope, type, scopeKey = null) {
    if (this.nameRegistry.has(name)) {
      return false;
    }
    this.nameRegistry.set(name, { scope, type, scopeKey });
    return true;
  }

  /**
   * Unregister a name from the global registry
   */
  _unregisterName(name) {
    this.nameRegistry.delete(name);
  }

  /**
   * Check if a name is registered
   */
  isNameRegistered(name) {
    return this.nameRegistry.has(name);
  }

  /**
   * Get registration info for a name
   */
  getNameInfo(name) {
    return this.nameRegistry.get(name) || null;
  }

  /**
   * Add a component instance
   * @param {string} componentType - Type of component (oscillator, lfo, etc.)
   * @param {string} name - Instance name
   * @param {string} scope - Scope type (global, master, note, key)
   * @param {string} scopeKey - Scope identifier (null for global, "master", "c4", "a", etc.)
   * @param {object} attributes - Attribute values
   * @returns {boolean} Success
   */
  addComponent(componentType, name, scope, scopeKey = null, attributes = {}) {
    // Register name
    if (!this._registerName(name, scope, componentType, scopeKey)) {
      return false;
    }

    const storageKey = this._getComponentStorageKey(componentType);

    if (scope === ScopeType.GLOBAL) {
      // Buckets are created on demand so new component types need no
      // hard-coded bucket list (the old fixed list silently broke 'noise')
      if (!this.components.global[storageKey]) {
        this.components.global[storageKey] = {};
      }
      this.components.global[storageKey][name] = {
        type: componentType,
        name,
        scope: ScopeType.GLOBAL,
        attributes: { ...attributes }
      };
    } else {
      // Trigger scope
      if (!this.components.triggers[scopeKey]) {
        this.components.triggers[scopeKey] = {
          type: scopeTypeOf(scopeKey),
          components: {},
          attributes: {},
          variableOverrides: {}
        };
      }
      const buckets = this.components.triggers[scopeKey].components;
      if (!buckets[storageKey]) {
        buckets[storageKey] = {};
      }
      buckets[storageKey][name] = {
        type: componentType,
        name,
        scope: ScopeType.TRIGGER,
        scopeKey,
        attributes: { ...attributes }
      };
    }

    return true;
  }

  /**
   * Get a component instance by name
   * @param {string} name - Instance name
   * @returns {object|null} Component instance or null
   */
  getComponent(name) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type === 'variable') return null;

    const storageKey = this._getComponentStorageKey(info.type);

    if (info.scope === ScopeType.GLOBAL) {
      return this.components.global[storageKey]?.[name] || null;
    } else {
      const trigger = this.components.triggers[info.scopeKey];
      return trigger?.components[storageKey]?.[name] || null;
    }
  }

  /**
   * Get all components of a type in a scope
   * @param {string} componentType - Type of component
   * @param {string} scope - Scope type
   * @param {string} scopeKey - Scope identifier (null for global)
   * @returns {object} Object with name -> instance mappings
   */
  getComponentsByType(componentType, scope = ScopeType.GLOBAL, scopeKey = null) {
    const storageKey = this._getComponentStorageKey(componentType);

    if (scope === ScopeType.GLOBAL) {
      return this.components.global[storageKey] || {};
    } else {
      const trigger = this.components.triggers[scopeKey];
      return trigger?.components[storageKey] || {};
    }
  }

  /**
   * Get all components in a scope (combines global + scope-specific)
   * @param {string} scope - Scope type (global, master, note, key)
   * @param {string} scopeKey - Scope identifier
   * @returns {object} Object with componentType -> { name -> instance }
   */
  getAllComponentsInScope(scope = ScopeType.GLOBAL, scopeKey = null) {
    if (scope === ScopeType.GLOBAL) {
      return this.components.global;
    }

    // For trigger scopes, combine global + trigger-specific (generic over
    // whatever buckets exist)
    const result = {};
    for (const [storageKey, instances] of Object.entries(this.components.global)) {
      result[storageKey] = { ...instances };
    }

    const trigger = this.components.triggers[scopeKey];
    if (trigger) {
      Object.keys(trigger.components).forEach(storageKey => {
        result[storageKey] = {
          ...result[storageKey],
          ...trigger.components[storageKey]
        };
      });
    }

    return result;
  }

  /**
   * Get ONLY the components declared inside a trigger scope (no global
   * merge) — e.g. per-voice processors declared under a note/key
   * @param {string} scopeKey - Trigger scope key
   * @returns {object} componentType-bucket -> { name -> instance }
   */
  getTriggerScopedComponents(scopeKey) {
    return this.components.triggers[scopeKey]?.components || {};
  }

  /**
   * Normalize an attribute value to support modulation
   * Converts both old format (plain value/ref) and new format ({ value, modulation })
   * @param {any} attrValue - Attribute value in any format
   * @returns {object} Normalized { value, modulation } object
   */
  _normalizeAttribute(attrValue) {
    // Already in new format with modulation support
    if (attrValue && typeof attrValue === 'object' &&
        (attrValue.hasOwnProperty('value') || attrValue.hasOwnProperty('modulation'))) {
      return {
        value: attrValue.value !== undefined ? attrValue.value : null,
        modulation: attrValue.modulation || null
      };
    }

    // Old format (plain value, variable_ref, component_ref, expression)
    return { value: attrValue, modulation: null };
  }

  /**
   * Update a component attribute
   * @param {string} name - Component name
   * @param {string} attributeName - Attribute to update
   * @param {any} value - New value
   * @returns {boolean} Success
   */
  updateComponentAttribute(name, attributeName, value) {
    const component = this.getComponent(name);
    if (!component) return false;

    // Get existing attribute (might have modulation)
    const existing = this._normalizeAttribute(component.attributes[attributeName]);

    // Update value, preserve modulation
    component.attributes[attributeName] = {
      value,
      modulation: existing.modulation
    };
    return true;
  }

  /**
   * Update a component attribute's modulation source
   * @param {string} name - Component name
   * @param {string} attributeName - Attribute to update
   * @param {object|string} modulationRef - Modulation reference (component_ref object or name string)
   * @returns {boolean} Success
   */
  updateComponentAttributeModulation(name, attributeName, modulationRef) {
    const component = this.getComponent(name);
    if (!component) return false;

    // Ensure attribute exists in new format
    const existing = this._normalizeAttribute(component.attributes[attributeName]);

    // Update modulation, preserve value
    component.attributes[attributeName] = {
      value: existing.value,
      modulation: modulationRef
    };
    return true;
  }

  /**
   * Get a component attribute with modulation support
   * @param {string} name - Component name
   * @param {string} attributeName - Attribute name
   * @returns {object} Normalized { value, modulation } object
   */
  getComponentAttribute(name, attributeName) {
    const component = this.getComponent(name);
    if (!component) return { value: null, modulation: null };

    return this._normalizeAttribute(component.attributes[attributeName]);
  }

  /**
   * Add a variable
   * @param {string} name - Variable name
   * @param {any} value - Variable value
   * @param {string} scope - Scope type
   * @param {string} scopeKey - Scope identifier (null for global)
   * @returns {boolean} Success
   */
  addVariable(name, value, scope = ScopeType.GLOBAL, scopeKey = null, min = null, max = null, lineNumber = null, choices = null) {
    // Check if variable already exists (during reparse)
    const existingInfo = this.nameRegistry.get(name);
    const isUpdate = existingInfo && existingInfo.type === 'variable' && existingInfo.scope === scope;

    // Register name (or update existing)
    if (!isUpdate && !this._registerName(name, scope, 'variable', scopeKey)) {
      return false;
    }

    // Store variable with metadata (value, min, max, lineNumber for UI grouping)
    // (choices: the words or preset numbers it steps through, or null)
    const variableData = { value, min, max, lineNumber, choices };

    if (scope === ScopeType.GLOBAL) {
      this.variables.global[name] = variableData;
    } else {
      if (!this.variables.triggers[scopeKey]) {
        this.variables.triggers[scopeKey] = {};
      }
      this.variables.triggers[scopeKey][name] = variableData;
    }

    return true;
  }

  /**
   * Set a variable override (for trigger scopes)
   * This doesn't create a new variable, just overrides an existing one in a scope
   * @param {string} name - Variable name
   * @param {any} value - Override value
   * @param {string} scopeKey - Trigger scope key
   */
  setVariableOverride(name, value, scopeKey) {
    // Ensure the trigger scope exists
    if (!this.components.triggers[scopeKey]) {
      this.components.triggers[scopeKey] = {
        type: scopeTypeOf(scopeKey),
        components: {
          oscillators: {},
          lfos: {},
          envelopes: {},
          filters: {},
          compressors: {}
        },
        attributes: {},
        variableOverrides: {}
      };
    }

    this.components.triggers[scopeKey].variableOverrides[name] = value;
  }

  /**
   * The pads and keys held now, in the order pressed (Nick, Dec 21):
   * while one is held, a variable its section sets is that value for
   * everything sounding, and lets go with it. Kept across re-parses: a
   * pad stays held while the text is edited.
   */
  setHeldScopes(scopes) {
    this._held = [...scopes];
  }

  /** The value a held pad or key gives the variable (the last pressed wins), else undefined */
  heldVariable(name) {
    const held = this._held || [];
    for (let i = held.length - 1; i >= 0; i--) {
      const trigger = this.components.triggers[held[i]];
      if (trigger?.variableOverrides?.hasOwnProperty(name)) return trigger.variableOverrides[name];
      const own = this.variables.triggers[held[i]];
      if (own?.hasOwnProperty(name)) return this._variableValue(own[name], held[i]);
    }
    return undefined;
  }

  /**
   * What a tap of this pad, key or button writes (Nick, Dec 22): `cycles
   * pattern` moves the variable to its next choice, wrapping round; `sets
   * pattern updown` gives it that value, and it stays. Returns
   * [{ name, value }], read from the document's values (not held ones).
   */
  tapWrites(scopeKey) {
    const attrs = this.components.triggers[scopeKey]?.attributes || {};
    const raw = (a) => {
      const v = attrs[a];
      if (!v || typeof v !== 'object') return null;
      return v.type === 'variable_ref' ? v : (v.value && typeof v.value === 'object' && v.value.type === 'variable_ref' ? v.value : null);
    };
    const writes = [];
    const cycles = raw('cycles');
    if (cycles) {
      const meta = this.getVariableMetadata(cycles.value);
      if (meta?.choices?.length) {
        const at = meta.choices.indexOf(meta.value);
        writes.push({ name: cycles.value, value: meta.choices[(at + 1) % meta.choices.length] });
      }
    }
    const sets = raw('sets');
    if (sets && sets.set !== undefined && this.getVariableMetadata(sets.value)) {
      writes.push({ name: sets.value, value: sets.set });
    }
    return writes;
  }

  /** Does this section set a variable of words? (Held, the text is re-read.) */
  holdsWords(scopeKey) {
    const own = this.components.triggers[scopeKey]?.variableOverrides || {};
    return Object.values(own).some(v => typeof v === 'string');
  }

  /** Does this section do something when tapped (cycles or sets)? */
  hasTaps(scopeKey) {
    const attrs = this.components.triggers[scopeKey]?.attributes || {};
    return !!(attrs.cycles || attrs.sets);
  }

  /** Does this section hold settings of its own (variables it sets, or components)? */
  holdsSettings(scopeKey) {
    const trigger = this.components.triggers[scopeKey];
    if (trigger && Object.keys(trigger.variableOverrides || {}).length) return true;
    if (Object.keys(this.variables.triggers[scopeKey] || {}).length) return true;
    return Object.values(this.getTriggerScopedComponents(scopeKey)).some(bucket => Object.keys(bucket || {}).length > 0);
  }

  /**
   * Resolve a variable value with scope chain
   * @param {string} name - Variable name
   * @param {string} scopeKey - Current scope key (null for global)
   * @returns {any|null} Resolved value or null
   */
  resolveVariable(name, scopeKey = null) {
    // Check for override in current scope first; a note with an octave
    // (note_c4) then looks in the section for every C (note_c)
    for (const scope of this._scopeChain(scopeKey)) {
      const trigger = this.components.triggers[scope];
      if (trigger?.variableOverrides?.hasOwnProperty(name)) {
        return trigger.variableOverrides[name];
      }
      // Check if variable is defined in this trigger scope
      if (this.variables.triggers[scope]?.hasOwnProperty(name)) {
        return this._variableValue(this.variables.triggers[scope][name], scopeKey);
      }
    }

    // Fall back to global scope
    if (this.variables.global.hasOwnProperty(name)) {
      return this._variableValue(this.variables.global[name], scopeKey);
    }

    return null;
  }

  /**
   * A variable's value. One made from others (`variable b = a * 2`) is
   * worked out now, so it follows them as they move (a knob, a held pad);
   * kept inside its own [min, max] when it has one.
   */
  _variableValue(varData, scopeKey) {
    if (!varData || typeof varData !== 'object') return varData;
    if (!varData.formula) return varData.value;
    this._evaluating ??= new Set();
    if (this._evaluating.has(varData) || this._evaluating.size > 16) return null; // a loop: the parser reports it
    this._evaluating.add(varData);
    try {
      const n = ExpressionEvaluator.evaluate(varData.formula, (v) => {
        const held = this.heldVariable(v);
        const r = held !== undefined ? held : this.resolveVariable(v, scopeKey);
        return r && typeof r === 'object' && 'value' in r ? r.value : r;
      });
      if (typeof n !== 'number' || !Number.isFinite(n)) return null;
      let value = n;
      if (typeof varData.min === 'number') value = Math.max(varData.min, value);
      if (typeof varData.max === 'number') value = Math.min(varData.max, value);
      return value;
    } finally {
      this._evaluating.delete(varData);
    }
  }

  /** A variable made from others: the formula it is worked out from */
  setVariableFormula(name, formula) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type !== 'variable') return;
    const data = info.scope === ScopeType.GLOBAL ? this.variables.global[name] : this.variables.triggers[info.scopeKey]?.[name];
    if (data && typeof data === 'object') data.formula = formula;
  }

  /**
   * The scopes a value is looked up in, nearest first (not global). A
   * note played while a key is held reads several sections, in the order
   * the engine puts them (engine.js reachOrder): their keys joined by "|",
   * as in "key_a|note_c4|note_c".
   */
  _scopeChain(scopeKey) {
    if (!scopeKey) return [];
    if (scopeKey.includes('|')) return scopeKey.split('|').filter(Boolean);
    const match = /^(note_[a-g]#?)-?\d+$/.exec(scopeKey);
    return match ? [scopeKey, match[1]] : [scopeKey];
  }

  /**
   * Get a variable (without scope resolution)
   * @param {string} name - Variable name
   * @returns {any|null} Variable value or null
   */
  getVariable(name) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type !== 'variable') return null;

    if (info.scope === ScopeType.GLOBAL) {
      const varData = this.variables.global[name];
      return typeof varData === 'object' ? varData.value : varData;
    } else {
      const varData = this.variables.triggers[info.scopeKey]?.[name];
      return varData ? (typeof varData === 'object' ? varData.value : varData) : null;
    }
  }

  /**
   * Get variable metadata (value, min, max)
   * @param {string} name - Variable name
   * @returns {object|null} { value, min, max } or null
   */
  getVariableMetadata(name) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type !== 'variable') return null;

    let varData;
    if (info.scope === ScopeType.GLOBAL) {
      varData = this.variables.global[name];
    } else {
      varData = this.variables.triggers[info.scopeKey]?.[name];
    }

    // Convert old format (plain value) to new format
    if (typeof varData !== 'object') {
      return { value: varData, min: null, max: null };
    }

    return varData;
  }

  /**
   * Set trigger attribute (for triggers like master that can have attributes)
   * @param {string} scopeKey - Trigger scope key
   * @param {string} attributeName - Attribute name
   * @param {any} value - Attribute value
   */
  setTriggerAttribute(scopeKey, attributeName, value) {
    if (!this.components.triggers[scopeKey]) {
      this.components.triggers[scopeKey] = {
        type: scopeTypeOf(scopeKey),
        components: {
          oscillators: {},
          lfos: {},
          envelopes: {},
          filters: {},
          compressors: {}
        },
        attributes: {},
        variableOverrides: {}
      };
    }

    // Get existing attribute (might have modulation)
    const existing = this._normalizeAttribute(this.components.triggers[scopeKey].attributes[attributeName]);

    // Update value, preserve modulation
    this.components.triggers[scopeKey].attributes[attributeName] = {
      value,
      modulation: existing.modulation
    };
  }

  /**
   * Set trigger attribute modulation
   * @param {string} scopeKey - Trigger scope key
   * @param {string} attributeName - Attribute name
   * @param {object|string} modulationRef - Modulation reference
   */
  setTriggerAttributeModulation(scopeKey, attributeName, modulationRef) {
    if (!this.components.triggers[scopeKey]) {
      this.components.triggers[scopeKey] = {
        type: scopeTypeOf(scopeKey),
        components: {
          oscillators: {},
          lfos: {},
          envelopes: {},
          filters: {},
          compressors: {}
        },
        attributes: {},
        variableOverrides: {}
      };
    }

    // Get existing attribute (might have value)
    const existing = this._normalizeAttribute(this.components.triggers[scopeKey].attributes[attributeName]);

    // Update modulation, preserve value
    this.components.triggers[scopeKey].attributes[attributeName] = {
      value: existing.value,
      modulation: modulationRef
    };
  }

  /**
   * Get trigger attribute
   * @param {string} scopeKey - Trigger scope key
   * @param {string} attributeName - Attribute name
   * @returns {any|null} Attribute value or null (backwards compatible - returns value only)
   */
  getTriggerAttribute(scopeKey, attributeName) {
    const attr = this.components.triggers[scopeKey]?.attributes[attributeName];
    if (!attr) return null;

    // For backwards compatibility, return just the value
    const normalized = this._normalizeAttribute(attr);
    return normalized.value;
  }

  /**
   * Get trigger attribute with modulation support
   * @param {string} scopeKey - Trigger scope key
   * @param {string} attributeName - Attribute name
   * @returns {object} Normalized { value, modulation } object
   */
  getTriggerAttributeWithModulation(scopeKey, attributeName) {
    const attr = this.components.triggers[scopeKey]?.attributes[attributeName];
    if (!attr) return { value: null, modulation: null };

    return this._normalizeAttribute(attr);
  }

  /**
   * Get all trigger attributes
   * @param {string} scopeKey - Trigger scope key
   * @returns {object} All attributes
   */
  getTriggerAttributes(scopeKey) {
    return this.components.triggers[scopeKey]?.attributes || {};
  }

  /**
   * Get all triggers of a type
   * @param {string} triggerType - Type (master, note, key)
   * @returns {array} Array of scope keys
   */
  getTriggersByType(triggerType) {
    return Object.keys(this.components.triggers).filter(key => {
      const trigger = this.components.triggers[key];
      return trigger.type === triggerType;
    });
  }

  /**
   * Remove a component
   * @param {string} name - Component name
   * @returns {boolean} Success
   */
  removeComponent(name) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type === 'variable') return false;

    const storageKey = this._getComponentStorageKey(info.type);

    if (info.scope === ScopeType.GLOBAL) {
      delete this.components.global[storageKey][name];
    } else {
      const trigger = this.components.triggers[info.scopeKey];
      if (trigger) {
        delete trigger.components[storageKey][name];
      }
    }

    this._unregisterName(name);
    return true;
  }

  /**
   * Remove a variable
   * @param {string} name - Variable name
   * @returns {boolean} Success
   */
  removeVariable(name) {
    const info = this.nameRegistry.get(name);
    if (!info || info.type !== 'variable') return false;

    if (info.scope === ScopeType.GLOBAL) {
      delete this.variables.global[name];
    } else {
      delete this.variables.triggers[info.scopeKey]?.[name];
    }

    this._unregisterName(name);
    return true;
  }
}

// Create global instance
const instanceStore = new InstanceStore();

export { ScopeType, InstanceStore, instanceStore };
