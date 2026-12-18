/**
 * Share links: the whole instrument travels in the URL fragment, no
 * backend. `#doc=z.<base64url of deflate-raw>` is compressed, so a long
 * instrument still makes a link chat apps don't cut off; the older
 * `#doc=<base64>` links still open.
 */

const COMPRESSED = 'z.';

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBytes(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

const canCompress = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** The fragment payload for a document (what follows `#doc=`) */
export async function encodeShare(text) {
  const bytes = new TextEncoder().encode(text);
  if (!canCompress()) return bytesToBase64Url(bytes);
  try {
    return COMPRESSED + bytesToBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
  } catch {
    // Some browsers provide streams but don't support raw deflate.
    return bytesToBase64Url(bytes);
  }
}

/** The document in a payload; throws if it can't be read (cut off, mangled) */
export async function decodeShare(payload) {
  let text = String(payload);
  try { text = decodeURIComponent(text); } catch (e) { /* already plain */ }
  const fatal = new TextDecoder('utf-8', { fatal: true });
  if (text.startsWith(COMPRESSED)) {
    if (!canCompress()) throw new Error('This browser cannot open compressed links');
    return fatal.decode(await pipe(base64ToBytes(text.slice(COMPRESSED.length)), new DecompressionStream('deflate-raw')));
  }
  return fatal.decode(base64ToBytes(text));
}

/** A preview may suggest a starter for a new browser. Only an explicit
 * link may open one over an existing document, even an empty draft. */
export function starterName(hash, saved, preview) {
  if (hash.startsWith('#starter=')) return new URLSearchParams(hash.slice(1)).get('starter');
  if (!hash && saved === null) return preview;
}

/** The `#doc=` payload in a location hash, or null if there is none */
export function sharePayload(hash) {
  const match = /^#doc=(.*)$/s.exec(hash || '');
  return match ? match[1] : null;
}
