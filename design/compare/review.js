import { topics } from './topics.js';

export const order = Object.keys(topics);
export const storageKey = 'clarity.compare.57c0094-39b6dac-119b4da.v1';
export const empty = () => ({ picks: {}, notes: {} });

function valid(key, n) {
  return Number.isInteger(n) && n >= 0 && n < topics[key].pick.length;
}

export function readReview(value) {
  const result = empty();
  let parsed;
  try { parsed = JSON.parse(value); } catch { return result; }
  for (const key of order) {
    const pick = parsed?.picks?.[key], note = parsed?.notes?.[key];
    if (valid(key, pick)) result.picks[key] = pick;
    if (typeof note === 'string') result.notes[key] = note.slice(0, 1200);
  }
  return result;
}

// URL fragments carry choices only. A received set never writes into your review.
export function route(key, picks) {
  const marks = order.map(k => valid(k, picks?.[k]) ? picks[k] + 1 : 0).join('');
  return '#' + key + (picks ? '~1.' + marks : '');
}
export function parseRoute(hash) {
  const [first, token, ...extra] = hash.slice(1).split('~');
  const key = order.includes(first) ? first : order[0];
  if (token == null) return { key };
  const marks = token.slice(2);
  if (extra.length || !token.startsWith('1.') || marks.length !== order.length ||
      [...marks].some((m, i) => m !== '0' && (!/^[1-9]$/.test(m) || !valid(order[i], Number(m) - 1)))) {
    return { key, invalid: true };
  }
  const shared = {};
  order.forEach((k, i) => { if (marks[i] !== '0') shared[k] = Number(marks[i]) - 1; });
  return { key, shared };
}

export function summary(review, base, shared) {
  const rows = ['Clarity · December 2026'];
  if (base) rows.push(base + route(order[0], review.picks));
  for (const key of order) {
    const { label, pick } = topics[key];
    const choice = pick[review.picks[key]];
    const note = review.notes[key]?.trim();
    const other = pick[shared?.[key]];
    if (!choice && !note && !other) continue;
    rows.push('', label + ' — ' + (choice ?? 'Open'));
    if (other) rows.push('Shared pick — ' + other);
    if (note) rows.push(note);
    if (base) rows.push(base + route(key));
  }
  return rows.join('\n');
}
