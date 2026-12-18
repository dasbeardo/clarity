import { ExpressionEvaluator } from '../dsl/expression.js';
import { COMPONENT_SCHEMAS, TRIGGER_SCHEMAS } from '../dsl/schemas.js';
import { sectionTitle } from './panel-layout.js';
import { sectionKey } from './section-colors.js';

/** Ordinary sliders driven by a variable. Voice settings have their own panel. */
export function settingDestinations(store) {
  const links = new Map();

  function collect(owner, schema, scopeKey, destination) {
    const overrides = store.components.triggers[scopeKey]?.variableOverrides || {};
    for (const [attribute, { value }] of Object.entries(owner.attributes)) {
      if (schema?.attributes[attribute]?.ui?.control !== 'slider') continue;
      const names = value?.type === 'variable_ref' ? [value.value]
        : value?.type === 'expression' ? ExpressionEvaluator.check(value.value).variables : [];
      for (const name of names) {
        if (Object.hasOwn(overrides, name) || store.resolveVariable(name, scopeKey) == null) continue;
        if (!links.has(name)) links.set(name, []);
        links.get(name).push({ ...destination, attribute });
      }
    }
  }

  function components(buckets) {
    for (const instances of Object.values(buckets)) {
      for (const component of Object.values(instances)) {
        const { type, name, scopeKey } = component;
        if (type === 'voice') continue;
        collect(component, COMPONENT_SCHEMAS[type], scopeKey, {
          instrument: name, type, name, colorKey: sectionKey({ kind: 'component', name }),
        });
      }
    }
  }

  components(store.components.global);
  for (const [scopeKey, trigger] of Object.entries(store.components.triggers)) {
    const { type } = trigger;
    const name = scopeKey.slice(type.length + 1);
    collect(trigger, TRIGGER_SCHEMAS[type], scopeKey, {
      instrument: type === 'instrument' ? name : sectionTitle(scopeKey),
      type, name, colorKey: sectionKey({ kind: 'trigger', scopeKey }),
    });
    components(trigger.components);
  }
  return links;
}
