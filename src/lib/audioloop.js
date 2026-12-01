/* ───────────── Loops in a transcript (v3.88) ─────────────
   On a long recording a model can fall into a loop: the same sentence, or the same paragraph, again and again until the output limit. It costs tokens and ruins the text.
   Two tools, both LINEAR in the length of the text (no backtracking regex, no nested scans over the whole text):

     • cutLoops(text)            — for a finished transcript: keeps the first copy of any periodic repetition and drops the rest.
     • createLoopDetector()      — for the live stream: looks only at the last ~8 000 characters, at most once per `every` new characters,
                                   so the stream can be stopped within a few hundred characters of the loop starting.

   What counts as a loop (exact characters):
     – a block of 100–4 000 characters that appears twice in a row (a paragraph repeated);
     – a shorter piece (12–99 characters, a sentence) that appears 4 times in a row (the same rule the old regex had; twice or three times is left alone).
   How it is found without comparing every pair of positions: a rolling hash of a 24-character window is computed in one pass; only the windows whose hash falls on a
   sampled value ("content-defined anchors", so the same anchors fall inside every copy) are remembered, and when an anchor comes back at a distance d the two places are
   compared character by character — rare, and each real hit removes the whole run it found. */

export const LOOP = { minShort: 12, shortCopies: 4, minBlock: 100, maxBlock: 4000, win: 24, mask: 7, every: 300 };

/* the first loop at or after `from`: { start, period, copies, end } (the run is text[start, end)), or null */
export function findLoop(text, from = 0, o = {}) {
  const c = { ...LOOP, ...o }, W = c.win, n = text.length;
  if (n - from < W + c.minShort) return null;
  const B = 1000003; let Bp = 1; for (let k = 0; k < W - 1; k++) Bp = Math.imul(Bp, B);
  let h = 0; for (let k = from; k < from + W; k++) h = (Math.imul(h, B) + text.charCodeAt(k)) | 0;
  const seen = new Map();
  for (let pos = from + W; ; pos++) {                                       // the window is text[pos - W, pos)
    if ((h & c.mask) === 0) {
      const prev = seen.get(h);
      seen.set(h, pos);
      const d = prev === undefined ? 0 : pos - prev;
      if (d >= c.minShort && d <= c.maxBlock) {
        let same = true;
        for (let k = 1; k <= W && same; k++) same = text.charCodeAt(prev - k) === text.charCodeAt(pos - k);
        if (same) {
          let a = prev - W;
          while (a > from && text.charCodeAt(a - 1) === text.charCodeAt(a - 1 + d)) a--;
          let j = a;
          while (j + d < n && text.charCodeAt(j) === text.charCodeAt(j + d)) j++;
          const m = j - a, copies = Math.floor((d + m) / d);
          if (copies >= (d >= c.minBlock ? 2 : c.shortCopies)) return { start: a, period: d, copies, end: a + d + m };
        }
      }
    }
    if (pos >= n) return null;
    h = (Math.imul((h - Math.imul(text.charCodeAt(pos - W), Bp)) | 0, B) + text.charCodeAt(pos)) | 0;
  }
}

/* a finished text → the same text with every loop reduced to its first copy.
   Whole periods are removed (copies − 1 of them, from the second copy on), so the text on both sides of the cut stays in phase; the loose bit of a last, cut-off copy
   is dropped only when the loop runs to the very end of the text (a stream stopped at the output limit). */
export function cutLoops(text, o = {}) {
  const s = String(text || "");
  let out = "", base = 0, from = 0, r;
  while ((r = findLoop(s, from, o))) {
    const keepTo = r.start + r.period, resume = keepTo + (r.copies - 1) * r.period;
    out += s.slice(base, keepTo);
    base = r.end >= s.length ? s.length : resume;
    from = Math.max(base, r.end);
  }
  return base ? out + s.slice(base) : s;
}

/* the live side: feed it the FULL text so far on every update.  → null, or { period, copies } the moment the tail of the text is a loop */
export function createLoopDetector(o = {}) {
  const c = { ...LOOP, ...o }, keep = 2 * c.maxBlock + 4 * c.win + 400;
  let last = 0;
  return {
    check(full, force = false) {
      const t = String(full || "");
      if (!force && t.length - last < c.every) return null;
      last = t.length;
      const tail = t.length > keep ? t.slice(-keep) : t;
      const r = findLoop(tail.replace(/\s+/g, " "), 0, c);
      return r ? { period: r.period, copies: r.copies } : null;
    },
    reset() { last = 0; },
  };
}
