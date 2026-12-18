// Only the headings, short paragraphs and complete scores in docs/guide.md.
// Each score remains a single string for display, copying and the editor.
export function readGuide(source) {
  const [heading, ...sections] = source.replace(/\r\n/g, '\n').trim().split(/^## /m);
  const chapters = sections.map(section => {
    const [title, ...body] = section.trim().split('\n');
    const blocks = [];
    for (const [index, part] of body.join('\n').split(/^```(?:clarity)?$/m).entries()) {
      if (index % 2) {
        blocks.push({ type: 'score', text: part.trim() });
        continue;
      }
      for (const paragraph of part.trim().split(/\n\n+/).filter(Boolean)) {
        if (paragraph.startsWith('### ')) blocks.push({ type: 'h3', text: paragraph.slice(4) });
        else if (paragraph.startsWith('> ')) blocks.push({ type: 'exercise', text: paragraph.slice(2) });
        else blocks.push({ type: 'p', text: paragraph });
      }
    }
    return { title, blocks };
  });
  return { title: heading.trim().slice(2), chapters };
}
