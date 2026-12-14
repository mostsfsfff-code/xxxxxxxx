/* ───────────── v3.94 · local phonetic corrector: Arabic letters that SOUND like an English medical term → the term ─────────────
   A weak speech model hears «Taenia coli» and writes «تينيا كولاي». No request is needed to see that: both have the same CONSONANT SKELETON (T-N-K-L). This module, pure and offline:

     1. turns an Arabic word (or 1–4 consecutive words) and every English dictionary term into the same short «sound key» (vowels dropped, look-alike consonants merged:
        ب/p/b, ك/ق/k/hard c, ج/غ/g, س/ص/soft c/s/z, ف/v/ph …);
     2. peels the Arabic prefixes off the first word (الـ، و، ف، ب، ل، ك and their combinations: والـ، بالـ، للـ …) and puts them back in front of the English term;
     3. compares the keys with a weighted edit distance and gives every window one of THREE verdicts:
          confirmed — an exact curated spelling, or a near-perfect sound match to ONE term that is clearly better than every other  → corrected here, no request, no token;
          ambiguous — a plausible sound match with a few candidate terms                                                         → handed to GER (audioger.js), which only CHOOSES among them;
          weak      — anything below that                                                                                         → left exactly as it was.
     4. never invents: a term is written only where Arabic letters sounding like it are really in the text, and only a term of the dictionary / the student's own files can be written.

   Everything works on the ORIGINAL text by position (no string search), so the same Arabic word that is real Arabic elsewhere is never touched. */

import { BASE_DICT, parseDict } from "./audiodict.js";
import { isEasy } from "./parse.js";
import { ARCOMMON } from "../data/arcommon.js";

/* Why so strict: the sound key has no vowels, so a short key is shared by many ordinary Arabic words (measured: «بالاسم» and «Plasma» have the SAME key).
   A term is therefore trusted by sound alone only when its key is long; a short key needs EVIDENCE that the lecture really contains the term: the curated spelling, the same term
   written in Latin letters elsewhere in this transcript, or the term being in the student's own files («supported»). Everything else that sounds close goes to GER, which reads the sentence. */
export const PHON = {
  strict: { confirm: 0.92, confirmKey: 6, maybe: 0.8, maybeKey: 4 },                 // a term with no evidence in this lecture
  supported: { confirmLong: 0.88, confirmShort: 0.95, shortKey: 4, minKey: 3, maybe: 0.75 },   // a term the lecture itself shows (Latin mention / student's files)
  ctxConfirm: 0.9,      // a term taken from the student's files is not curated: a little more than the dictionary's own
  margin: 0.06,         // the best term must beat the runner-up by this much to be confirmed
  maxWords: 4,
  maxCands: 3,
  prefixPenalty: 0.04,  // a lone و/ف/ب/ل/ك may be part of the word: reading the word WITHOUT the prefix wins a tie
};

/* ── Arabic → sound key ── */
const TASHKEEL = /[\u064B-\u065F\u0670\u0640]/g;
export const normAr = (s) => String(s || "").replace(TASHKEEL, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/ء/g, "").replace(/پ/g, "ب").replace(/ڤ/g, "ف").replace(/گ/g, "ج").replace(/چ/g, "ش");
const AR_KEY = { ب: "B", ت: "T", ث: "S", ج: "G", ح: "H", خ: "K", د: "D", ذ: "D", ر: "R", ز: "S", س: "S", ش: "X", ص: "S", ض: "D", ط: "T", ظ: "S", غ: "G", ف: "F", ق: "K", ك: "K", ل: "L", م: "M", ن: "N", ه: "H" };
const collapse = (k) => k.replace(/(.)\1+/g, "$1");
export const arKey = (s) => { let k = ""; for (const ch of normAr(s)) if (AR_KEY[ch]) k += AR_KEY[ch]; return collapse(k); };

/* ── English → sound key ── */
export function enKey(term) {
  let s = String(term || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim(), k = "";
  for (const w of s.split(" ")) {
    let x = w.replace(/^(ps)/, "s").replace(/^(kn|gn|pn)/, "n").replace(/^wr/, "r");
    for (let i = 0; i < x.length; i++) {
      const c = x[i], d = x[i + 1] || "", two = c + d;
      if (two === "ph") { k += "F"; i++; continue; }
      if (two === "ch") { k += "K"; i++; continue; }
      if (two === "sh") { k += "X"; i++; continue; }
      if (two === "th") { k += "T"; i++; continue; }
      if (two === "ck") { k += "K"; i++; continue; }
      if (two === "gh") { k += "G"; i++; continue; }
      if (two === "qu") { k += "K"; i++; continue; }
      if (c === "c") { k += /[eiy]/.test(d) ? "S" : "K"; continue; }
      if (c === "x") { k += "KS"; continue; }
      if (c === "p" || c === "b") { k += "B"; continue; }
      if (c === "t") { k += "T"; continue; }
      if (c === "d") { k += "D"; continue; }
      if (c === "g" || c === "j") { k += "G"; continue; }
      if (c === "k" || c === "q") { k += "K"; continue; }
      if (c === "s" || c === "z") { k += "S"; continue; }
      if (c === "f" || c === "v") { k += "F"; continue; }
      if (c === "m") { k += "M"; continue; }
      if (c === "n") { k += "N"; continue; }
      if (c === "l") { k += "L"; continue; }
      if (c === "r") { k += "R"; continue; }
      if (c === "h") { k += "H"; continue; }
      /* a e i o u y w: vowels, dropped */
    }
  }
  return collapse(k);
}

/* ── weighted edit distance on keys (table-driven; early exit once the best possible result is already below the bar) ── */
const LETTERS = "BTDSXKGFMNLRH", CODE = {}; for (let i = 0; i < LETTERS.length; i++) CODE[LETTERS[i]] = i;
const NL = LETTERS.length;
const COST = new Float64Array(NL * NL).fill(1), GAP = new Float64Array(NL).fill(1);
for (let i = 0; i < NL; i++) COST[i * NL + i] = 0;
GAP[CODE.H] = 0.7;
for (const [pair, c] of Object.entries({ KG: 0.4, TD: 0.4, SX: 0.5, KX: 0.5, BF: 0.6, HK: 0.5, MN: 0.7, LR: 0.7, SD: 0.8, ST: 0.8 })) { COST[CODE[pair[0]] * NL + CODE[pair[1]]] = c; COST[CODE[pair[1]] * NL + CODE[pair[0]]] = c; }
const toCodes = (k) => { const o = new Uint8Array(k.length); for (let i = 0; i < k.length; i++) o[i] = CODE[k[i]]; return o; };
let _prev = new Float64Array(64), _cur = new Float64Array(64);
function distCodes(a, b, maxDist) {
  const la = a.length, lb = b.length;
  if (lb + 1 > _prev.length) { _prev = new Float64Array(lb + 8); _cur = new Float64Array(lb + 8); }
  let prev = _prev, cur = _cur;
  prev[0] = 0; for (let j = 1; j <= lb; j++) prev[j] = prev[j - 1] + GAP[b[j - 1]];
  for (let i = 1; i <= la; i++) {
    const ai = a[i - 1], ga = GAP[ai], row = ai * NL;
    cur[0] = prev[0] + ga; let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const bj = b[j - 1];
      let v = prev[j - 1] + COST[row + bj]; const x = prev[j] + ga; if (x < v) v = x; const y = cur[j - 1] + GAP[bj]; if (y < v) v = y;
      cur[j] = v; if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return Infinity;
    const t = prev; prev = cur; cur = t;
  }
  return prev[lb];
}
export const keyDistance = (a, b, maxDist = Infinity) => distCodes(toCodes(a), toCodes(b), maxDist);
export const keySim = (a, b, minSim = 0) => {
  if (!a.length && !b.length) return 1;
  const m = Math.max(a.length, b.length), d = keyDistance(a, b, (1 - minSim) * m);
  return d === Infinity ? 0 : 1 - d / m;
};
const hist = (k) => { const h = new Uint8Array(NL); for (let i = 0; i < k.length; i++) h[CODE[k[i]]]++; return h; };
/* a cheap lower bound: every letter that one key has more of than the other costs at least 0.4 (the cheapest substitution) */
const histBound = (ha, hb) => { let d = 0; for (let i = 0; i < NL; i++) d += ha[i] > hb[i] ? ha[i] - hb[i] : hb[i] - ha[i]; return (d / 2) * 0.4; };

/* v4.04 · ق ع ح خ are not used to write an English word in Arabic letters: a word that has one IS Arabic (it shares the sound key of ك / ه, so «قلنا» = K-L-N = «Colon»).
   Curated spellings (the dictionary's own aliases) are matched before this. */
export const ARABIC_ONLY = /[قعحخ]/;

/* v4.10 · ordinary Arabic words that are ALSO how the lecturer's English sounds in Arabic letters: «بلد» (a country) for «blood», «رايت» (I saw) for «right», «تو» (just now) for «two».
   They become English only when an English word stands right next to them («بلد deoxygenated», «رايت atrium»). */
export const HOMOGRAPH = new Set(["بلد", "رايت", "تو"].map((w) => normAr(w)));
/* v5.0 · ORDINARY ARABIC, by corpus: the words that are very frequent in dialect text (src/data/arcommon.js, from the CAMeL frequency lists).  The sound key of «ثلث» (one third) is «SLS» = «cells», that of «أنتم» is «NTM» = «Anatomy»:
   a hand list of such words is never complete, the corpus is.  A word whose stem (after the usual clitics) is in the list is never turned into English by sound alone — only by an explicit dictionary alias or an English word right next to it. */
let _ord = null, _gate = true;
export const setOrdinaryGate = (on) => { _gate = !!on; };
const ORD_PRE = ["", "و", "ف", "ب", "ل", "ك", "ال", "وال", "بال", "لل", "فال", "كال", "ولل", "وب", "ول", "بي", "وبي", "بت", "هي", "هت", "هن", "بن", "ه", "ح", "م", "ما", "مب", "وه", "وبت", "يت", "ا", "وا", "لا", "ولا"];
const ORD_SUF = ["", "ه", "ها", "هم", "ك", "كم", "ي", "نا", "ش", "وا", "ون", "ات", "ين", "ان", "ته", "تها", "تك", "هما", "يه", "تي"];
export function isOrdinaryArabic(token) {
  if (!_gate) return false;
  if (!_ord) _ord = new Set(ARCOMMON.split(" "));
  const k = normAr(String(token || "")).replace(/[^\u0621-\u064A]/g, "");
  if (k.length < 2) return false;
  for (const p of ORD_PRE) {
    if (p && !k.startsWith(p)) continue;
    const r = k.slice(p.length);
    for (const sfx of ORD_SUF) {
      if (sfx && !r.endsWith(sfx)) continue;
      const st = sfx ? r.slice(0, r.length - sfx.length) : r;
      if ((st.length >= 3 || (!p && !sfx && st.length >= 2)) && _ord.has(st)) return true;
    }
  }
  return false;
}
export function nearLatin(src, s, e) { return /[A-Za-z]{3,}[\s\u0640]*(?:[\u0621-\u064A]{1,3}[\s\u0640]+)?$/.test(src.slice(Math.max(0, s - 40), s)) || /^[\s\u0640]*(?:[\u0621-\u064A]{1,3}[\s\u0640]+){0,2}[A-Za-z]{3,}/.test(src.slice(e, e + 40)); }

/* v4.08 · a detached article («ال» / «الـ» with a space after it) is a GAP only when what follows cannot be its noun: the end of the text, a punctuation mark, an ordinary function word («اسمها ال دي بتبني»), or a verb form («ال بتبني»).
   Before a content word («الـ مرض ده», «الـ جسمنا», «الـ غدة») it is the lecturer hesitating; before another «ال…» word («الـ السنان», «الـ الغدد») it is a restart; before an English word the English word IS the noun.
   `next` = the text after the article. */
export function gapAfterArticle(next) {
  const m = /^[ \t\u00A0]*([^\s]*)/.exec(String(next || ""));
  const w = m ? m[1] : "";
  if (!w || /^[.,;:!?؟،…\-–—)\]»"']/.test(w) || /[\r\n]/.test(String(next || "").slice(0, (m ? m[0].length : 0)))) return true;     // nothing / punctuation / a new line
  if (/^[A-Za-z0-9]/.test(w)) return false;                                         // the English noun
  const n = normAr(w.replace(/[^\u0621-\u064A]/g, ""));          // letters only: «دي،» is «دي»
  if (!n) return true;
  if (/^(?:و|ف|ب|ل|ك)?ال[\u0621-\u064A]/.test(n)) return false;                   // a restart
  if (COMMON.has(n)) return true;                                                    // a function word cannot be the noun
  if (/^(?:بي|بت|بن|هي|هت|هن|مش|ما|لم|لن)[\u0621-\u064A]{2,}/.test(n)) return true;   // a verb form
  return false;                                                                      // a content word: a hesitation
}

/* ordinary Arabic words (classroom Egyptian + MSA) that may never START or END a window: they are Arabic, whatever they sound like */
const COMMON = new Set(("في من علي الي عن ان انه انها اللي ده دي دول ايه ازاي ليه لما لو لان بس كده كدا يعني طيب خلاص بعد قبل بين مع عند كل بعض كمان تاني اول اخر هنا هناك هو هي هم احنا انا انت " +
  "حاجه حاجات زي مثل لازم ممكن يكون كان كانت بيكون نقول قول قال شوف شوفوا تعالوا خلينا يلا اه لا ايوه نعم طب ماشي تمام صح غلط كويس حلو كبير صغير كتير قليل شويه دلوقتي النهارده بكره " +
  "الدرس المحاضره الجزء الشرح مهم مهمه كلام سؤال جواب الطلبه الدكتور دكتور بتاع بتاعه جسم الجسم عضو العضو قلب القلب كبد الكبد الكبد كلي الكلي كلاوي رئه الرئه معده المعده امعاء الامعاء " +
  "دم الدم شريان الشريان وريد الوريد عظم العظم عضله العضله اعصاب العصب مخ المخ راس الراس بطن البطن صدر الصدر ايد رجل الرجل ضغط الضغط ضغط داخل خارج فوق تحت قدام ورا يمين شمال " +
  "زي كدا ده دي برضه ايضا لكن لكنه حيث بحيث بينما عندما اذا اذن ثم هذا هذه ذلك تلك الذي التي الذين وهو وهي وهم فهو فهي بهذا بذلك").split(/\s+/).filter(Boolean));

/* ── prefixes peeled off the FIRST Arabic word (longest first) ── */
const PREFIXES = ["وبال", "فبال", "ولل", "فلل", "وكال", "وبال", "وال", "فال", "بال", "كال", "لل", "ال", "وب", "فب", "ول", "فل", "وك", "فك", "و", "ف", "ب", "ل", "ك"];
const isArticle = (p) => p.endsWith("ال") || p.endsWith("لل");
const attach = (p, en) => (!p ? en : isArticle(p) || /^[بلك]$/.test(p) || p.length > 1 ? `${p}ـ ${en}` : `${p} ${en}`);

/* ── the dictionary index ── */
function makeIndex(dict) {
  const entries = [], aliasMap = new Map(), byLen = new Map();
  for (const e of dict) {
    const key = enKey(e.en); if (!key) continue;
    const row = { en: e.en, words: e.words, key, codes: toCodes(key), hist: hist(key), lower: e.en.toLowerCase(), ctx: !!e.ctx, lec: e.lec || 0 };
    entries.push(row);
    for (const a of e.aliases || []) aliasMap.set(normAr(a).replace(/\s+/g, " ").replace(/^ال(?=.{3})/, ""), row);   // an alias is stored WITHOUT its article: the prefix step peels «ال» off the heard word and puts it back
    if (!byLen.has(key.length)) byLen.set(key.length, []);
    byLen.get(key.length).push(row);
  }
  return { entries, aliasMap, byLen };
}
/* v3.96 · Arabic loanwords the lecturer says as Arabic: they stay in Arabic letters, whatever English word they sound like */
export const LOAN = new Set("كالسيوم فيتامين هرمون بروتين هيدروجين اكسجين كربون فوسفور فسفور فوسفات فوسفيت صوديوم بوتاسيوم ماغنسيوم انزيم جلوكوز دكتور كيلو جرام لتر متر".split(" "))
/* v4.08 · the real run turned «أنتم» (you, plural) into «Anatomy»: the sound key drops vowels, and «ntm» is the key of both.  A longer closed list of ordinary words that never become an English term. */
for (const w of ("انتم انتوا انتو انتي انتما هما همه نحن انتا ايوه ايوا لا نعم مين فين امتي كام عشان علشان لانه لكن لكنه بدل غير غيره حتي برضه برضو دلوقتي النهارده امبارح بكره الناس ناس حاجه حاجات شيء حد حدا اي قدام ورا تحت فوق جوه برا بره جنب نفس زي زيه زيها كبير صغير كتير قليل شويه حلو وحش كويس تمام صح غلط دا ديه دوله بقي بيبقي هيبقي كان كانت يكون هيكون عندي عندك عنده عندها عندنا عندهم قال قالت يقول بيقول هقول هنقول اقول قولنا قلنا عارفين عارف عارفه تعرفوا شايفين شايف شفت بنشوف نشوف خد خدوا خدنا ياخد بياخد اعمل عملنا بعمل نعمل بنعمل دم جزء جزئين تلات اتنين واحد حاجتين طب ايوه يلا اهو اهي ممكن لازم مش مفيش فيه فيها فيهم منه منها منهم ليهم ليه عليه عليها عليهم بيه بيها بيهم معاه معاها معاهم").split(" ")) COMMON.add(normAr(w));;
const isLoan = (n) => LOAN.has(n.replace(/^(?:وبال|وال|فال|بال|كال|لل|ال|و|ب|ف|ل)(?=.{3})/, "").replace(/(?:ات|يه|ه)$/, "")) || LOAN.has(n.replace(/^(?:وبال|وال|فال|بال|كال|لل|ال|و|ب|ف|ل)(?=.{3})/, ""));

/* v3.96 · the lecture's OWN vocabulary: telling English words this very transcript already wrote in Latin letters (any specialty, no dictionary needed).
   A word written once may itself be a mishearing, so it can only be offered to GER; written twice or more, it may confirm a long, exact sound match. */
export function lectureTerms(text, { max = 120 } = {}) {
  const seen = new Map();
  for (const w of String(text || "").match(/(?<![A-Za-z0-9-])[A-Za-z]{5,}(?![A-Za-z0-9-])/g) || []) {
    const k = w.toLowerCase(), e = seen.get(k);
    if (e) e.n++; else if (!isEasy(w)) seen.set(k, { en: w, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, max);
}
/* short sound keys («Calcium», «severe», «hormone») collide with ordinary Arabic words: a lecture word is only matched through a long key */
export const LECTURE = { confirm: 0.99, confirmKey: 5, maybe: 0.84, maybeKey: 5 };

const WORD_AR = /[\u0621-\u063A\u0641-\u064A\u0671\u067E\u06A4\u06AF\u0686\u064B-\u065F\u0670\u0640]+/g;

/* a corrector over the base dictionary + extras (strings "Term" / "Term | عربي ; عربي", or the English terms of the student's own files, which are `ctx`) */
export function createCorrector({ extra = [], ctxTerms = [], dict = BASE_DICT } = {}) {
  const all = [...dict, ...parseDict(extra.join("\n"))];
  const seen = new Set(all.map((e) => e.en.toLowerCase()));
  for (const t of ctxTerms || []) {
    const en = String(t || "").replace(/\s+/g, " ").trim();
    if (en.length < 5 || !/^[A-Za-z][A-Za-z' -]+$/.test(en) || seen.has(en.toLowerCase())) continue;
    seen.add(en.toLowerCase()); all.push({ en, words: en.split(" ").length, aliases: [], ctx: true });
  }
  let idx = makeIndex(all), memo = new Map();
  const baseIdx = idx;

  const SCORE_MIN = 0.7;
  const scoreKey = (key) => {                                           // key → [{ row, sim }] best first (memoised: a lecture repeats its words)
    if (memo.has(key)) return memo.get(key);
    const L = key.length, span = Math.max(1, Math.ceil(L * 0.3)), hk = hist(key), kc = toCodes(key), out = [];
    for (let len = Math.max(1, L - span); len <= L + span; len++) for (const row of idx.byLen.get(len) || []) {
      const m = Math.max(L, len);
      if (histBound(hk, row.hist) > (1 - SCORE_MIN) * m) continue;
      const d = distCodes(kc, row.codes, (1 - SCORE_MIN) * m); if (d === Infinity) continue; const sim = 1 - d / m; if (sim >= SCORE_MIN) out.push({ row, sim });
    }
    out.sort((x, y) => y.sim - x.sim);
    const top = out.slice(0, 6); memo.set(key, top); return top;
  };

  /* text → { confirmed, ambiguous, weak, ms }; every item: { start, end, from, to?, cands?, sim, words } in the coordinates of `text` */
  function analyze(text, { maxWindows = 60000 } = {}) {
    const t0 = Date.now(), src = String(text || ""), toks = [];
    /* v3.96 · add this lecture's own words, and find out whether the built-in dictionary belongs to this specialty at all */
    const own = lectureTerms(src), known = new Set(all.map((e) => e.en.toLowerCase()));
    const extraRows = own.filter((o) => !known.has(o.en.toLowerCase())).map((o) => ({ en: o.en, words: 1, aliases: [], lec: o.n }));
    idx = extraRows.length ? makeIndex([...all, ...extraRows]) : baseIdx; memo = new Map();
    const evidence = [...new Set([...own.map((o) => o.en.toLowerCase()), ...(ctxTerms || []).map((x) => String(x).toLowerCase())])];
    const dictWords = new Set(dict.flatMap((e) => e.en.toLowerCase().split(" ")));
    const offDomain = evidence.length >= 12 && evidence.filter((x) => dictWords.has(x)).length / evidence.length < 0.15;
    let m; WORD_AR.lastIndex = 0;
    while ((m = WORD_AR.exec(src))) toks.push({ s: m.index, e: m.index + m[0].length, raw: m[0], n: normAr(m[0]) });
    const joined = (i, j) => !/[\r\n]/.test(src.slice(toks[i].e, toks[j].s)) && /^[ \t\u00A0]*$/.test(src.slice(toks[i].e, toks[j].s));   // only spaces between: one phrase
    const lowerSrc = src.toLowerCase();
    const support = new Set();                                          // terms the lecture itself shows: written in Latin letters elsewhere in this transcript, or in the student's files
    for (const row of idx.entries) { if (row.ctx) { support.add(row); continue; } const at = lowerSrc.indexOf(row.lower); if (at >= 0 && !/[a-z]/.test(lowerSrc[at - 1] || "") && !/[a-z]/.test(lowerSrc[at + row.lower.length] || "")) support.add(row); }
    const found = []; let windows = 0, weak = 0;
    for (let i = 0; i < toks.length; i++) {
      if (!toks[i].n) continue;
      let last = i;
      for (let n = 1; n <= PHON.maxWords && i + n - 1 < toks.length; n++) {
        const j = i + n - 1;
        if (n > 1) { if (!joined(j - 1, j) || !toks[j].n) break; last = j; }
        if (++windows > maxWindows) break;
        const first = toks[i], lastTok = toks[j];
        const stem = first.n.replace(/^(?:و|ف)?(?:ب|ل|ك)?(?:ال)?/, "") || first.n;        // v4.10: «وأنتم» is «و» + «أنتم»: the ordinary-word and length checks look at the stem, whatever prefix was glued
        if (n === 1 && COMMON.has(stem)) break;
        const variants = [{ p: "", rest: first.n, pen: 0 }];
        for (const p of PREFIXES) if (first.n.startsWith(p) && first.n.length - p.length >= 2) variants.push({ p, rest: first.n.slice(p.length), pen: isArticle(p) ? 0.01 : PHON.prefixPenalty });
        const tail = []; for (let q = i + 1; q <= j; q++) tail.push(toks[q].n);
        let best = null;
        for (const v of variants) {
          const phrase = [v.rest, ...tail].join(" ");
          const al = idx.aliasMap.get(phrase);
          if (al) { best = { sim: 1, row: al, v, alias: true, cands: [{ row: al, sim: 1 }] }; break; }
          if (v.rest.length < 3) continue;                       // v4.10: a two-letter rest («تو» after «وال») is looked up as an alias only
          if (ARABIC_ONLY.test(phrase)) continue;                // v4.04: «قلنا» is not «Colon», whatever the sound keys say
          if (COMMON.has(v.rest) && n === 1) continue;
          const key = collapse([v.rest, ...tail].map(arKey).join(""));
          if (key.length < PHON.supported.minKey) continue;
          let sc = scoreKey(key);
          if (offDomain) sc = sc.filter((c) => c.row.lec || c.row.ctx || support.has(c.row));      // another specialty: no guesses from the built-in list
          if (!sc.length) continue;
          const adj = sc.map((c) => ({ row: c.row, sim: c.sim - v.pen - 0.03 * Math.abs(c.row.words - n) }));
          adj.sort((a, b) => b.sim - a.sim);
          if (!best || adj[0].sim > best.sim) best = { sim: adj[0].sim, row: adj[0].row, v, key, cands: adj };
        }
        if (!best) continue;
        if (!best.alias && n === 1) {                           // v4.08: «انتم» (4 letters) and «اناتومي» (7 letters) have the same sound key «ntm»; only the second is «Anatomy»: for a long English word the Arabic spelling must have ≥ 60 % of its letters
          const enLetters = best.row.en.replace(/[^A-Za-z]/g, "").length;
          if (enLetters >= 6 && Math.min(best.v.rest.length, stem.length) < enLetters * 0.6) continue;
        }
        if (best && !best.alias && toks.slice(i, j + 1).every((t) => isOrdinaryArabic(t.n)) && !nearLatin(src, first.s, lastTok.e)) continue;      // v5.0: a word — or a phrase made only of words — that is ordinary by the corpus is not English by sound alone
        if (n === 1 && best && HOMOGRAPH.has(best.v.rest) && !nearLatin(src, first.s, lastTok.e)) continue;      // v4.10: «بلد» (a country) and «رايت» (I saw) are English («blood», «right») only next to an English word
        if (!best.alias && n === 1 && isLoan(first.n)) continue;
        if (!best.alias && best.row.lec && n > 1 && toks.slice(i, i + n).some((t) => isLoan(t.n))) continue;
        if (!best.alias && (COMMON.has(toks[i].n) || COMMON.has(lastTok.n))) continue;      // an ordinary Arabic word never opens or closes a phrase
        const second = best.cands.find((c) => c.row.en.toLowerCase() !== best.row.en.toLowerCase());
        const gapTo2 = second ? best.sim - second.sim : 1;
        const item = { start: first.s, end: lastTok.e, from: src.slice(first.s, lastTok.e), words: n, sim: Math.round(best.sim * 100) / 100, p: best.v.p };
        if (best.alias) { found.push({ ...item, tier: 2, to: attach(best.v.p, best.row.en), term: best.row.en, alias: true }); continue; }
        const keyMin = Math.min(best.key.length, best.row.key.length), sup = support.has(best.row), S = PHON.strict, U = PHON.supported;
        const lec = best.row.lec;
        const sure = lec
          ? lec >= 2 && best.sim >= LECTURE.confirm - best.v.pen && keyMin >= LECTURE.confirmKey
          : sup
          ? best.sim >= (best.row.ctx ? Math.max(PHON.ctxConfirm, keyMin <= U.shortKey ? U.confirmShort : U.confirmLong) : keyMin <= U.shortKey ? U.confirmShort : U.confirmLong) && keyMin >= U.minKey
          : best.sim >= S.confirm && keyMin >= S.confirmKey;
        const maybe = lec ? best.sim >= LECTURE.maybe && keyMin >= LECTURE.maybeKey : sup ? best.sim >= U.maybe && keyMin >= U.minKey : best.sim >= S.maybe && keyMin >= S.maybeKey;
        if (sure && gapTo2 >= PHON.margin) found.push({ ...item, tier: 2, to: attach(best.v.p, best.row.en), term: best.row.en });
        else if (maybe) {
          const lim = lec ? LECTURE.maybe : sup ? U.maybe : S.maybe, seenEn = new Set();
          const cands = best.cands.filter((c) => c.sim >= lim && c.sim >= best.sim - 0.15 && !seenEn.has(c.row.en) && seenEn.add(c.row.en)).slice(0, PHON.maxCands);
          found.push({ ...item, tier: 1, cands: cands.map((c) => c.row.en) });
        } else if (best.sim >= 0.7) weak++;
      }
      void last;
    }
    /* overlaps: the better verdict / the closer sound / the longer phrase wins; a token is used once */
    found.sort((a, b) => b.tier - a.tier || b.sim + 0.02 * b.words - (a.sim + 0.02 * a.words) || a.start - b.start);
    const taken = [], keep = [];
    for (const f of found) { if (taken.some((x) => f.start < x.end && f.end > x.start)) continue; taken.push(f); keep.push(f); }
    keep.sort((a, b) => a.start - b.start);
    /* one spelling = one term: a phrase that is CONFIRMED somewhere confirms every identical phrase that was only ambiguous elsewhere (the same lecturer says the same word the same way) */
    const sure = new Map(); for (const f of keep) if (f.tier === 2) sure.set(normAr(f.from).replace(/\s+/g, " "), f);
    for (const f of keep) if (f.tier === 1) { const k = sure.get(normAr(f.from).replace(/\s+/g, " ")); if (k) { f.tier = 2; f.to = k.to; f.term = k.term; delete f.cands; f.propagated = true; } }
    return { confirmed: keep.filter((f) => f.tier === 2), ambiguous: keep.filter((f) => f.tier === 1), weak, windows, ms: Date.now() - t0 };
  }
  return { analyze, size: idx.entries.length };
}

/* edits [{start, end, to}] in the coordinates of the ORIGINAL text → the new text (one pass; overlapping edits: the first wins) */
export function applyEdits(text, edits) {
  const src = String(text || ""), list = [...(edits || [])].filter((e) => e && Number.isInteger(e.start) && Number.isInteger(e.end) && e.start >= 0 && e.end > e.start && e.end <= src.length && typeof e.to === "string" && e.to.trim()).sort((a, b) => a.start - b.start);
  let out = "", at = 0, n = 0;
  for (const e of list) { if (e.start < at) continue; out += src.slice(at, e.start) + e.to; at = e.end; n++; }
  return { text: out + src.slice(at), applied: n };
}

let _default = null;
export const defaultCorrector = () => _default || (_default = createCorrector());
