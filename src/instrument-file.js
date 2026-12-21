/**
 * Instruments as files: a `.mix` file is the document's plain text,
 * exactly what's in the editor, so it opens in any text editor too.
 */

export const MIX_FILE_EXTENSION = '.mix';
// Files saved before the rename; they still open
export const OLD_FILE_EXTENSION = '.clarity';

// Bigger than any instrument anyone writes by hand; past this it's not one
const MAX_BYTES = 2 * 1024 * 1024;

/** "my bells" → "my bells.mix"; no name → "untitled.mix". Characters file systems refuse become "-". */
export function fileNameFor(name) {
  const base = String(name || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').slice(0, 120);
  return `${base || 'untitled'}${MIX_FILE_EXTENSION}`;
}

/** "my bells.mix" → "my bells"; any other extension is dropped too */
export function nameFromFileName(fileName) {
  const base = String(fileName || '').replace(/\.[^./\\]*$/, '').trim();
  return base || null;
}

/**
 * The text of a dropped or chosen file: { text } or { error } (a message
 * for the top bar). Accepts any plain-text file; refuses binaries and
 * huge files.
 */
export async function readInstrumentFile(file) {
  if (!file) return { error: 'no file' };
  if (file.size > MAX_BYTES) return { error: `${file.name} is too big to be an instrument` };
  let text;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    return { error: `${file.name} isn't a text file` };
  }
  if (text.includes('\u0000')) return { error: `${file.name} isn't a text file` };
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return { error: `${file.name} is empty` };
  return { text };
}
