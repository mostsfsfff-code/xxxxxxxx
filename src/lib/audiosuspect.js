/* ───────────── v4.07 · local detectors: WHERE a transcript is worth a second look (no request, no token) ─────────────
   Pure and dependency-light.  Every detector only POINTS at a place; none edits the text.  The places become pointed questions for audiocheck.js.
   Honest limits: these are heuristics, they have never been measured against a human reference, and the thresholds are first guesses to be tuned with `npm run asr:eval`. */
import { normAr, gapAfterArticle } from "./audiophon.js";

export const SUSPECT = { maxItems: 12, ctxBefore: 10, ctxAfter: 6, perPair: 2, minLatin: 5, maxDist: 2, sparseRatio: 0.7, minSparseWords: 60 };

/* ── tokens: a word with its place in the text ── */
const TOKEN = /[\p{L}\p{M}ـ][\p{L}\p{M}\p{N}ـ'’-]*/gu;
export function tokenize(text) {
  const out = [];
  for (const m of String(text || "").matchAll(TOKEN)) out.push({ w: m[0], s: m.index, e: m.index + m[0].length });
  return out;
}
const isLatin = (w) => /^[A-Za-z][A-Za-z'’-]*$/.test(w);
const isArabic = (w) => /[\u0600-\u06FF]/.test(w) && !/[A-Za-z]/.test(w);
const ak = (w) => normAr(w).replace(/ـ/g, "");

/* ── the context shown with an item: a few words on each side, on ONE line ── */
function around(text, toks, i, j, { before = SUSPECT.ctxBefore, after = SUSPECT.ctxAfter } = {}) {
  const a = toks[Math.max(0, i - before)], b = toks[Math.min(toks.length - 1, j + after)];
  return {
    before: toks.slice(Math.max(0, i - before), i).map((t) => t.w).join(" "),
    after: toks.slice(j + 1, j + 1 + after).map((t) => t.w).join(" "),
    from: a ? a.s : 0, to: b ? b.e : text.length,
  };
}

/* ───────── D1 · a lonely article: «اسمها ال دي بتبني العظم» — the noun after «ال» was dropped ───────── */
export function loneArticleItems(text) {
  const src = String(text || ""), toks = tokenize(src), out = [];
  for (let i = 0; i < toks.length; i++) {
    const k = ak(toks[i].w);
    if (!/^(?:و|ف|ب|ل|ك)?ال$/.test(k)) continue;
    const nx = toks[i + 1];
    if (nx && nx.s === toks[i].e) continue;                                    // «الـ» glued to its word
    if (!gapAfterArticle(src.slice(toks[i].e))) continue;                       // a hesitation, a restart or an English noun is not a gap (audiophon.gapAfterArticle)       // «الـ» glued to its word, or «الـ Calcitonin»: the English noun IS the noun
    out.push({ kind: "lone_al", span: toks[i].w, start: toks[i].s, end: toks[i].e, ...around(src, toks, i, i) });
  }
  return out;
}

/* ───────── D2 · English written in Arabic letters ─────────
   Closed class of English FUNCTION words as an Arabic-speaking transcriber spells them.  Words that are also ordinary Arabic (ذي، ذات، فور، إن، أن، تو، وين، باي …) are NOT here on purpose. */
const FUNC = new Set(`از ذا ذيس ذيز ذات‑x ثرو اوف اند ايز ويذ ويث ويتش هاو وات ذان ذير ذاي ايف وير ويل هاف هيز بيكوز دوز دون‑x ايت‑x فرم ذوز ذيم ثان وين‑x اور‑x ايفن ماي يور اور ايتس ايتس اون‑x`.split(/\s+/).filter((x) => !x.endsWith("‑x")).map(ak));
const SUFFIX = /(?:يشن|ايشن|يشنز|ينج|ليتي|ريتي|ميتي)$/;
const isEnPhonetic = (w) => { const k = ak(w); return isArabic(w) && (FUNC.has(k) || (k.length >= 3 && /^[وف]/.test(k) && FUNC.has(k.slice(1))) || (k.length >= 6 && SUFFIX.test(k))); };
export const isEnglishFunctionWord = (w) => FUNC.has(ak(w));

/* a run = ≥ 2 English-sounding tokens with at most ONE other token between neighbours («إز إنديوس ثرو ذا أكشن») */
export function arEnRunItems(text, { minHits = 2, maxGap = 1 } = {}) {
  const src = String(text || ""), toks = tokenize(src), out = [];
  let i = 0;
  while (i < toks.length) {
    if (!isEnPhonetic(toks[i].w)) { i++; continue; }
    let last = i, hits = 1, j = i + 1;
    while (j < toks.length && j - last <= maxGap + 1) { if (isEnPhonetic(toks[j].w)) { last = j; hits++; } j++; }
    if (hits >= minHits) out.push({ kind: "ar_en_run", span: src.slice(toks[i].s, toks[last].e), start: toks[i].s, end: toks[last].e, hits, ...around(src, toks, i, last) });
    i = last + 1;
  }
  return out;
}

/* ───────── D3 · a medical term that may be its look-alike ───────── */
/* acoustically CLOSE pairs only («a|b|stake»): h = the meaning flips (asked even when the other word is not in the student's files), m = asked only when the other word IS in the files */
const PAIRS_RAW = `
tetany|tetanus|h
bolus|bubbles|h
bolus|bolos|m
osteoblast|osteoclast|h
osteoblast|osteocyte|h
osteoclast|osteocyte|h
hypocalcemia|hypercalcemia|h
hyponatremia|hypernatremia|h
hypokalemia|hyperkalemia|h
hypoglycemia|hyperglycemia|h
hypotension|hypertension|h
hypothermia|hyperthermia|h
hypothyroidism|hyperthyroidism|h
hypotonic|hypertonic|h
hypoxia|hypoxemia|m
hypoventilation|hyperventilation|h
hypoplasia|hyperplasia|h
hypotrophy|hypertrophy|h
hypovolemia|hypervolemia|h
hypophosphatemia|hyperphosphatemia|h
hypomagnesemia|hypermagnesemia|h
hypoparathyroidism|hyperparathyroidism|h
hypopituitarism|hyperpituitarism|h
hypoaldosteronism|hyperaldosteronism|h
hypoalbuminemia|hyperalbuminemia|h
hypolipidemia|hyperlipidemia|h
abduction|adduction|h
afferent|efferent|h
agonist|antagonist|h
anabolism|catabolism|h
anabolic|catabolic|h
supination|pronation|h
inspiration|expiration|h
dysphagia|dysphasia|m
aphagia|aphasia|m
aphasia|apraxia|m
ileum|ilium|h
ileus|ilium|m
ischium|ilium|m
carpal|tarsal|m
carpals|tarsals|m
metacarpal|metatarsal|h
metacarpals|metatarsals|h
calcitonin|calcitriol|h
calcitriol|calcidiol|m
cortisol|cortisone|m
ureter|urethra|h
hemostasis|homeostasis|h
infarction|infection|h
infarct|infect|m
ischemia|anemia|m
ischemia|hemia|m
sclerosis|stenosis|m
stenosis|stasis|m
thrombus|embolus|m
thrombosis|embolism|m
arthritis|arthrosis|m
arthroplasty|arthroscopy|m
osteomalacia|osteoporosis|h
osteopenia|osteoporosis|h
osteomyelitis|osteoarthritis|m
osteitis|osteoma|m
myocarditis|pericarditis|h
pericardium|myocardium|m
endocardium|myocardium|m
endocardium|endocarditis|h
myocardium|myocarditis|m
pericardium|pericarditis|m
nephritis|nephrosis|m
nephron|neuron|m
glycolysis|glycogenolysis|h
glycogenesis|gluconeogenesis|h
glycogenolysis|glycogenesis|h
lipolysis|lipogenesis|h
anuria|oliguria|m
dysuria|dystonia|m
hematuria|hemoptysis|m
hemoptysis|hematemesis|m
dyspnea|dyspepsia|m
apnea|dyspnea|m
diuresis|diaphoresis|m
emphysema|empyema|m
pneumonia|pneumothorax|m
pneumothorax|hemothorax|m
hemothorax|hydrothorax|m
colostomy|ileostomy|m
gastrectomy|gastrostomy|m
insulin|inulin|m
adrenaline|noradrenaline|m
epinephrine|norepinephrine|h
dopamine|dobutamine|m
digoxin|digitoxin|m
quinine|quinidine|m
prednisone|prednisolone|m
hydralazine|hydroxyzine|m
clonidine|clonazepam|m
cystitis|cystocele|m
vasodilation|vasodilatation|m
vasodilator|vasoconstrictor|h
bronchodilator|bronchoconstrictor|h
tachycardia|bradycardia|h
tachypnea|bradypnea|h
leukocytosis|leukopenia|h
erythrocytosis|erythropenia|m
thrombocytosis|thrombocytopenia|h
lymphocyte|lymphocytes|m
monocyte|monocytes|m
neutropenia|neutrophilia|h
polycythemia|polydipsia|m
hepatitis|hepatic|m
cirrhosis|cyanosis|m
cyanosis|jaundice|m
gastritis|gastroenteritis|m
colitis|colic|m
enteritis|enteric|m
appendicitis|appendectomy|m
cholecystitis|cholecystectomy|m
cholelithiasis|choledocholithiasis|m
cholestasis|cholesteatoma|m
pharynx|larynx|h
laryngitis|pharyngitis|m
trachea|trachoma|m
bronchus|bronchiole|m
alveolus|alveoli|m
cervical|cervix|m
uterus|ureter|m
oviduct|oviduct|m
ovum|ova|m
sperm|spermatid|m
testes|testis|m
progesterone|pregnenolone|m
estradiol|estriol|m
thyroxine|thyronine|m
thyroid|thymus|m
parathyroid|parotid|m
pituitary|pineal|m
adrenal|renal|m
medulla|meninges|m
cortex|cortisol|m
cerebrum|cerebellum|h
cerebral|cerebellar|h
hypothalamus|thalamus|h
sympathetic|parasympathetic|h
sympathetic|empathetic|m
dendrite|dendritic|m
axon|axion|m
synapse|synopsis|m
acetylcholine|acetylcholinesterase|m
cholinergic|adrenergic|m
muscarinic|nicotinic|m
mitosis|meiosis|h
mitosis|miosis|m
miosis|mydriasis|m
meiosis|meiotic|m
`;
export const PAIRS = Object.freeze(PAIRS_RAW.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [a, b, s] = l.split("|"); return { a, b, stake: s }; }).filter((p) => p.a !== p.b));
const PARTNERS = (() => { const m = new Map(); for (const p of PAIRS) { for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) { if (!m.has(x)) m.set(x, []); m.get(x).push({ other: y, stake: p.stake }); } } return m; })();

export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < best) best = cur[j]; }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/* lexicon = the student's terms (and any other trusted English words): phrases are split into words, everything lower-cased */
export function lexiconWords(terms) {
  const set = new Set();
  for (const t of terms || []) for (const w of String(t).toLowerCase().split(/[^a-z'’-]+/)) if (w.length >= 3) set.add(w);
  return set;
}

const matchCase = (like, w) => (/^[A-Z]{2,}$/.test(like) ? w.toUpperCase() : /^[A-Z]/.test(like) ? w[0].toUpperCase() + w.slice(1) : w);

export function termChoiceItems(text, { terms = [], max = SUSPECT.perPair } = {}) {
  const src = String(text || ""), toks = tokenize(src), lex = lexiconWords(terms), lexList = [...lex].filter((w) => w.length >= SUSPECT.minLatin);
  const seen = new Map(), out = [];
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i].w;
    if (!isLatin(w) || w.length < SUSPECT.minLatin) continue;
    const t = w.toLowerCase().replace(/['’-]+$/, "");
    const cands = [];
    for (const p of PARTNERS.get(t) || []) if (!(lex.has(t) && !lex.has(p.other))) cands.push({ other: p.other, pri: lex.has(p.other) ? 0 : p.stake === "h" ? 1 : 2, why: "pair" });
    if (!lex.has(t)) for (const e of lexList) if (e !== t && e[0] === t[0] && editDistance(t, e, SUSPECT.maxDist) <= SUSPECT.maxDist) cands.push({ other: e, pri: 0, why: "near" });
    if (!cands.length) continue;
    cands.sort((x, y) => x.pri - y.pri);
    const c = cands[0];
    if (c.pri === 2 && !lex.has(c.other)) continue;                       // a medium-stake pair counts only when the student's files mention the other word
    const key = `${t}|${c.other}`;
    if ((seen.get(key) || 0) >= max) continue;
    seen.set(key, (seen.get(key) || 0) + 1);
    out.push({ kind: "term_choice", span: w, start: toks[i].s, end: toks[i].e, options: [w, matchCase(w, c.other)], pri: c.pri, why: c.why, ...around(src, toks, i, i) });
  }
  return out;
}

/* ───────── D4 · a piece that holds too few words for the speech it carries ─────────
   pieces: [{ words, secs }] (secs = speech seconds when the packer knows them, otherwise the length of the piece).  → indexes below `ratio` × the median density. */
export function sparsePieces(pieces, { ratio = SUSPECT.sparseRatio, minWords = SUSPECT.minSparseWords } = {}) {
  const dens = (pieces || []).map((p) => (p && p.secs > 5 ? p.words / p.secs : null));
  const ok = dens.filter((d) => d !== null).sort((a, b) => a - b);
  if (ok.length < 3) return [];
  const median = ok[Math.floor(ok.length / 2)];
  const out = [];
  dens.forEach((d, i) => { if (d !== null && pieces[i].words >= 0 && d < median * ratio && median * pieces[i].secs - pieces[i].words >= minWords) out.push({ piece: i, density: +d.toFixed(3), median: +median.toFixed(3), missingWords: Math.round(median * pieces[i].secs - pieces[i].words) }); });
  return out;
}
/* the seconds of SPEECH in [from, to] (from the per-second speech share), or the plain length when it is not known */
export function speechSecs(from, to, voiced) {
  if (!voiced || !voiced.length || !(to > from)) return Math.max(0, to - from);
  let sum = 0;
  for (let s = Math.max(0, Math.floor(from)); s < Math.min(voiced.length, Math.ceil(to)); s++) sum += Math.max(0, Math.min(s + 1, to) - Math.max(s, from)) * (voiced[s] || 0);
  return sum;
}
export const countWords = (text) => (String(text || "").match(/\S+/g) || []).length;

/* ───────── everything for one piece of text, strongest first, at most `maxItems`, no two overlapping ───────── */
const RANK = { term_choice: 0, lone_al: 1, ar_en_run: 2 };
export function suspectItems(text, { terms = [], maxItems = SUSPECT.maxItems, kinds = ["term_choice", "lone_al", "ar_en_run"] } = {}) {
  let all = [];
  if (kinds.includes("term_choice")) all = all.concat(termChoiceItems(text, { terms }));
  if (kinds.includes("lone_al")) all = all.concat(loneArticleItems(text));
  if (kinds.includes("ar_en_run")) all = all.concat(arEnRunItems(text));
  all.sort((x, y) => (x.pri ?? 1) - (y.pri ?? 1) || RANK[x.kind] - RANK[y.kind] || x.start - y.start);
  const kept = [];
  for (const it of all) { if (kept.length >= maxItems) break; if (kept.some((k) => it.start < k.end && it.end > k.start)) continue; kept.push(it); }
  return kept.sort((x, y) => x.start - y.start).map((it, id) => ({ ...it, id }));
}
