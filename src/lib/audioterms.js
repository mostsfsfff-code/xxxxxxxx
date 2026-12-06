/* ───────────── English terms in a transcript (v3.90) ─────────────
   A medical lecture in Arabic is full of English words (Cancellous, Sesamoid, mmHg). A weak model hears them and spells them out in Arabic letters («كامسل», «سمايل»)
   — and does it for SOME pieces of a long recording and not for others. Three small, pure tools (no network, no DOM):

     latinDensity(text)         — the share of the words that are written in Latin letters (a measure of "did the English survive?");
     createGlossary()           — the English terms heard so far in the pieces that are DONE; the pieces that start later are told to spell them exactly like that;
     suspectPieces(texts, o)    — which pieces look Arabized next to the others (their density is far below the best piece's): kept as a measure (the gate that used to re-send those pieces to Pro was replaced
                                by the ONE text correction request of audioger.js in v3.91).

   v3.91 · free context bias:
     extractTerms(sources, o)   — the 30–50 most telling English medical / scientific terms of the student's OWN files (lecture title, open PDFs and notes). Regex only: no request, no token;
     contextTerms({ title, items }) — the same, reading the app's items (text / pdf), without the transcripts of earlier recordings;
     termsNote(terms)           — one line for the request of every piece: expected words, to be written only where they are really heard. */

import { BASE_DICT } from "./audiodict.js";
import { isEasy } from "./parse.js";          // everyday English (A1–B1, with plural / -ed / -ing forms): the same local filter the word list uses

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’./%-]*/gu;
const LATIN = /[A-Za-z]{2,}/;
const TERM = /[A-Za-z][A-Za-z'’-]{3,}/g;

export function latinDensity(text) {
  const words = String(text || "").match(WORD) || [];
  if (!words.length) return { words: 0, latin: 0, density: 0 };
  let latin = 0; for (const w of words) if (LATIN.test(w)) latin++;
  return { words: words.length, latin, density: latin / words.length };
}

/* the terms heard so far: top(n) = the most frequent ones, as they were written */
export function createGlossary() {
  const seen = new Map();                                         // lower-case → { form, n }
  return {
    add(text) {
      for (const w of String(text || "").match(TERM) || []) {
        const k = w.toLowerCase(), e = seen.get(k);
        if (e) e.n++; else seen.set(k, { form: w, n: 1 });
      }
    },
    top(n = 40) { return [...seen.values()].sort((a, b) => b.n - a.n || b.form.length - a.form.length).slice(0, n).map((e) => e.form); },
    get size() { return seen.size; },
  };
}

/* one line for the request of a piece (null = nothing worth saying yet) */
export function glossaryNote(terms, { min = 5, maxChars = 500 } = {}) {
  if (!terms || terms.length < min) return null;
  let list = "";
  for (const t of terms) { if ((list + t).length + 2 > maxChars) break; list += (list ? ", " : "") + t; }
  return `English terms already heard in this lecture, spelled correctly (use this exact spelling only where you really hear them): ${list}.`;
}

/* pieces whose English was turned into Arabic letters: the density is far below the best piece's (which must itself be a lecture with English in it) */
export function suspectPieces(texts, { minWords = 120, refMin = 0.06, ratio = 0.3, max = 3 } = {}) {
  const m = texts.map((t) => latinDensity(t));
  const ref = Math.max(0, ...m.filter((x) => x.words >= minWords).map((x) => x.density));
  if (ref < refMin) return [];
  return m.map((x, i) => ({ i, ...x })).filter((x) => x.words >= minWords && x.density < ref * ratio).sort((a, b) => a.density - b.density).slice(0, max).map((x) => x.i);
}


/* ───────────── v3.91 · expected terms from the student's own files (local, free) ───────────── */
const TOKEN = /[A-Za-z][A-Za-z0-9]*(?:[-'’][A-Za-z0-9]+)*/g;
/* words of a document that are not subject matter, whatever the subject (function words are already in COMMON) */
const STOP_EXTRA = new Set(("figure fig slide slides page pages chapter lecture lectures table tables introduction references reference copyright university college faculty department professor doctor " +
  "objectives objective outline summary contents content learning example examples source sources adapted version edition volume section sections website email http https www com pdf docx pptx jpg png").split(/\s+/));
const MED_SUFFIX = /(?:itis|osis|emia|aemia|pathy|ectomy|otomy|ostomy|plasty|oma|omas|algia|ology|ologist|lysis|penia|plegia|scopy|graphy|trophy|cyte|cytes|blast|blasts|uria|rrhea|rrhagia|megaly|stenosis|plasia|genesis)$/i;
const MED_PREFIX = /^(?:cardi|hemo|haemo|neuro|osteo|gastr|nephr|hepat|pulmon|cyto|myo|angio|endo|exo|hyper|hypo|thromb|leuk|erythr|dermat|arthr|chondr|bronch|laryng|pharyng|lymph)/i;
const isAcronym = (w) => /^[A-Z][A-Z0-9]{2,5}$/.test(w) || /^[a-z]{1,3}[A-Z][A-Za-z]{0,3}$/.test(w);          // ATP · GFR · and unit-like mixed case: mmHg · mEq · kDa
const SCAN_ONE = 300000, SCAN_ALL = 800000;                    // characters read per source / in all: a regex pass over a huge PDF text must stay quick

/* sources = [{ text, weight }] (the lecture title weighs more than the body of a PDF) → ["Cancellous", "Sesamoid", …] — unique, at most `max`, best first */
export function extractTerms(sources, { max = 50 } = {}) {
  const seen = new Map();                                        // lower-case → { forms: Map(form → n), score, n, med }
  const easy = new Map();                                        // lower-case → everyday word? (a PDF repeats the same words thousands of times)
  let budget = SCAN_ALL;
  for (const src of sources || []) {
    if (!src || budget <= 0) continue;
    const text = String(src.text || "").slice(0, Math.min(SCAN_ONE, budget)), weight = src.weight > 0 ? src.weight : 1;
    budget -= text.length;
    for (const w of text.match(TOKEN) || []) {
      const acr = isAcronym(w), k = w.toLowerCase();
      if (!acr && w.length < 4) continue;
      if (STOP_EXTRA.has(k)) continue;
      let ez = easy.get(k); if (ez === undefined) { ez = !acr && isEasy(w); easy.set(k, ez); }
      if (ez) continue;
      if (/^[a-z]+$/.test(w) && w.length > 24) continue;
      let e = seen.get(k);
      if (!e) { e = { forms: new Map(), score: 0, n: 0, med: MED_SUFFIX.test(k) || MED_PREFIX.test(k), acr, title: false }; seen.set(k, e); }
      e.forms.set(w, (e.forms.get(w) || 0) + 1); e.n++; e.score += weight; if (weight >= 3) e.title = true;
    }
  }
  const out = [];
  for (const [k, e] of seen) {
    const worth = e.n >= 2 || e.med || e.title || e.acr || k.length >= 6;      // one passing mention counts only for a long (so rarely everyday) word; common words are already gone
    if (!worth) continue;
    const bonus = (e.med ? 2 : 1) * (e.acr ? 1.5 : 1);
    const form = [...e.forms.entries()].sort((a, b) => b[1] - a[1] || (/[A-Z]/.test(b[0]) ? 1 : 0) - (/[A-Z]/.test(a[0]) ? 1 : 0))[0][0];
    out.push({ term: form, k, score: e.score * bonus });
  }
  return out.sort((a, b) => b.score - a.score || (a.k < b.k ? -1 : 1)).slice(0, Math.max(0, max)).map((x) => x.term);
}

const stem = (n) => String(n || "").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[_\-.]+/g, " ");

/* the app's items → terms.  title = the recording's own name; items = the files open next to it (text / pdf). Transcripts of earlier recordings (`audio`) are NOT read: their spelling was heard, not written. */
export function contextTerms({ title = "", items = [] } = {}, opts) {
  const sources = [];
  if (title) sources.push({ text: stem(title), weight: 4 });
  for (const it of items || []) {
    if (!it || it.audio || it.video) continue;
    if (it.name) sources.push({ text: stem(it.name), weight: 3 });
    const body = typeof it.text === "string" ? it.text : typeof it.ptext === "string" ? it.ptext : "";
    if (body) sources.push({ text: body, weight: 1 });
  }
  return extractTerms(sources, opts);
}

/* v3.96 · multi-word expressions of the student's own files («phosphate retention», «solubility product»): 2–4 English words on one line,
   not starting or ending with a function word, seen twice or in a short heading line. */
const EDGE = new Set("the a an of and or in on to is are be by for with from at as it its this that these which will can may not into than".split(" "));
export function extractPhrases({ title = "", items = [] } = {}, { max = 20 } = {}) {
  const seen = new Map();
  const add = (line, weight) => {
    const heading = line.trim().split(/\s+/).length <= 5;
    for (const seg of line.split(/[^A-Za-z' -]+/)) {
      const w = seg.trim().split(/\s+/).filter(Boolean);
      for (let n = 2; n <= 4; n++) for (let i = 0; i + n <= w.length; i++) {
        const g = w.slice(i, i + n);
        if (EDGE.has(g[0].toLowerCase()) || EDGE.has(g[n - 1].toLowerCase()) || g.every((x) => isEasy(x) || EDGE.has(x.toLowerCase())) || g.some((x) => STOP_EXTRA.has(x.toLowerCase()))) continue;
        const k = g.join(" ").toLowerCase(), e = seen.get(k) || { t: g.join(" "), score: 0, n: 0 };
        e.n++; e.score += weight * (heading ? 2 : 1) * n; seen.set(k, e);
      }
    }
  };
  if (title) add(stem(title), 2);
  let budget = SCAN_ONE;
  for (const it of items || []) {
    if (!it || it.audio || it.video || budget <= 0) continue;
    const body = String(typeof it.text === "string" ? it.text : it.ptext || "").slice(0, budget); budget -= body.length;
    for (const line of body.split("\n")) add(line, 1);
  }
  return [...seen.values()].filter((e) => e.n >= 2 || e.score >= 4).sort((a, b) => b.score - a.score).slice(0, max).map((e) => e.t);
}

/* v3.95 · the custom vocabulary of the speech model: first the dictionary terms (single or multi-word, e.g. «Hepatic duct») that really appear in the student's title / files,
   most frequent first; then the other telling terms of the same files.  Nothing in the files = nothing to send. */
export function vocabularyTerms({ title = "", items = [] } = {}, { max = 100 } = {}) {
  let all = stem(title);
  for (const it of items || []) {
    if (!it || it.audio || it.video) continue;
    all += `\n${stem(it.name)}\n${String(typeof it.text === "string" ? it.text : it.ptext || "").slice(0, SCAN_ONE)}`;
    if (all.length > SCAN_ALL) break;
  }
  const hay = ` ${all.slice(0, SCAN_ALL).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const found = [];
  for (const e of BASE_DICT) {
    const needle = ` ${e.en.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
    let n = 0; for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length - 1)) n++;
    if (n) found.push({ t: e.en, n, words: e.words });
  }
  found.sort((a, b) => b.words - a.words || b.n - a.n);
  const seen = new Set(), out = [];
  for (const t of [...found.map((f) => f.t), ...extractPhrases({ title, items }), ...contextTerms({ title, items }, { max })]) {
    const k = t.toLowerCase();
    if (!seen.has(k) && out.length < max) { seen.add(k); out.push(t); }
  }
  return out;
}

/* v4.07 · terms BY POSITION: a lecture usually follows the order of the student's slides, so the piece that covers [f0, f1] of the recording gets the terms of the same stretch of
   the files (± `widen`) first, then the lecture-wide terms.  HYPOTHESIS (unmeasured): a list that fits the piece is shorter and truer than the first 30 of the whole file.
   `base` = the lecture-wide terms already computed (order = importance).  f0/f1 are fractions 0–1.  Nothing in the files, or no body text → just `base`. Pure. */
export function positionalTerms({ title = "", items = [] } = {}, f0, f1, { base = [], widen = 0.15, perWindow = 30, global = 30 } = {}) {
  let body = "";
  for (const it of items || []) {
    if (!it || it.audio || it.video) continue;
    const t = typeof it.text === "string" ? it.text : typeof it.ptext === "string" ? it.ptext : "";
    if (t) body += `${t}\n`;
    if (body.length > SCAN_ALL) break;
  }
  body = body.slice(0, SCAN_ALL);
  const out = [], seen = new Set();
  const take = (t, cap) => { const k = String(t).toLowerCase(); if (!seen.has(k) && cap.n < cap.max) { seen.add(k); out.push(t); cap.n++; } };
  if (body.length > 400 && Number.isFinite(f0) && Number.isFinite(f1)) {
    const lo = Math.max(0, Math.min(1, f0) - widen), hi = Math.min(1, Math.max(0, f1) + widen);
    const slice = body.slice(Math.floor(lo * body.length), Math.ceil(hi * body.length)), cap = { n: 0, max: perWindow };
    for (const t of [...extractPhrases({ items: [{ text: slice }] }, { max: 12 }), ...contextTerms({ items: [{ text: slice }] }, { max: perWindow })]) take(t, cap);
  }
  const g = { n: 0, max: global };
  for (const t of base) take(t, g);
  return out;
}

/* one line for the request of every piece (null = nothing to say) */
export function termsNote(terms, { maxChars = 700, min = 1 } = {}) {
  if (!terms || terms.length < min) return null;
  let list = "";
  for (const t of terms) { if ((list + t).length + 2 > maxChars) break; list += (list ? ", " : "") + t; }
  return list ? `Words likely to be spoken in this lecture (from the student's own files). Write one ONLY where you really hear it; never add one that is not said: ${list}.` : null;
}
