import { ExpressionEvaluator } from '../dsl/expression.js';

export const instrumentName = voice => voice.scopeKey.slice('instrument_'.length);

/** The controls each variable actually drives, in document order. */
export function voiceDestinations(store) {
  const links = new Map();
  for (const scopeKey of store.getTriggersByType('instrument')) {
    const voice = store.getInstrumentVoice(scopeKey);
    if (!voice) continue;
    const overrides = store.components.triggers[scopeKey].variableOverrides;
    for (const [attribute, { value }] of Object.entries(voice.attributes)) {
      const names = value?.type === 'variable_ref' ? [value.value]
        : value?.type === 'expression' ? ExpressionEvaluator.check(value.value).variables : [];
      for (const name of names) {
        if (Object.hasOwn(overrides, name) || !store.getVariableMetadata(name)) continue;
        if (!links.has(name)) links.set(name, []);
        links.get(name).push({ scopeKey, instrument: instrumentName(voice), attribute });
      }
    }
  }
  return links;
}

/**
 * Daybreak portraits: a small print of the current settings. The only
 * interpolated data are the engine's four bounded numeric controls. No
 * timer, audio analyser or frame loop; the print changes on edits alone.
 */
export function voicePrint(model, values) {
  const paint = 'var(--spot, var(--accent))';
  const paper = 'var(--bg-deep)';
  let shapes = '';
  if (model === 'kalimba') {
    const { mallet, ripple, linger, sink } = values;
    // Mallet lights the tines outwards. Linger stretches the centre ones,
    // ripple offsets their ends and sink lowers the bridge.
    for (let k = -7; k <= 7; k++) {
      const x = 144 + 18 * k;
      const weight = 1 - Math.abs(k) / 7;
      const bottom = 54 + (19 + linger * .29) * weight + 5 * Math.sin(k * .8) * ripple / 100;
      const y = 16 - weight * 9;
      const fill = Math.abs(k) <= Math.round(mallet * .07) ? paint : paper;
      shapes += `<rect x="${x - 6}" y="${y}" width="12" height="${bottom - y}" rx="6" fill="${fill}"/>
        <path d="M${x - 4} ${bottom - 9}h8"/>`;
    }
    shapes += `<path d="M2 ${23 + sink * .1}h284m-284 7h284" stroke-width="2"/>`;
  } else if (model === 'aurora') {
    const { glow, halo, drift, surge } = values;
    // Glow lifts the silhouette, halo separates its contours, and
    // drift and surge shift and deepen the folds.
    for (let i = 0; i < 12; i++) {
      const phase = drift * .048 + i * (.11 + halo * .002);
      const height = (42 + glow * .51) * (1 - i * (.033 + halo * .00028));
      let d = 'M2 92';
      for (let j = 1; j <= 64; j++) {
        const t = j / 64;
        const fold = .77 + (.1 + surge * .0013) * Math.sin(t * 9 + phase);
        const y = 92 - height * fold * Math.sin(Math.PI * t);
        d += `L${2 + 284 * t} ${y.toFixed(1)}`;
      }
      shapes += `<path d="${d}Z" fill="${i === 11 ? paint : paper}"/>`;
    }
  }
  return `<svg aria-hidden="true" viewBox="0 0 288 104" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round">${shapes}</svg>`;
}
