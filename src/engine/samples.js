/**
 * Sounds people drop on the page, for `sample` components.
 *
 * The document is text, so a recording can't live in it. The text names
 * the file and a short fingerprint of its contents (`file bell.wav
 * #3f9a2c1e`); the recording itself is kept in this browser (IndexedDB),
 * for good, and decoded into memory when the page opens. The same sound
 * dropped anywhere has the same fingerprint, so a document finds it
 * wherever it was made. A share link carries the text only: whoever opens
 * it is told the sound isn't included, and hears it once they drop the
 * same file in. Nothing is uploaded anywhere.
 *
 * Recordings are kept mono, at 48 kHz, as both engines play them.
 */

/** A recording plays at its own speed on this note (its `root`, c4 unless set) */
export const SAMPLE_ROOT_HZ = 261.6255653005986;
/** The rate recordings are decoded to */
export const SAMPLE_RATE = 48000;

const AUDIO_EXTENSIONS = /\.(wav|wave|aif|aiff|mp3|m4a|aac|ogg|oga|opus|flac|webm|caf)$/i;
const DB_NAME = 'hotmix-samples';
const STORE = 'samples';

/** id -> { id, name, data: Float32Array (mono), rate } */
const decoded = new Map();
const listeners = new Set();

/** Whether a dropped file is a sound (rather than an instrument) */
export function isAudioFile(file) {
  if (!file) return false;
  return (file.type || '').startsWith('audio/') || AUDIO_EXTENSIONS.test(file.name || '');
}

/**
 * A `file` line's value, read: 'bell.wav #3f9a2c1e' -> { name: 'bell.wav',
 * id: '3f9a2c1e' }. A value with no fingerprint is looked up by name.
 */
export function parseFileValue(text) {
  if (typeof text !== 'string') return { name: '', id: null };
  const m = /^(.*?)\s*#([0-9a-f]{6,64})\s*$/i.exec(text.trim());
  if (m) return { name: m[1].trim(), id: m[2].toLowerCase() };
  return { name: text.trim(), id: null };
}

/** What a `file` line says for a recording */
export function fileValue(name, id) {
  return `${name} #${id}`;
}

/** A component name for a dropped file: 'Bell Hit 2.wav' -> 'bell_hit_2' */
export function sampleNameFor(fileName, taken = () => false) {
  let base = String(fileName || 'sample').replace(/\.[^.]+$/, '').toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'sample';
  if (/^\d/.test(base)) base = `s_${base}`;
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}_${n}`)) return `${base}_${n}`;
}

/** The document lines for a new sample component */
export function sampleBlock(name, fileName, id) {
  return [`sample ${name}`, `  file ${fileValue(fileName, id)}`, '  root c4', '  volume 70'];
}

/** The fingerprint of a file's bytes: 8 hex digits of its SHA-256 */
export async function fingerprint(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const hash = new Uint8Array(await subtle.digest('SHA-256', view));
    return [...hash.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // No subtle crypto (a page not served securely): FNV-1a, 32 bits
  let h = 0x811c9dc5;
  for (const b of view) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The recording a `file` value names, or null when this browser hasn't got it */
export function findSample(fileText) {
  const { name, id } = parseFileValue(fileText);
  if (id) return decoded.get(id) || null;
  if (!name) return null;
  for (const entry of decoded.values()) if (entry.name === name) return entry;
  return null;
}

/** Recordings this browser holds */
export function knownSamples() {
  return [...decoded.values()];
}

/**
 * The part of a recording between `start` and `end` (milliseconds; end
 * unset or past the end: to the end), as a Float32Array (a view, not a copy)
 */
export function sliceOf(entry, start = 0, end) {
  const n = entry.data.length;
  const from = Math.max(0, Math.min(n, Math.round((Number(start) || 0) / 1000 * entry.rate)));
  const to = Number.isFinite(end) && end > 0 ? Math.max(from, Math.min(n, Math.round(end / 1000 * entry.rate))) : n;
  return entry.data.subarray(from, to);
}

/** A recording held in memory (tests, and what decoding produces) */
export function addDecoded(id, name, data, rate = SAMPLE_RATE) {
  const entry = { id, name, data, rate };
  decoded.set(id, entry);
  for (const fn of listeners) fn(entry);
  return entry;
}

/** Forget every recording in memory (tests) */
export function clearDecoded() {
  decoded.clear();
}

/** Called with each recording as it becomes playable; returns an unsubscribe */
export function onSampleAdded(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Mix an AudioBuffer's channels down to one */
function monoOf(buffer) {
  const n = buffer.length;
  const out = new Float32Array(n);
  const channels = buffer.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += ch[i] / channels;
  }
  return out;
}

async function decode(bytes) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) throw new Error('this browser cannot decode audio');
  const ctx = new Offline(1, 1, SAMPLE_RATE);
  // decodeAudioData detaches its buffer: give it a copy
  const buffer = await ctx.decodeAudioData(bytes.slice(0));
  return monoOf(buffer);
}

// --- Kept in this browser -------------------------------------------------

function openDb() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('no IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function withStore(mode, run) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = run(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(result?.result ?? result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

/**
 * Keep a dropped sound file in this browser and make it playable.
 * Returns { id, name } (the fingerprint and file name the text will use).
 */
export async function importAudioFile(file) {
  const bytes = await file.arrayBuffer();
  const id = await fingerprint(bytes);
  const name = file.name || 'sample';
  const data = await decode(bytes);
  try {
    await withStore('readwrite', store => store.put({ id, name, bytes, added: Date.now() }));
  } catch (e) {
    // Private browsing and the like: it plays now, but won't be kept
  }
  addDecoded(id, name, data);
  return { id, name };
}

/** Load every sound this browser keeps (once, as the page opens) */
let restoring = null;
export function restoreSamples() {
  restoring ??= (async () => {
    let rows = [];
    try {
      rows = await withStore('readonly', store => store.getAll());
    } catch (e) {
      return;
    }
    for (const row of rows || []) {
      if (decoded.has(row.id)) continue;
      try {
        addDecoded(row.id, row.name, await decode(row.bytes));
      } catch (e) { /* a file the browser can no longer decode */ }
    }
  })();
  return restoring;
}

/**
 * `file` values in a document's text whose sound this browser hasn't got
 * (for telling whoever opens it). Reads `file` lines under `sample` blocks.
 */
export function missingSamples(docText) {
  const missing = [];
  let inSample = false;
  for (const line of String(docText || '').split('\n')) {
    if (/^\S/.test(line)) inSample = /^sample\s/.test(line);
    const m = inSample && /^\s+file\s+(.+?)\s*$/.exec(line.replace(/\s#(\s.*)?$/, ''));
    if (m && !findSample(m[1]) && !missing.includes(m[1])) missing.push(m[1]);
  }
  return missing;
}

/** Whether a document has any sample component */
export function usesSamples(docText) {
  return /^sample\s/m.test(String(docText || ''));
}
