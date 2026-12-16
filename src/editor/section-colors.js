/**
 * Section colours in the editor: each section's heading line carries its
 * colour (--sec), which style.css prints as a dot in the margin beside it.
 *
 * Colours come from the last parse; the app dispatches refreshSectionColors
 * after each one so the editor picks them up.
 */
import { StateEffect } from '@codemirror/state';
import { ViewPlugin, Decoration } from '@codemirror/view';
import { sectionKey } from '../ui/section-colors.js';

export const refreshSectionColors = StateEffect.define();

export function sectionColorHighlight(getParseResult, getColors) {
  const build = (view) => {
    const result = getParseResult();
    const colors = getColors();
    const marks = [];
    if (!result || !result.sourceMap) return Decoration.none;
    const lines = [...result.sourceMap.lines.entries()].sort((a, b) => a[0] - b[0]);
    for (const [lineNumber, node] of lines) {
      const key = sectionKey(node);
      const color = key && colors.get(key);
      if (!color || lineNumber > view.state.doc.lines) continue;
      const line = view.state.doc.line(lineNumber);
      marks.push(Decoration.line({
        attributes: { class: 'has-section-color', style: `--sec: ${color.css}` },
      }).range(line.from));
    }
    return Decoration.set(marks);
  };

  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(update) {
      const refreshed = update.transactions.some(tr => tr.effects.some(e => e.is(refreshSectionColors)));
      if (refreshed) this.decorations = build(update.view);
      else if (update.docChanged) this.decorations = this.decorations.map(update.changes);
    }
  }, { decorations: (plugin) => plugin.decorations });
}
