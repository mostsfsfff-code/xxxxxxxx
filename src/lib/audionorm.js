/* ───────────── v3.96 · spelling normalisation of a transcript, kept APART from what was heard ─────────────
   Pure and offline.  Three things, none of which needs the audio, and none of which corrects what the lecturer SAID:
     normalizeSpelling(text)  — edits that only change how the same words are WRITTEN:
         • «سوريسز (sources)»  → the speech model wrote the word twice (Arabic letters, then English): the English one stays, only when both really sound alike;
         • «GI تي», «إم سي كيو» → GIT, MCQ (English letter names);  «5 مل جرام» → 5 mg;  «فيتامين د» → «فيتامين D»;
         • «Para follicular» → «Parafollicular» when the joined form is itself written in this lecture or its files.
     reviewSpans(text)        — places that look wrong but CANNOT be settled from text: they are listed for the ear and never edited.
     endLooksCut(text)        — the transcript stops in the middle of a sentence (nothing is invented to finish it).
   The caller keeps the original string; every edit is returned as { from, to, why }. */
import { arKey, enKey, keySim, normAr, applyEdits } from "./audiophon.js";

const AR_WORD = /[ء-يپڤگچً-ٰٟـ]+/g;
const B = "(?<![\\p{L}\\p{N}])", E = "(?![\\p{L}\\p{N}])";

const NUMBER_WORDS = { 1: "واحد", 2: "[اإ]تنين", 3: "تلات[ةه]?", 4: "[اأ]ربع[ةه]?", 5: "خمس[ةه]?", 6: "ست[ةه]?", 7: "سبع[ةه]?", 8: "تمني[ةه]|ثماني[ةه]", 9: "تسع[ةه]?" };
export const GLOSS = { minSim: 0.85, minKey: 3 };
function glossEdits(text) {
  const out = [];
  for (const m of text.matchAll(/\(\s*([A-Za-z0-9][A-Za-z0-9' -]{1,60}?)\s*\)/g)) {
    const en = m[1].trim(), key = enKey(en);
    if (key.length < GLOSS.minKey) continue;
    const head = text.slice(Math.max(0, m.index - 90), m.index);
    const line = head.slice(head.lastIndexOf("\n") + 1);
    const words = [...line.matchAll(AR_WORD)];
    if (!words.length || line.slice(words[words.length - 1].index + words[words.length - 1][0].length).trim()) continue;   // the Arabic words must touch the bracket
    const base = m.index - line.length, max = en.split(/[\s-]+/).length + 3;
    let best = null;
    for (let n = 1; n <= Math.min(max, words.length); n++) {
      const from = words[words.length - n].index;
      if (/[^؀-ۿ\s]/.test(line.slice(from).trimEnd())) break;               // no digits, Latin or punctuation inside the phrase
      const sim = keySim(words.slice(-n).map((w) => arKey(w[0])).join(""), key);
      if (sim >= GLOSS.minSim && (!best || sim > best.sim)) best = { sim, start: base + from };
    }
    if (!best) continue;
    const lead = /^(\d)-/.exec(en);                                                   // «سبعة دي هيدرو… (7-dehydro…)»: the number said in words belongs to the same term
    if (lead) { const w = new RegExp(`(?:${lead[1]}|${NUMBER_WORDS[lead[1]] || lead[1]})\\s+$`, "u").exec(text.slice(0, best.start)); if (w) best.start = w.index; }
    out.push({ start: best.start, end: m.index + m[0].length, to: en, why: "gloss" });
  }
  return out;
}

const LETTERS = { "بي": "B", "سي": "C", "دي": "D", "اي": "E", "اف": "F", "جي": "G", "اتش": "H", "كيه": "K", "ال": "L", "ام": "M", "ان": "N", "او": "O", "كيو": "Q", "ار": "R", "اس": "S", "تي": "T", "يو": "U", "اكس": "X", "واي": "Y" };
const CLEAR = new Set(["سي", "اف", "اتش", "ام", "كيو", "ار", "اس", "اكس", "جي", "كيه"]);      // letter names that are not everyday Arabic words
function abbrEdits(text) {
  const out = [], w = [...text.matchAll(AR_WORD)];
  for (let i = 0; i < w.length; i++) {
    let j = i;
    while (j < w.length && LETTERS[normAr(w[j][0])] && (j === i || /^[ \t]+$/.test(text.slice(w[j - 1].index + w[j - 1][0].length, w[j].index)))) j++;
    const run = w.slice(i, j);
    if (run.length >= 3 && run.filter((x) => CLEAR.has(normAr(x[0]))).length >= 2) {
      out.push({ start: run[0].index, end: run[run.length - 1].index + run[run.length - 1][0].length, to: run.map((x) => LETTERS[normAr(x[0])]).join(""), why: "abbreviation" });
      i = j - 1;
    }
  }
  for (const m of text.matchAll(new RegExp(`${B}([A-Z]{2,4}) +(تي|سي|دي|بي)${E}`, "gu"))) out.push({ start: m.index, end: m.index + m[0].length, to: m[1] + LETTERS[m[2]], why: "abbreviation" });
  return out;
}

const NUM = "([0-9٠-٩]+(?:[.,٫][0-9٠-٩]+)?)";
const UNIT_RULES = [
  [`(?:مل|ملي|مللي) ?(?:جرام|غرام)`, "mg"], [`(?:ملي|مللي) ?(?:لتر)`, "mL"], [`(?:مم|ملي ?متر|مللي ?متر) ?(?:زئبق|زئبقي)`, "mmHg"],
];
function unitEdits(text) {
  const out = [];
  for (const [re, to] of UNIT_RULES) for (const m of text.matchAll(new RegExp(`${NUM}( +)(${re})${E}`, "gu"))) out.push({ start: m.index + m[1].length + m[2].length, end: m.index + m[0].length, to, why: "unit" });
  for (const m of text.matchAll(new RegExp(`(فيتامين +)(د|دي)(?= *(?:[،,.؟!:]|$))`, "gmu"))) out.push({ start: m.index + m[1].length, end: m.index + m[0].length, to: "D", why: "vitamin" });
  return out;
}

function joinEdits(text, known) {
  const attested = new Set([...(text.match(/[A-Za-z]{7,}/g) || []), ...known].map((w) => w.toLowerCase()));
  const out = [], re = /(?<![A-Za-z])([A-Za-z]{2,}) ([A-Za-z]{3,})(?![A-Za-z])/g;
  let m;
  while ((m = re.exec(text))) {
    const joined = m[1] + m[2];
    if (attested.has(joined.toLowerCase())) out.push({ start: m.index, end: m.index + m[0].length, to: joined, why: "split-word" });
    else re.lastIndex = m.index + m[1].length;
  }
  return out;
}

/* v4.08 · ONE spelling per Latin word.  The real run wrote «GIt» in one piece and «GIT» in another (and the lecturer says «GIT»).  Words whose spellings differ only by case, when at least one spelling has a capital that is not the first letter
   (an acronym or a mixed-case unit): an ALL-CAPS spelling of a short word (≤ 5 letters: an acronym) wins, then the student's own spelling, then the most frequent one.  «The»/«the», «Colon»/«colon» are never touched. */
const LATIN_WORD = /(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]{1,}(?![A-Za-z0-9])/g;
function caseEdits(text, terms = []) {
  const seen = new Map(), mine = new Set((terms || []).map((t) => String(t)));
  for (const m of text.matchAll(LATIN_WORD)) {
    const k = m[0].toLowerCase(), e = seen.get(k) || { forms: new Map(), at: [] };
    e.forms.set(m[0], (e.forms.get(m[0]) || 0) + 1); e.at.push({ s: m.index, e: m.index + m[0].length, w: m[0] });
    seen.set(k, e);
  }
  const edits = [];
  for (const e of seen.values()) {
    if (e.forms.size < 2) continue;
    const forms = [...e.forms.keys()];
    if (!forms.some((f) => /[A-Z]/.test(f.slice(1)))) continue;                 // only capital-first vs lower-case: ordinary writing
    const owned = forms.find((f) => mine.has(f));
    const caps = forms.filter((f) => /^[A-Z0-9]+$/.test(f) && f.length <= 5 && /[A-Z]{2,}/.test(f));
    const best = caps.length ? caps.sort((a, b) => e.forms.get(b) - e.forms.get(a))[0] : owned || [...e.forms.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
    for (const o of e.at) if (o.w !== best) edits.push({ start: o.s, end: o.e, to: best, why: "case" });
  }
  return edits;
}

export function normalizeSpelling(text, { terms = [] } = {}) {
  let src = String(text || "");
  const edits = [];
  for (const pass of [glossEdits, abbrEdits, unitEdits, (t) => joinEdits(t, terms), (t) => caseEdits(t, terms)]) {
    const found = pass(src).sort((a, b) => a.start - b.start).filter((e, i, all) => !i || e.start >= all[i - 1].end);
    for (const e of found) edits.push({ from: src.slice(e.start, e.end), to: e.to, why: e.why });
    src = applyEdits(src, found).text;
  }
  return { text: src, edits };
}

/* English that was written in Arabic letters and that no dictionary can safely rebuild: transliterated English function words / medical modifiers give it away. */
const MARKERS = new Set(("اوف اند باي ذي ذا ديرنج ديورنج ويذ فروم ديزيز سندروم ستيج ادفانسد ادڤانسد كرونيك اكيوت ليت ايرلي ريتينشن ديفيسي ديفيشنسي ليفل ايفكت فانكشن دكريز انكريز هيانكريز برولونجد ريز كوزيز").split(" ").map(normAr));
const STOP = new Set(("في من علي الي عن ان اللي ده دي ديت هو هي يا بس كده طيب يعني لو لما مش ما ايه عشان بقي تمام اسمها اسمه يبقي مين هنا هناك كلمه خلاص مع او ولا زي بيقولك يقولك قال").split(" ").map(normAr));
export const REVIEW_MAX = 40;                                  // distinct phrases; repeats are counted, not listed twice
export function reviewSpans(text) {
  const src = String(text || ""), w = [...src.matchAll(AR_WORD)].map((m) => ({ s: m.index, e: m.index + m[0].length, n: normAr(m[0]) }));
  const touching = (a, b) => /^[ \t]+$/.test(src.slice(w[a].e, w[b].s));
  const strip = (n) => n.replace(/^(?:وال|بال|ال|و)(?=.{2})/, "");
  /* endings Arabic words do not have: -osis / -asis / -tion / -ing / -ism / -itis / -ectomy */
  const ENDING = /(?:وزيس|وسيس|يزيس|يشن|ينج|يزم|ايتس|كتومي)$/;
  const marked = (i) => { const b = strip(w[i].n); return MARKERS.has(w[i].n) || MARKERS.has(b) || (b.length >= 6 && ENDING.test(b)); };
  const out = [];
  for (let i = 0; i < w.length; i++) {
    if (!marked(i)) continue;
    let a = i, z = i;
    while (a > 0 && i - a < 3 && touching(a - 1, a) && !STOP.has(w[a - 1].n)) a--;
    while (z + 1 < w.length && touching(z, z + 1) && !STOP.has(w[z + 1].n) && (z - i < 2 || marked(z + 1))) { z++; if (marked(z)) i = z; }
    const prev = out[out.length - 1];
    if (prev && w[a].s <= prev.end) { prev.end = Math.max(prev.end, w[z].e); prev.from = src.slice(prev.start, prev.end); }
    else out.push({ start: w[a].s, end: w[z].e, from: src.slice(w[a].s, w[z].e), why: "english-in-arabic" });
    i = Math.max(i, z);
  }
  for (const m of src.matchAll(/(?<![\p{L}\p{N}.])\d+ +([A-Z][a-z]{3,})/gu)) out.push({ start: m.index, end: m.index + m[0].length, from: m[0], why: "number-before-name" });
  const uniq = new Map();
  for (const r of out.sort((a, b) => a.start - b.start)) { const k = normAr(r.from); const u = uniq.get(k); if (u) u.count++; else uniq.set(k, { ...r, count: 1 }); }
  return [...uniq.values()].slice(0, REVIEW_MAX);
}

/* the words after the last sentence mark, when the transcript does not end on one */
export function endLooksCut(text) {
  const t = String(text || "").trimEnd();
  if (!t || /[.!?؟…。]["')\]»]*$/.test(t)) return "";
  return t.split(/[.!?؟…\n]/).pop().trim().slice(-80);
}

/* a piece that wrote far less per second than its neighbours may have skipped speech (it may also be a long silence): listed, never filled in */
export const THIN = { share: 0.35, minPieces: 3, minSecs: 60 };
export function thinPieces(pieces) {
  const rate = pieces.map((p) => p.text.length / Math.max(1, p.to - p.from));
  if (pieces.length < THIN.minPieces) return [];
  const median = [...rate].sort((a, b) => a - b)[Math.floor(rate.length / 2)];
  return pieces.flatMap((p, i) => (p.to - p.from >= THIN.minSecs && rate[i] < median * THIN.share ? [{ piece: i + 1, from: Math.round(p.from), to: Math.round(p.to) }] : []));
}
