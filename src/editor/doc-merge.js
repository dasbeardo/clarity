/**
 * Small text diffs for edits that arrive from outside the editor (Claude's
 * live edits, Format Document), so the editor gets only the changed part:
 * the caret stays put, undo is one step, and typing elsewhere survives.
 */

/** The one span that differs between a and b, or null when equal */
export function changeBetween(a, b) {
  if (a === b) return null;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}

// Line hunks turning `a` into `b`: [{from, to, insert}] in a's character
// offsets, in order and not overlapping
function lineHunks(a, b) {
  const A = a.split('\n');
  const B = b.split('\n');
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf);
  const b2 = B.slice(pre, B.length - suf);

  // LCS over the middle (documents are small)
  const n = a2.length;
  const m = b2.length;
  let pairs = [];
  if (n * m <= 4_000_000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a2[i] === b2[j]) { pairs.push([i, j]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
  }
  pairs.push([n, m]); // sentinel

  // Line starts in a, so line ranges become character offsets
  const starts = [0];
  for (const line of A) starts.push(starts[starts.length - 1] + line.length + 1);

  const hunks = [];
  let ai = 0;
  let bj = 0;
  for (const [i, j] of pairs) {
    if (i > ai || j > bj) {
      // a lines [pre+ai, pre+i) become b lines [bj, j)
      const la = pre + ai;
      const lb = pre + i;
      const ins = b2.slice(bj, j);
      if (lb > la) {
        // replace whole lines (with their newlines)
        hunks.push({ from: starts[la], to: starts[lb], insert: ins.map(l => l + '\n').join('') });
      } else {
        // pure insertion before line la
        hunks.push({ from: starts[la], to: starts[la], insert: ins.map(l => l + '\n').join('') });
      }
    }
    ai = i + 1;
    bj = j + 1;
  }
  // Offsets above are in `a + '\n'` (every line closed by a newline). A
  // hunk running to that last, virtual newline is shifted back one
  // character, so it ends at the real end of `a`
  const end = a.length;
  for (const h of hunks) {
    if (h.to <= end) continue;
    // (`next` ends in the same virtual newline, so a non-empty insert does too)
    const body = h.insert.slice(0, -1);
    if (h.from > 0) {
      h.from -= 1; // take the newline before the hunk instead
      h.insert = h.insert ? '\n' + body : '';
    } else {
      h.insert = body;
    }
    h.to = end;
  }
  return hunks;
}

function applyChanges(text, changes) {
  let out = '';
  let pos = 0;
  for (const c of changes) {
    out += text.slice(pos, c.from) + c.insert;
    pos = c.to;
  }
  return out + text.slice(pos);
}

/**
 * The changes that bring `current` (the editor) up to date with `next`
 * (the new outside version), given `base`, the outside version `current`
 * started from. Edits made in the editor since `base` are kept where they
 * don't touch the outside edits; when they do, the outside version wins.
 *
 * @returns {Array<{from:number, to:number, insert:string}>} in `current`'s
 *   offsets, in order, not overlapping (empty when nothing changes)
 */
export function mergeUpdate(current, base, next) {
  const whole = () => {
    const c = changeBetween(current, next);
    return c ? [c] : [];
  };
  if (base == null || base === current) return whole();
  if (base === next) return []; // nothing new from outside
  const mine = changeBetween(base, current);
  let theirs = lineHunks(base, next);
  // Line hunks must rebuild `next` exactly, or fall back to one span
  if (applyChanges(base, theirs) !== next) {
    const c = changeBetween(base, next);
    theirs = c ? [c] : [];
  }
  const shift = mine.insert.length - (mine.to - mine.from);
  const out = [];
  for (const h of theirs) {
    if (h.to < mine.from || (h.to === mine.from && h.from < h.to)) {
      out.push(h); // before my edit
    } else if (h.from > mine.to || (h.from === mine.to && mine.from < mine.to)) {
      out.push({ from: h.from + shift, to: h.to + shift, insert: h.insert }); // after it
    } else {
      return whole(); // both edited the same place: the outside version wins
    }
  }
  return out;
}

export { applyChanges };
