/* Scoring a transcript against a human reference.  Pure functions, no network.
   Normalisation (both sides alike): Arabic-Indic digits → 0-9 · diacritics / tatweel removed · أإآ→ا ى→ي ة→ه · lower case · punctuation dropped (kept inside numbers: 0.77, 120/80, %)
   · a word is split where the script changes («الـDuodenum» = «ال» + «duodenum»). */

const DIGITS = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
export const normalize = (s) => String(s || "")
  .normalize("NFKC")
  .replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]).replace(/٫/g, ".").replace(/٬/g, "").replace(/٪/g, "%")
  .replace(/[ً-ٰٟـ]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .toLowerCase();

const TOKEN = /\d+(?:[.,/]\d+)*|%|[ء-يٮ-ۓ]+|\p{Script=Latin}+(?:['’-]\p{Script=Latin}+)*/gu;
export const tokenize = (s) => normalize(s).match(TOKEN) || [];

/* Levenshtein alignment → [{ op: "ok"|"sub"|"del"|"ins", r, h }]  (r / h = indexes, or -1) */
export function align(ref, hyp) {
  const n = ref.length, m = hyp.length, W = m + 1;
  const back = new Uint8Array((n + 1) * W);                     // 0 diag · 1 up (deletion) · 2 left (insertion)
  let prev = new Int32Array(W), cur = new Int32Array(W);
  for (let j = 1; j <= m; j++) { prev[j] = j; back[j] = 2; }
  for (let i = 1; i <= n; i++) {
    cur[0] = i; back[i * W] = 1;
    for (let j = 1; j <= m; j++) {
      let v = prev[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1), b = 0;
      if (prev[j] + 1 < v) { v = prev[j] + 1; b = 1; }
      if (cur[j - 1] + 1 < v) { v = cur[j - 1] + 1; b = 2; }
      cur[j] = v; back[i * W + j] = b;
    }
    const t = prev; prev = cur; cur = t;
  }
  const out = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const b = back[i * W + j];
    if (i > 0 && j > 0 && b === 0) { out.push({ op: ref[i - 1] === hyp[j - 1] ? "ok" : "sub", r: i - 1, h: j - 1 }); i--; j--; }
    else if (i > 0 && (b === 1 || j === 0)) { out.push({ op: "del", r: i - 1, h: -1 }); i--; }
    else { out.push({ op: "ins", r: -1, h: j - 1 }); j--; }
  }
  return out.reverse();
}

function distance(a, b) {                                        // two rows only (characters of a long lecture)
  let prev = new Int32Array(b.length + 1), cur = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    const c = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      let v = prev[j - 1] + (c === b.charCodeAt(j - 1) ? 0 : 1);
      if (prev[j] + 1 < v) v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      cur[j] = v;
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[b.length];
}

const bag = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return m; };
export function prf(refList, hypList) {
  const r = bag(refList), h = bag(hypList);
  let tp = 0; for (const [k, n] of r) tp += Math.min(n, h.get(k) || 0);
  const nr = refList.length, nh = hypList.length;
  const precision = nh ? tp / nh : null, recall = nr ? tp / nr : null;
  const f1 = precision === null || recall === null ? null : precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, ref: nr, hyp: nh, precision, recall, f1 };
}

export const UNITS = new Set(["mg", "g", "kg", "mcg", "µg", "μg", "ng", "ml", "l", "dl", "fl", "mmhg", "mmol", "mol", "meq", "mosm", "iu", "u", "mm", "cm", "m", "nm", "µm", "μm", "hz", "bpm", "kcal", "cal", "ph", "%"]);
export const isLatin = (t) => /\p{Script=Latin}/u.test(t);
export const isNumber = (t) => /^\d/.test(t);

/* occurrences of every listed term (single or multi-word), as one list with a label per hit */
export function termHits(tokens, terms) {
  const out = [];
  for (const term of terms) {
    const w = tokenize(term); if (!w.length) continue;
    for (let i = 0; i + w.length <= tokens.length; i++) if (w.every((x, k) => tokens[i + k] === x)) out.push(w.join(" "));
  }
  return out;
}

/* terms: the human-reviewed list of medical terms of this lecture (single / multi-word).  Without it, every Latin word of the reference that is not a unit counts as a term.
   Term / number scores are by COUNT per item (position is not checked): WER carries the positions. */
export function score(refText, hypText, { terms = null, chars = true } = {}) {
  const ref = tokenize(refText), hyp = tokenize(hypText), ops = align(ref, hyp);
  let sub = 0, del = 0, ins = 0, run = 0; const insertedRuns = [];
  const flush = (end) => { if (run >= 3) insertedRuns.push(hyp.slice(end - run, end).join(" ")); run = 0; };
  let lastH = 0;
  for (const o of ops) {
    if (o.op === "ins") { ins++; run++; lastH = o.h + 1; continue; }
    flush(lastH);
    if (o.op === "sub") sub++; else if (o.op === "del") del++;
  }
  flush(lastH);

  const termList = (t) => (terms && terms.length ? termHits(t, terms) : t.filter((x) => isLatin(x) && !UNITS.has(x) && x.length > 1));
  const acr = new Set((String(refText).match(/\b[A-Z][A-Z0-9]{1,5}\b/g) || []).map((x) => x.toLowerCase()));
  const refLatin = new Set(ref.filter(isLatin));
  const unsupported = hyp.filter((x) => isLatin(x) && !refLatin.has(x));
  const refChars = ref.join(" "), hypChars = hyp.join(" ");
  /* v4.07 · the measures the plan asks for.  scriptViolation: a reference ENGLISH word that the aligned hypothesis word writes in ARABIC letters (a 1-to-1 alignment: a phrase
     whose word count differs may be undercounted).  loneArticles: «ال» with no noun after it (the usual trace of a dropped word) — a proxy, not a measure. */
  const arabicTok = (t) => /[\u0600-\u06FF]/.test(t) && !/[A-Za-z]/.test(t);
  const refEnglish = ref.filter((x) => isLatin(x) && !UNITS.has(x) && x.length > 1).length;
  const violations = ops.filter((o) => o.op === "sub" && o.r >= 0 && o.h >= 0 && isLatin(ref[o.r]) && !UNITS.has(ref[o.r]) && arabicTok(hyp[o.h])).length;
  const lone = (String(hypText).match(/(?<![\u0621-\u064A])(?:و|ف|ب)?ال(?:ـ)?(?![\u0621-\u064Aـ])(?!\s*[A-Za-z0-9])/g) || []).length;

  return {
    words: ref.length,
    wer: ref.length ? (sub + del + ins) / ref.length : null,
    cer: chars && refChars.length ? distance(refChars, hypChars) / refChars.length : null,
    substitutions: sub, deletions: del, insertions: ins,
    deletionRate: ref.length ? del / ref.length : null,                    // the main measure of dropped speech
    scriptViolation: refEnglish ? violations / refEnglish : null, scriptViolations: violations, referenceEnglish: refEnglish,
    loneArticles: lone,
    insertedRuns,                                              // ≥ 3 consecutive words that are not in the reference: candidates for invented speech
    unsupportedEnglish: unsupported.length,                    // English words that occur nowhere in the reference
    terms: { ...prf(termList(ref), termList(hyp)), source: terms && terms.length ? "reviewed list" : "all Latin words of the reference" },
    numbers: prf(ref.filter(isNumber), hyp.filter(isNumber)),
    units: prf(ref.filter((x) => UNITS.has(x)), hyp.filter((x) => UNITS.has(x))),
    abbreviations: prf(ref.filter((x) => acr.has(x)), hyp.filter((x) => acr.has(x))),
  };
}
