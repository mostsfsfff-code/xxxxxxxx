/* ───────────── Parallel transcription of a LONG recording (v3.87) ─────────────
   One request that carries a 60-minute lecture is slow (Google must hear it all before the first word comes back) and fragile (one failure loses everything).
   So a recording longer than `CHUNK.triggerSecs` (12 min) is cut into ≈ 10-minute pieces that are transcribed 3–4 at a time and glued back in time order.

   Where the cuts go (audiopack.js applies this plan to the packed 16 kHz Opus packets, so nothing is decoded twice):
     • inside a PAUSE of ≥ 0.4 s, the one nearest to every 10-minute mark (±90 s) — nobody is cut mid-word, so the pieces need no overlap;
     • when there is no such pause near a mark: a hard cut with a 2-second OVERLAP (the next piece starts 2 s earlier);
   and `stitchChunks` removes the repeated words ONLY at those overlapped boundaries — at a pause cut the texts are simply joined.

   Pure and dependency free (no network, no DOM): every rule below is unit-tested. */

export const CHUNK = {
  triggerSecs: 6 * 60,           // a recording up to this long is sent as ONE request, exactly as before (v3.89: was 12 min)
  targetSecs: 5 * 60,            // the length a piece aims at (v3.89: was 10 min — shorter pieces, more of them at once, a 40-minute lecture is no longer 5 minutes of waiting)
  searchSecs: 60,                // a pause is looked for within ± this many seconds of every 5-minute mark
  minSilenceSecs: 0.4,           // a pause is at least this long
  overlapSecs: 2,                // the overlap of a hard cut (no pause was found)
  minPieceSecs: 60,              // a cut is never closer than this to the previous one
  minTailSecs: 60,               // a last piece shorter than this is joined to the one before it
  frameSecs: 0.02,               // the loudness is measured every 20 ms
  maxAttempts: 3,                // one piece is tried on at most this many models (a loop, a 503 or a timeout moves it to the next STRONGER one)
  parallel: 4,                   // pieces in flight at once …
  parallelMax: 8,                // … or as many as there are Gemini keys (never more than this)
  staggerMs: 1500,               // two pieces never START less than this apart (a burst of requests is what earns a 429 / a TPM refusal)
  firstByteMs: 120000,           // v4.05.2: was 45 s. Measured on a real 40-min lecture: 3.1 Flash-Lite needed ~60 s per 5-min piece; at 45 s five pieces were cut and went to Flash
  /* a request body is limited to ~20 MB and base64 adds a third: ≈ 15 MB of audio is the biggest piece that still goes inline.
     A 10-minute piece of 20 kbps speech is ≈ 1.5 MB, so the Files API is only ever a safety net. */
  inlineMaxBytes: 15 * 1024 * 1024,
};

export const parallelFor = (n, keys = 0) => Math.max(1, Math.min(n, Math.min(CHUNK.parallelMax, Math.max(CHUNK.parallel, keys | 0))));

/* ── 1 · loudness: one RMS value per 20 ms, measured while the samples stream through the encoder ── */
export function createSilenceMeter(rate = 16000, frameSecs = CHUNK.frameSecs) {
  const per = Math.max(1, Math.round(rate * frameSecs));
  let out = new Float32Array(4096), n = 0, acc = 0, cnt = 0;
  const add = (v) => { if (n === out.length) { const g = new Float32Array(out.length * 2); g.set(out); out = g; } out[n++] = v; };
  return {
    push(mono) {
      for (let i = 0; i < mono.length; i++) {
        const s = mono[i]; acc += s * s;
        if (++cnt === per) { add(Math.sqrt(acc / per)); acc = 0; cnt = 0; }
      }
    },
    finish() { if (cnt >= per / 2) { add(Math.sqrt(acc / cnt)); acc = 0; cnt = 0; } return out.slice(0, n); },
    /* v4.07 · the frames measured SO FAR (a view, not a copy: read it at once, never keep it) — for the streaming cut */
    peek() { return out.subarray(0, n); },
  };
}

/* "quiet" is relative to the recording: the floor of the room noise and the level of the voice both move the line (clamped to sane bounds) */
export function silenceThreshold(frames) {
  if (!frames || !frames.length) return 0.0015;
  const s = Float32Array.from(frames).sort(), at = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const floor = at(0.1), voice = at(0.9);
  return Math.min(0.02, Math.max(0.0015, floor * 2, voice * 0.04));
}

/* the pauses: [{ start, end, mid }] in seconds, every run of quiet frames that lasts ≥ minSilenceSecs */
export function findSilences(frames, { threshold = silenceThreshold(frames), minSecs = CHUNK.minSilenceSecs, frameSecs = CHUNK.frameSecs } = {}) {
  const out = [], need = Math.max(1, Math.round(minSecs / frameSecs));
  let from = -1;
  const close = (to) => { if (from >= 0 && to - from >= need) out.push({ start: from * frameSecs, end: to * frameSecs, mid: ((from + to) / 2) * frameSecs }); from = -1; };
  for (let i = 0; i < frames.length; i++) { if (frames[i] < threshold) { if (from < 0) from = i; } else close(i); }
  close(frames.length);
  return out;
}

/* ── 2 · the plan: [{ from, to, overlapBefore }] in seconds (empty = do not split) ──
   `from` already includes the overlap: a hard cut at 600 s gives the next piece from = 598, overlapBefore = 2. */
/* one cut after `pos`: the pause nearest to the next mark, or a hard cut with an overlap.  null = the rest is the last piece.  (v4.07: shared by planChunks and planNextCut) */
function nextCut(pos, totalSecs, silences, c) {
  if (!(totalSecs - pos > c.targetSecs + c.minTailSecs)) return null;
  const mark = pos + c.targetSecs;
  let best = null;
  for (const s of silences) {
    if (s.mid < pos + c.minPieceSecs || s.mid > totalSecs - c.minTailSecs || Math.abs(s.mid - mark) > c.searchSecs) continue;
    if (!best || Math.abs(s.mid - mark) < Math.abs(best.mid - mark)) best = s;
  }
  return best ? { at: best.mid, overlap: 0 } : { at: mark, overlap: c.overlapSecs };
}

export function planChunks(totalSecs, silences = [], o = {}) {
  const c = { ...CHUNK, ...o };
  if (!(totalSecs > c.triggerSecs)) return [];
  const cuts = [];                                                     // [{ at, overlap }]
  let pos = 0;
  for (let cut; (cut = nextCut(pos, totalSecs, silences, c)); pos = cut.at) cuts.push(cut);
  const plan = []; let from = 0;
  for (const cut of cuts) { plan.push({ from: Math.max(0, from), to: cut.at, overlapBefore: plan.length ? cuts[plan.length - 1].overlap : 0 }); from = cut.at - cut.overlap; }
  plan.push({ from: Math.max(0, from), to: totalSecs, overlapBefore: cuts.length ? cuts[cuts.length - 1].overlap : 0 });
  return plan;
}

/* v4.07 · STREAMING: the next cut while the recording is still being packed (the first piece can be sent long before the last one is encoded).
   `pos` = where the previous cut fell; `knownSecs` = how much audio has been measured so far; `silences` = the pauses that ENDED before `knownSecs`.
   A cut is decided only once every pause that could win is known (knownSecs ≥ mark + searchSecs + minTailSecs), so it is the SAME cut planChunks would make with the
   whole recording: tests/v407-streaming.test.mjs checks this on many shapes.  null = not decidable yet, or no more cuts.
   The caller finishes with `finishPlan` once the total length is known. */
export function planNextCut({ pos = 0, knownSecs, silences = [] }, o = {}) {
  const c = { ...CHUNK, ...o };
  if (!(knownSecs >= pos + c.targetSecs + c.searchSecs + c.minTailSecs)) return null;
  return nextCut(pos, knownSecs, silences, c);
}

/* the plan once the total length is known, continuing from the cuts that were already made while streaming */
export function finishPlan(totalSecs, silences = [], cutsSoFar = [], o = {}) {
  const c = { ...CHUNK, ...o };
  if (!(totalSecs > c.triggerSecs)) return [];
  const cuts = [...cutsSoFar];
  for (let cut, pos = cuts.length ? cuts[cuts.length - 1].at : 0; (cut = nextCut(pos, totalSecs, silences, c)); pos = cut.at) cuts.push(cut);
  const plan = []; let from = 0;
  for (const cut of cuts) { plan.push({ from: Math.max(0, from), to: cut.at, overlapBefore: plan.length ? cuts[plan.length - 1].overlap : 0 }); from = cut.at - cut.overlap; }
  plan.push({ from: Math.max(0, from), to: totalSecs, overlapBefore: cuts.length ? cuts[cuts.length - 1].overlap : 0 });
  return plan;
}

/* ── 3 · a pool: at most `limit` jobs at once, in input order; the first real failure stops the others (through `ctrl`) and is the one thrown ── */
export async function mapPool(items, limit, worker, ctrl, { staggerMs = 0, sleep } = {}) {
  const out = new Array(items.length);
  let next = 0, firstErr = null, lastLaunch = -Infinity, chain = Promise.resolve();
  const nap = sleep || ((ms) => new Promise((res) => { const t = setTimeout(res, ms); if (ctrl && ctrl.signal) ctrl.signal.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); }));
  /* every launch passes this gate one at a time: it starts ≥ staggerMs after the previous start (the first one at once) */
  const gate = () => {
    if (!(staggerMs > 0)) return Promise.resolve();
    const turn = chain.then(async () => { const wait = lastLaunch + staggerMs - Date.now(); if (wait > 0) await nap(wait); lastLaunch = Date.now(); });
    chain = turn.catch(() => {});
    return turn;
  };
  const lane = async () => {
    while (!firstErr) {
      const i = next++;
      if (i >= items.length) return;
      try { await gate(); if (firstErr) return; out[i] = await worker(items[i], i); }
      catch (e) { if (!firstErr) firstErr = e; try { ctrl && ctrl.abort(); } catch (e2) { /* ignore */ } return; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  if (firstErr) throw firstErr;
  return out;
}

/* v4.07 · the same pool, but the items ARRIVE while it runs (the recording is still being packed): `add(item)` starts it as soon as a lane is free, `close()` says no more are
   coming, `results()` resolves with every result in arrival order.  The first real failure aborts `ctrl` and is the one thrown, exactly as mapPool does. */
export function createStreamPool(limit, worker, ctrl, { staggerMs = 0, sleep } = {}) {
  const items = [], out = [];
  let running = 0, firstErr = null, closed = false, lastLaunch = -Infinity, chain = Promise.resolve(), launched = 0, settle;
  const finished = new Promise((res) => { settle = res; });
  const nap = sleep || ((ms) => new Promise((res) => { const t = setTimeout(res, ms); if (ctrl && ctrl.signal) ctrl.signal.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); }));
  const gate = () => {
    if (!(staggerMs > 0)) return Promise.resolve();
    const turn = chain.then(async () => { const wait = lastLaunch + staggerMs - Date.now(); if (wait > 0) await nap(wait); lastLaunch = Date.now(); });
    chain = turn.catch(() => {});
    return turn;
  };
  const check = () => { if (running === 0 && (firstErr || (closed && launched >= items.length))) settle(); };
  const pump = () => {
    while (!firstErr && running < Math.max(1, limit) && launched < items.length) {
      const i = launched++; running++;
      (async () => {
        try { await gate(); if (firstErr) return; out[i] = await worker(items[i], i); }
        catch (e) { if (!firstErr) firstErr = e; try { ctrl && ctrl.abort(); } catch (e2) { /* ignore */ } }
        finally { running--; pump(); check(); }
      })();
    }
    check();
  };
  return {
    get size() { return items.length; },
    add(item) { if (closed) throw new Error("pool closed"); items.push(item); pump(); return items.length - 1; },
    close() { closed = true; pump(); },
    async results() { await finished; if (firstErr) throw firstErr; return out; },
  };
}

/* one AbortController for the whole job: it aborts when the student's signal does, and (through mapPool) when one piece fails for good */
export function linkedController(signal) {
  const ctrl = new AbortController();
  if (signal) { if (signal.aborted) ctrl.abort(); else signal.addEventListener("abort", () => ctrl.abort(), { once: true }); }
  return ctrl;
}

/* ── 4 · stitching ── */
const norm = (w) => String(w).toLowerCase()
  .replace(/[ً-ٰٟـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[^\p{L}\p{N}]+/gu, "");
const tokens = (t) => { const out = []; const re = /\S+/g; let m; while ((m = re.exec(t))) { const n = norm(m[0]); if (n) out.push({ n, start: m.index, end: m.index + m[0].length }); } return out; };

/* how many words at the start of `next` repeat the end of `prev` → { drop, fix? }  (drop 0 = no overlap found).  The caller knows this boundary WAS overlapped.
   1) the clean case: the last L words of prev equal the first L words of next (L ≥ 2, the longest L wins);
   2) the real case: the two ends were cut in the middle of a word and the model heard a word or two differently, so the words are compared as SEQUENCES (LCS)
      while the very last word of prev and the very first word of next are left out of the comparison (either may be half a word).
      `fix` = the whole word of next that the half word at the end of prev should be replaced by. */
export function overlapWords(prev, next, { maxWords = 25 } = {}) {
  const P = tokens(prev), N = tokens(next);
  if (P.length < 3 || N.length < 3) return { drop: 0 };
  const T = P.slice(-maxWords), H = N.slice(0, maxWords + 2);
  for (let L = Math.min(maxWords, T.length, H.length); L >= 2; L--) {
    let same = true;
    for (let k = 0; k < L && same; k++) same = T[T.length - L + k].n === H[k].n;
    if (same) return { drop: L };
  }
  const A = T.slice(0, -1), B = H.slice(1);
  let best = null;
  for (let i = 0; i < A.length; i++) {
    const a = A.length - i, dp = Array.from({ length: a + 1 }, () => new Int16Array(B.length + 1));
    for (let x = 1; x <= a; x++) for (let y = 1; y <= B.length; y++) dp[x][y] = A[i + x - 1].n === B[y - 1].n ? dp[x - 1][y - 1] + 1 : Math.max(dp[x - 1][y], dp[x][y - 1]);
    for (let y = 1; y <= B.length; y++) {
      const l = dp[a][y], waste = (a - l) + (y - l);
      if (l >= 2 && waste <= l) { const score = l - 0.6 * waste; if (!best || score > best.score) best = { score, y }; }
    }
  }
  if (!best) {
    /* v4.08 · the real run: «… حرف الـ J.» + «j. أجزاءها …» — a one-word overlap.  On a boundary the caller KNOWS was overlapped, one identical Latin word (a letter, an acronym, a term) at the join is the overlap itself, not a repetition. */
    const last = T[T.length - 1], first = H[0];
    if (last && first && last.n === first.n && /^[a-z]/.test(first.n)) return { drop: 1 };
    return { drop: 0 };
  }
  let drop = 1 + best.y, fix = null;
  const after = N[drop], last = T[T.length - 1];
  if (after && last && Math.min(after.n.length, last.n.length) >= 2 && (after.n === last.n || after.n.startsWith(last.n) || last.n.startsWith(after.n))) { fix = after; drop++; }
  return { drop, fix };
}

/* the glue between two texts */
const joiner = (prev) => (/[.!?؟:…]["')»]?\s*$/.test(prev) ? "\n\n" : " ");

/* parts: the texts of the pieces in TIME order ("" for a piece without speech); overlaps[i] = seconds of overlap between piece i and i+1 (0 / missing = a pause cut).
   Words repeated by an overlap are removed from the START of the next piece, and only there; a pause cut is just joined. */
export function stitchChunks(parts, overlaps = []) {
  let acc = "", adjacent = false;
  parts.forEach((raw, i) => {
    const text = String(raw || "").trim();
    if (!text) { adjacent = false; return; }
    if (!acc) { acc = text; adjacent = true; return; }
    let next = text;
    if (adjacent && overlaps[i - 1] > 0) {
      const ov = overlapWords(acc, next);
      if (ov.drop) {
        const N = tokens(next);
        if (ov.fix) { const P = tokens(acc), pl = P[P.length - 1]; if (pl && pl.n !== ov.fix.n) acc = acc.slice(0, pl.start) + next.slice(ov.fix.start, ov.fix.end); }
        next = next.slice(N[ov.drop - 1].end).replace(/^[\s,،.;:؛-]+/, "");
      }
    }
    if (next) acc += joiner(acc) + next;
    adjacent = true;
  });
  return acc;
}
