import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, Decoration } from '@codemirror/view';

// Update alongside the panel after a parse. Slider edits only change
// values, so map the existing headings through them without re-dispatching.
export const setSectionColors = StateEffect.define();
export const sectionColorHighlight = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setSectionColors)) continue;
      const lines = [];
      for (const [line, ink] of effect.value) {
        if (line > tr.newDoc.lines) continue;
        const attributes = { class: 'section-heading', style: '--sec: ' + ink };
        lines.push(Decoration.line({ attributes }).range(tr.newDoc.line(line).from));
      }
      return Decoration.set(lines, true);
    }
    return marks.map(tr.changes);
  },
  provide: field => EditorView.decorations.from(field),
});
