/**
 * Which `pad N` a note is, for the device it came from.
 *
 * Most controllers send pads as notes 36-51 on channel 10: pad 1 to 16.
 * Some don't (the EP-133 sends its pads on channel 1, notes 36-83), so:
 *   1. a drawing for the device whose pad controls name their number (`pad: 13`);
 *   2. pads learned in this browser for that device, numbered in the order learned;
 *   3. otherwise channel 10, notes 36-51.
 */
import { controlMatches, PAD_MAX } from './controllers/spec.js';

export const DEFAULT_PAD_CHANNEL = 10;
export const DEFAULT_FIRST_PAD_NOTE = 36;

/**
 * The pad number (1-PAD_MAX) for a note, or null when it isn't a pad.
 * `controller` is the matched drawing (or null), `learned` a list of
 * { channel, note } for this device, `channel` 1-16.
 */
export function padFor({ controller = null, learned = [], channel, note }) {
  const message = { type: 'note', number: note, channel };
  for (const k of controller?.controls || []) {
    if (k.kind === 'pad' && k.pad !== undefined && controlMatches(k, message)) return k.pad;
  }
  const at = learned.findIndex(p => p.note === note && (p.channel == null || p.channel === channel));
  if (at >= 0 && at < PAD_MAX) return at + 1;
  if (channel === DEFAULT_PAD_CHANNEL) {
    const pad = note - DEFAULT_FIRST_PAD_NOTE + 1;
    if (pad >= 1 && pad <= 16) return pad;
  }
  return null;
}

/** Add a learned pad (no repeats, at most PAD_MAX); returns the new list */
export function learnPad(learned = [], { channel, note }) {
  if (learned.some(p => p.note === note && p.channel === channel)) return learned;
  if (learned.length >= PAD_MAX) return learned;
  return [...learned, { channel, note }];
}
