/**
 * Where a component dragged from the panel's tray (src/ui/tray.js) lands
 * in the document, and the change that writes it there. Pure functions of
 * the text, so they can be tested without an editor.
 *
 * A new block always goes between blocks, never inside one: the places it
 * can go are the start of each top-level block (a margin comment directly
 * above a section belongs to it) and the end of the document. Dropped on
 * master, a filter, compressor or effect is written as its own block below
 * master and named on master's matching line.
 */
import { TRIGGER_SCHEMAS, AttributeType } from '../dsl/schemas.js';

const isBlank = (line) => line.trim() === '';
const atMargin = (line) => !isBlank(line) && !/^[ \t]/.test(line);
const isMarginComment = (line) => atMargin(line) && line.trim().startsWith('#');

/**
 * Top-level blocks: [{ start, header, end }] as 0-based line indices.
 * `start` includes margin comments directly above the header; `end` is the
 * block's last line that isn't blank or a comment given to the next block.
 */
export function topBlocks(lines) {
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (!atMargin(lines[i]) || isMarginComment(lines[i])) continue;
    let start = i;
    while (start > 0 && isMarginComment(lines[start - 1])) start--;
    blocks.push({ start, header: i, end: i });
  }
  blocks.forEach((b, n) => {
    const limit = n + 1 < blocks.length ? blocks[n + 1].start : lines.length;
    for (let i = b.header + 1; i < limit; i++) {
      if (!isBlank(lines[i]) && !isMarginComment(lines[i])) b.end = i;
    }
  });
  return blocks;
}

/** Lines a new block can be inserted before (lines.length: the end) */
export function dropGaps(lines) {
  return [...topBlocks(lines).map(b => b.start), lines.length];
}

/**
 * Insert `block` (an array of lines) before line `at` (or at the end),
 * with one blank line either side. Returns { from, insert, caret }, the
 * caret at the end of the block's header.
 */
export function insertBlockAt(docText, at, block) {
  const lines = docText.split('\n');
  const text = block.join('\n');
  let from, insert;
  if (at >= lines.length || lines.slice(at).every(isBlank)) {
    // At the end, after the last text; trailing whitespace stays after it
    const trimmed = docText.replace(/\s+$/, '');
    from = trimmed.length;
    insert = (trimmed ? '\n\n' : '') + text + (docText.length === trimmed.length ? '\n' : '');
  } else {
    from = lines.slice(0, at).join('\n').length + (at > 0 ? 1 : 0);
    const blankBefore = at === 0 || isBlank(lines[at - 1]);
    insert = (blankBefore ? '' : '\n') + text + '\n\n';
  }
  const caret = from + insert.indexOf(block[0]) + block[0].length;
  return { from, insert, caret };
}

/** Master's setting that names a component of this type, or null */
export function masterSlot(type) {
  for (const [name, attr] of Object.entries(TRIGGER_SCHEMAS.master.attributes)) {
    if (attr.type === AttributeType.COMPONENT_REF && attr.acceptsComponents?.includes(type)) return name;
  }
  return null;
}

/** The master block, or null */
export function masterBlock(lines) {
  return topBlocks(lines).find(b => lines[b.header].trim().split(/\s+/)[0] === 'master') || null;
}

/**
 * Drop a new component on master: its block goes right after master, and
 * master's slot for it (filter, compressor or effect) names it. A filter or
 * an effect goes on after the ones already there, on a line of its own; a
 * compressor replaces the one its slot named before. Returns { changes, caret, slot, name }
 * for one transaction, or null when there is no master or no slot for
 * this kind.
 */
export function attachToMaster(docText, block, type) {
  const slot = masterSlot(type);
  const lines = docText.split('\n');
  const master = masterBlock(lines);
  if (!slot || !master) return null;
  const name = block[0].trim().split(/\s+/)[1];
  const offset = (i) => lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);

  let existing = -1;
  for (let i = master.header + 1; i <= master.end; i++) {
    if (/^[ \t]/.test(lines[i]) && lines[i].trim().split(/\s+/)[0] === slot) existing = i;
  }
  let slotChange;
  if (existing >= 0 && TRIGGER_SCHEMAS.master.attributes[slot].list) {
    const line = lines[existing];
    const pad = line.match(/^[ \t]*/)[0];
    slotChange = { from: offset(existing) + line.length, insert: `\n${pad}${slot} ${name}` };
  } else if (existing >= 0) {
    const line = lines[existing];
    const pad = line.match(/^[ \t]*/)[0];
    const comment = line.match(/\s+#.*$/)?.[0] ?? '';
    slotChange = { from: offset(existing), to: offset(existing) + line.length, insert: `${pad}${slot} ${name}${comment}` };
  } else {
    // A new line at the end of master, indented like its other settings
    const sample = lines.slice(master.header + 1, master.end + 1).find(l => /^[ \t]+\S/.test(l));
    const pad = sample ? sample.match(/^[ \t]*/)[0] : '  ';
    slotChange = { from: offset(master.end) + lines[master.end].length, insert: `\n${pad}${slot} ${name}` };
  }

  // The block itself: before the block after master, or at the end
  const next = topBlocks(lines).find(b => b.start > master.end);
  const placed = insertBlockAt(docText, next ? next.start : lines.length, block);
  // (both changes are against the original text; the slot line comes first)
  const grown = slotChange.insert.length - ((slotChange.to ?? slotChange.from) - slotChange.from);
  return {
    changes: [slotChange, { from: placed.from, insert: placed.insert }],
    caret: placed.caret + grown,
    slot,
    name,
  };
}
