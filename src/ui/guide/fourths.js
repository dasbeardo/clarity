import { padName } from '../fourths.js';

// Only the lowest two rows are needed. Identify a pad by position because
// two pitches occur on both rows. D major keeps F♯ beside D on the lower row.
export const shapes = [
  { name: 'C major', pads: [7, 11, 2] },
  { name: 'C minor', pads: [7, 10, 2] },
  { name: 'D major', pads: [9, 13, 4] },
];
export const rowNotes = Array.from({ length: 14 }, (_, i) => padName((i < 7 ? 53 : 48) + i % 7));

// A silent fingering chart. No key handlers, engine or document writes.
export function drawFourths() {
  const figure = document.createElement('figure');
  figure.className = 'guide-fourths';
  const caption = document.createElement('figcaption');
  caption.textContent = 'Bottom two rows · starting at C3';
  const diagram = document.createElement('div');
  diagram.setAttribute('aria-hidden', 'true');
  const pads = rowNotes.map(name => {
    const pad = document.createElement('span');
    pad.textContent = name;
    diagram.append(pad);
    return pad;
  });
  const choices = document.createElement('div');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'Show a chord shape');
  const notes = document.createElement('output');
  const buttons = shapes.map(shape => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = shape.name;
    button.addEventListener('click', () => show(shape));
    choices.append(button);
    return button;
  });

  function show(shape) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', shapes[i] === shape));
    pads.forEach((pad, i) => pad.toggleAttribute('data-held', shape.pads.includes(i)));
    notes.textContent = shape.pads.map(i => rowNotes[i]).join('  ·  ');
  }

  show(shapes[0]);
  figure.append(caption, diagram, choices, notes);
  return figure;
}
