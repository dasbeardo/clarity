// Nick's Spray palette in document order. Keep the track order independent
// of the number of components and of where the score sits in the document.
const colors = ['yellow', 'blue', 'green', 'red', 'pink', 'orange'];
export const sectionInk = i => `var(--spray-${colors[i % colors.length]})`;

export function sectionColors({ sourceMap, loop }) {
  const cards = new Map();
  const headings = new Map();
  const tracks = loop?.tracks ?? [];
  for (const [index, track] of tracks.entries()) {
    const ink = sectionInk(index);
    headings.set(track.line, ink);
    // If two parts share an instrument, its card follows the first part.
    const key = 'trigger:instrument_' + track.instrument;
    if (track.instrument && !cards.has(key)) cards.set(key, ink);
  }
  let next = 0;
  for (const [line, node] of sourceMap.lines) {
    if (node.kind === 'song' && node.attribute === 'song') headings.set(line, 'var(--spray-pink)');
    if (node.kind === 'loop' && node.attribute === 'loop') headings.set(line, 'var(--spray-orange)');
    if (node.kind !== 'trigger' && node.kind !== 'component') continue;
    const key = node.kind === 'trigger' ? 'trigger:' + node.scopeKey : 'component:' + node.name;
    if (!cards.has(key)) cards.set(key, sectionInk(next++));
    headings.set(line, cards.get(key));
  }
  return { cards, headings };
}
