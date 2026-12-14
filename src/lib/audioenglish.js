/* ───────────── v4.04 · the second hearing, for the ENGLISH only ─────────────
   A lecture in Egyptian Arabic with English inside it comes back with good Arabic and bad English: words missing, written in Arabic letters, cut, or wrong.
   So the SAME piece of audio is heard a second time by a model that takes instructions, told that the English is what matters.  v4.02 showed that model the first
   transcript, so it had to WAIT for it (the time doubled) and tended to agree with it.  Now it hears on its own, AT THE SAME TIME, and the two transcripts are
   lined up here, word by word.  The first transcript stays; only these are taken from the second one:
     • English letters where the first has Arabic letters that SOUND like it (never a translation, a negation, a loanword, a changed number, or a word with ق ع ح خ);
     • another English spelling, unless the first one is a word the lecture or the student's files already know and the second is not;
     • a word the first one skipped, only between two places where both agree; past a limit no addition is trusted.
   What cannot be proven here: that an added word was really said.  Every change is listed, and the text before the changes is kept. */
import { requestJson } from "./jsonrequest.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { arKey, enKey, keySim, normAr, LOAN, ARABIC_ONLY, gapAfterArticle } from "./audiophon.js";
import { BASE_DICT } from "./audiodict.js";

export const ENGLISH = { maxBytes: 15 * 1024 * 1024, maxOut: 20000, timeoutMs: 120000, graceMs: 45000, minWords: 12, insertShare: 0.08, insertFloor: 6, maxTerms: 30, sim: 0.6, simLatin: 0.5, maxSpan: 6, maxGap: 30, maxCells: 4e7 };

export const ENGLISH_SYSTEM = `You transcribe a university lecture spoken in Egyptian Arabic mixed with English. Write every word, verbatim, in the order spoken.
What matters most: every word the lecturer says in English, a medical term or an everyday word alike, is written in English letters, complete (never cut in two) and correctly spelled, never in Arabic letters.
A word the lecturer says in Arabic stays in Arabic: never translate in either direction, never add anything that is not said.
Output only the transcript as plain text.`;

export function buildEnglishBody({ model, audio, terms = [] }) {
  assertModel(model);
  const words = terms.slice(0, ENGLISH.maxTerms).join(", ");
  const parts = [audio, { text: `Transcribe this recording.${words ? ` Spellings from the student's files, for a word you really hear (never add one that is not said): ${words}.` : ""}` }];
  const body = {
    systemInstruction: { parts: [{ text: ENGLISH_SYSTEM }] },
    contents: [{ role: "user", parts }],
    generationConfig: { maxOutputTokens: ENGLISH.maxOut, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}

const WORD = /[\p{L}\p{N}\p{M}ـ]+(?:['.\-/+][\p{L}\p{N}\p{M}]+)*%?/gu;
const key = (w) => normAr(w).replace(/ـ/g, "").toLowerCase();
const tokens = (s) => [...String(s || "").matchAll(WORD)].map((m) => ({ s: m.index, e: m.index + m[0].length, w: m[0], k: key(m[0]) })).filter((t) => t.k);
const NEG_SAFE = /^(?:مش|لا|ما|مفيش|ولا|بدون|غير|عدم|ليس|لم|لن|not|no|never|without)$/;
const mixedSound = (s) => tokens(s).map((t) => (/[A-Za-z]/.test(t.w) ? enKey(t.w) : arKey(t.k))).join("");

/* «بي ام ار» = BMR, «تى 3» = T3 : English letter names written in Arabic */
const LETTER = { A: "اي|ا", B: "بي", C: "سي", D: "دي", E: "اي|ي", F: "اف|ايف", G: "جي", H: "اتش|ايتش", I: "اي|اي", J: "جيه|جي", K: "كي|كيه", L: "ال|ايل", M: "ام|ايم", N: "ان|اين", O: "او", P: "بي", Q: "كيو", R: "ار", S: "اس|ايس", T: "تي", U: "يو", V: "في", W: "دبليو", X: "اكس|ايكس", Y: "واي", Z: "زد|زي" };
const DIGIT = { 0: "0|زيرو", 1: "1|وان", 2: "2|تو", 3: "3|ثري|تلاته", 4: "4|فور|اربعه", 5: "5|فايف|خمسه", 6: "6|سكس|سته", 7: "7|سفن|سبعه", 8: "8|ايت|تمانيه", 9: "9|ناين|تسعه" };
export function spelledOut(arabic, english) {
  if (!/^(?:[A-Z]\d{0,2}|[A-Z][A-Z0-9]{1,5})$/.test(english)) return false;
  const re = new RegExp(`^(?:ال)?${[...english].map((c) => `(?:${LETTER[c] || DIGIT[c]})`).join("")}$`);
  return re.test(key(arabic).replace(/\s+/g, "")) || re.test(tokens(arabic).map((t) => t.k).join(""));
}

/* may these draft words be replaced by this English?  → "" (yes) or the reason */
/* the Arabic glued to the front of an English word («والـ», «للـ», «بتـ») is Arabic and stays.  → { p, rest }: p is "" unless the word sounds clearly closer without it */
const PREFIXES = ["وبال", "ولل", "وال", "فال", "بال", "كال", "لل", "ال", "وبت", "بت", "بي", "هت", "و", "ف", "ب", "ل"];
export function splitPrefix(word, english) {
  /* English "ch" is said two ways: K (stomach) or «تش» (pouch) */
  const to = [...new Set([enKey(english), enKey(english.replace(/ch/gi, "tsh"))])], score = (x) => { const k = mixedSound(x); return Math.max(...to.map((t) => keySim(k, t))); };
  let best = { p: "", rest: word, sim: score(word) };
  for (const p of PREFIXES) {
    const bare = word.replace(/^\s+/, "");
    if (!bare.startsWith(p)) continue;
    const rest = bare.slice(p.length).replace(/^ـ?\s*/, "");
    if (tokens(rest).length === 0 || rest.replace(/[^\u0621-\u064A]/g, "").length < 2 && !/\s/.test(rest) && !/[A-Za-z0-9]/.test(rest)) continue;
    const sim = score(rest);
    if (sim > best.sim + 0.05) best = { p, rest, sim };
  }
  return best;
}

/* `arabicLetters: false` — the caller has ALREADY established that this is not an ordinary Arabic word (the corpus gate of audiophon.isOrdinaryArabic), so ق ع ح خ in it prove nothing: «بيتنق» is «pitting» */
export function refusal(wrong, english, { arabicLetters = true } = {}) {
  const w = tokens(wrong);
  if (!w.length || w.length > 8) return "span";
  if (w.some((t) => NEG_SAFE.test(t.k))) return "negation";
  if (w.every((t) => LOAN.has(t.k.replace(/^ال/, "")))) return "loanword";
  const digits = (s) => (String(s).match(/\d+/g) || []).join(",");
  if (digits(wrong) && digits(wrong) !== digits(english)) return "number";
  if (spelledOut(wrong, english)) return "";
  if (arabicLetters && ARABIC_ONLY.test(wrong)) return "arabic-word";
  const latin = !/[؀-ۿ]/.test(wrong);
  const sim = splitPrefix(wrong, english).sim;
  return sim >= (latin ? ENGLISH.simLatin : ENGLISH.sim) ? "" : "sounds-different";
}

const isLatin = (t) => /[A-Za-z]/.test(t.w);
const isArabic = (t) => /[ء-ي]/.test(t.w);
/* one word's sound, computed once (the alignment compares every word with every word) */
const soundOf = (t) => (t.snd === undefined ? (t.snd = mixedSound(t.w.replace(/^(?:و|ب|ل)?الـ?(?=.{2})/, ""))) : t.snd);

function textSim(a, b) {                                              // 1 − edit distance / length
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/* how well do word x of one transcript and word y of the other line up?  ≥ 1.2 = they agree (an anchor) */
function pairScore(x, y) {
  if (x.k === y.k) return 2;
  if (isArabic(x) && isArabic(y)) return x.k.length > 2 && y.k.length > 2 && textSim(x.k, y.k) >= 0.7 ? 1.2 : -0.6;
  if (isLatin(x) && isLatin(y)) return textSim(x.k, y.k) >= 0.5 ? 1 : -0.4;
  if ((isArabic(x) && isLatin(y)) || (isLatin(x) && isArabic(y))) return keySim(soundOf(x), soundOf(y)) >= 0.5 ? 0.8 : -0.5;
  return -0.6;
}

/* global alignment → the anchors: [[index in a, index in b], …] */
export function anchorsOf(a, b) {
  const n = a.length, m = b.length, W = m + 1, GAP = -0.7;
  const dir = new Uint8Array((n + 1) * W);
  let prev = new Float64Array(W), cur = new Float64Array(W);
  for (let j = 1; j <= m; j++) { prev[j] = j * GAP; dir[j] = 2; }
  for (let i = 1; i <= n; i++) {
    cur[0] = i * GAP; dir[i * W] = 1;
    for (let j = 1; j <= m; j++) {
      let v = prev[j - 1] + pairScore(a[i - 1], b[j - 1]), d = 0;
      if (prev[j] + GAP > v) { v = prev[j] + GAP; d = 1; }
      if (cur[j - 1] + GAP > v) { v = cur[j - 1] + GAP; d = 2; }
      cur[j] = v; dir[i * W + j] = d;
    }
    const t = prev; prev = cur; cur = t;
  }
  const out = [];
  for (let i = n, j = m; i > 0 && j > 0;) {
    const d = dir[i * W + j];
    if (d === 0) { if (pairScore(a[i - 1], b[j - 1]) >= 1.2) out.push([i - 1, j - 1]); i--; j--; }
    else if (d === 1) i--;
    else j--;
  }
  return out.reverse();
}

const VOWEL_SYLLABLE = /^(?:وي|واي|اي|يا|يو|يي)$/;
/* «اسمها ال دي بتبني العظم»: an article with no noun after it is where the first hearing dropped an English word */
const BARE_ARTICLE = /^(?:و|ف|ب)?ال$|^و?لل$/;
const DICT_WORDS = new Set(BASE_DICT.flatMap((e) => e.en.toLowerCase().split(" ")));

/* first transcript + second transcript → { text, edits: [{ from, to, why }], rejected: { reason: n } }.  Pure. */
export function mergeEnglish(draft, other, { terms = [] } = {}) {
  const src = String(draft || ""), oth = String(other || ""), a = tokens(src), b = tokens(oth), rejected = {}, found = [];
  const none = { text: src, edits: [], rejected };
  const no = (r) => { rejected[r] = (rejected[r] || 0) + 1; };
  if (!a.length || !b.length || a.length * b.length > ENGLISH.maxCells) return none;

  const count = new Map();
  for (const t of a) if (isLatin(t)) count.set(t.k, (count.get(t.k) || 0) + 1);
  const fromFiles = new Set(terms.flatMap((x) => String(x).toLowerCase().split(/\s+/)));
  const known = (words) => words.every((t) => DICT_WORDS.has(t.k) || fromFiles.has(t.k) || (count.get(t.k) || 0) >= 2);

  const anchors = [[-1, -1], ...anchorsOf(a, b), [a.length, b.length]];
  const span = (i, j) => src.slice(a[i].s, a[j - 1].e);                // the draft words i … j-1
  let used = 0;                                                        // draft words before this one are already decided

  /* the second transcript between two agreements: its runs of English */
  for (let g = 0; g + 1 < anchors.length; g++) {
    const [a0, b0] = anchors[g], [a1, b1] = anchors[g + 1];
    const runs = [];
    for (let j = b0 + 1; j < b1; j++) {
      if (!isLatin(b[j])) continue;
      let k = j + 1;
      while (k < b1 && (isLatin(b[k]) || /^\d/.test(b[k].w)) && /^[ \t]*$/.test(oth.slice(b[k - 1].e, b[k].s))) k++;
      runs.push([j, k]); j = k - 1;
    }
    if (!runs.length) continue;
    const lo = Math.max(a0 + 1, used), hi = a1;                        // the draft words in the same gap

    if (hi <= lo) {                                                    // nothing there in the draft: it was skipped
      if (a0 + 1 < a1 || a0 < 0 || a1 >= a.length) continue;          // before the first / after the last agreement: it may be the overlap with the neighbouring piece
      for (const [j, k] of runs) {
        const english = oth.slice(b[j].s, b[k - 1].e);
        const near = a.slice(Math.max(0, lo - 4), lo + 4).map((t) => t.k).join(" ");
        if (` ${near} `.includes(` ${b.slice(j, k).map((t) => t.k).join(" ")} `)) { no("already-there"); continue; }
        const at = lo > 0 ? a[lo - 1].e : 0, prevAdd = found.find((e) => e.start === at && e.why === "english-added");
        if (prevAdd) { prevAdd.to += ` ${english}`; continue; }
        found.push({ start: at, end: at, to: lo > 0 ? ` ${english}` : `${english} `, from: "", why: "english-added" });
      }
      continue;
    }
    if (hi - lo > ENGLISH.maxGap) { no("too-far-apart"); continue; }

    /* the whole run first; if nothing in the draft sounds like it, each of its words */
    const place = (j, k) => {
      const words = b.slice(j, k), english = oth.slice(b[j].s, b[k - 1].e);
      let best = null;
      for (let i = Math.max(lo, used); i < hi; i++) {
        for (let q = i + 1; q <= Math.min(hi, i + ENGLISH.maxSpan); q++) {
          const from = span(i, q);
          if (/[\r\n.؟?!]/.test(from.replace(/\d\.\d/g, ""))) break;
          const mine = a.slice(i, q);
          if (mine.some((t) => !isArabic(t) && !isLatin(t)) && !spelledOut(from, english)) continue;
          const latin = !mine.some(isArabic);
          if (latin && mine.map((t) => t.k).join("") === words.map((t) => t.k).join("")) return true;      // both wrote the same
          if (mine.some(isArabic) && mine.some(isLatin) && mine.filter(isLatin).some((t) => words.some((w) => w.k === t.k))) continue;
          if (refusal(from, english)) continue;
          const sim = spelledOut(from, english) ? 1.1 : latin ? textSim(mine.map((t) => t.k).join(""), words.map((t) => t.k).join("")) : splitPrefix(from, english).sim;
          if (latin && sim < ENGLISH.simLatin) continue;
          /* «باس وي» = pathway: a last syllable that is only vowels has no sound key, yet belongs to the word */
          const tail = best && best.i === i && q === best.q + 1 && sim >= best.sim - 1e-9 && VOWEL_SYLLABLE.test(mine[mine.length - 1].k) && /[aeiouwy]$/i.test(english);
          if (!best || sim > best.sim + 1e-9 || tail) best = { i, q, from, sim, latin, mine };
        }
      }
      if (!best) return false;
      used = best.q;
      if (best.latin) {
        const x = best.from.toLowerCase().replace(/[^a-z0-9]/g, ""), y = english.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (x === y || x === `${y}s` || y === `${x}s`) return true;
        if (known(best.mine) && !known(words)) { no("kept-known-spelling"); return true; }
      }
      let start = a[best.i].s, end = a[best.q - 1].e, to = english;
      const { p } = spelledOut(best.from, english) ? { p: "" } : splitPrefix(best.from, english);
      if (p && !/^al/i.test(english)) to = p === "و" || p === "ف" ? `${p} ${english}` : `${p}ـ ${english}`;
      const gloss = /^\s*\(\s*([^()]{1,90}?)\s*\)/.exec(src.slice(end));                    // «كالسيتونين (Calcitonin)» → one Calcitonin
      if (gloss && gloss[1].toLowerCase() === english.toLowerCase()) { end += gloss[0].length; used = a.findIndex((t) => t.s >= end); if (used < 0) used = a.length; }
      found.push({ start, end, to, from: best.from, why: "english-heard" });
      return true;
    };
    const fill = (j, k) => {                                            // the second hearing's word goes after the lonely article
      for (let i = Math.max(lo, used); i < hi; i++) {
        if (!BARE_ARTICLE.test(a[i].k)) continue;
        const english = oth.slice(b[j].s, b[k - 1].e), tail = /^ـ?/.exec(src.slice(a[i].e))[0], at = a[i].e + (tail && src[a[i].e] === "ـ" ? 1 : 0);
        found.push({ start: at, end: at, to: `${src[at - 1] === "ـ" ? "" : "ـ"} ${english}`, from: "", why: "english-added", article: true });
        used = i + 1;
        return true;
      }
      return false;
    };
    for (const [j, k] of runs) {
      if (place(j, k) || fill(j, k)) continue;
      if (k - j > 1) { for (let q = j; q < k; q++) if (isLatin(b[q]) && !place(q, q + 1)) no("sounds-different"); }
      else no("sounds-different");
    }
  }

  /* «كالسيتونين (Calcitonin)», both hearings agreeing on the English → one Calcitonin */
  for (const g of src.matchAll(/([\u0621-\u064A]{3,})\s*\(\s*([A-Za-z][A-Za-z0-9 '\-]{1,60}?)\s*\)/g)) {
    const start = g.index, end = g.index + g[0].length, english = g[2];
    if (!oth.toLowerCase().includes(english.toLowerCase()) || refusal(g[1], english) || found.some((e) => start < e.end && end > e.start)) continue;
    found.push({ start, end, to: english, from: g[0], why: "english-heard" });
  }

  const limit = Math.max(ENGLISH.insertFloor, Math.round(a.length * ENGLISH.insertShare));
  const added = found.filter((e) => e.why === "english-added" && !e.article);      // a lonely article is its own evidence
  let keep = found;
  if (added.reduce((n, e) => n + e.to.trim().split(/\s+/).length, 0) > limit) { keep = found.filter((e) => e.why !== "english-added" || e.article); rejected["too-many-additions"] = added.length; }
  keep = keep.sort((x, y) => x.start - y.start || x.end - y.end);
  let text = "", at = 0;                                              // positions in the draft; an addition has start === end
  for (const e of keep) { if (e.start < at) continue; text += src.slice(at, e.start) + e.to; at = e.end; }
  return { text: text + src.slice(at), edits: keep.map((e) => ({ from: e.from, to: e.to.trim(), why: e.why })), rejected };
}

/* how many places still look like a dropped word (an article with nothing after it that could take it) */
export function loneArticles(text) {
  const src = String(text || ""); let n = 0;
  for (const m of src.matchAll(/(?<![\u0621-\u064A])(?:و|ف|ب)?ال(?:ـ)?(?![\u0621-\u064Aـ])/g)) if (gapAfterArticle(src.slice(m.index + m[0].length))) n++;      // v4.08: only a real gap (see gapAfterArticle): a hesitation or a restart is not a dropped word
  return n;
}

/* one request for one piece; it needs no draft, so it can run beside the first hearing.  `audio` = an inlineData part.  → { text, usage } ; throws what requestJson throws. */
export async function hearEnglish({ apiKey, model, audio, terms = [], signal, request = requestJson }) {
  const body = buildEnglishBody({ model, audio, terms });
  const r = await request({ apiKey, model, body, signal, timeoutMs: ENGLISH.timeoutMs });
  const text = String((r && r.text) || "").trim();
  if (!text) throw Object.assign(new Error("empty english hearing"), { emptyReply: true });
  return { text, usage: r.usage };
}
