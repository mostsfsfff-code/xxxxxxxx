/* ───────────── v4.02 · the second hearing, for the ENGLISH only ─────────────
   A lecture in Egyptian Arabic with English inside it comes back with good Arabic and bad English: words missing, written in Arabic letters, or wrong.
   Text alone cannot repair that (a missing word leaves nothing to repair), and gemini-3.5-transcribe takes no instructions at all.  So the SAME piece of audio is heard
   once more by a model that does take instructions, with the draft beside it, and asked for one thing: where was English spoken.
   The model never rewrites the transcript.  It returns small fixes { before, wrong, after, english }; THIS code applies them, and only when:
     • the words around the place are found in the draft, in order;
     • what is written in is Latin letters / digits;
     • what is replaced SOUNDS like what replaces it (so Arabic cannot be translated into English), is not a negation, and is not an Arabic loanword;
     • insertions (words the draft skipped) are limited; past the limit none of them is trusted.
   What cannot be proven here: that an inserted word was really said.  Every change is listed, and the text before the changes is kept. */
import { requestJson } from "./jsonrequest.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { arKey, enKey, keySim, normAr, LOAN } from "./audiophon.js";

export const ENGLISH = { maxBytes: 15 * 1024 * 1024, maxOut: 8192, timeoutMs: 120000, minWords: 12, insertShare: 0.08, insertFloor: 6, maxFixes: 300, maxTerms: 30, sim: 0.6, simLatin: 0.5 };

export const ENGLISH_SYSTEM = `You check ONE thing in a transcript of a university lecture spoken in Egyptian Arabic mixed with English: the English.
Listen to the whole recording. The draft's Arabic is already good: never change, translate, reorder or complete it.
Find every place where the lecturer SAYS an English word, phrase, abbreviation or letter-number name and the draft (a) skips it, (b) writes it in Arabic letters, or (c) writes different English.
For each place, in the order spoken, return:
"before": 2-4 words copied exactly from the draft just before the place;
"wrong": the exact draft words to replace ("" when the draft skipped the English);
"after": 1-3 words copied exactly from the draft just after the place ("" only at the very end);
"english": what is said, in English letters, spelled correctly (T3, BMR, mmHg).
Only what you HEAR as English. Never translate an Arabic word into English, never add a term because it fits the topic. If nothing needs fixing, return an empty list.`;

export const ENGLISH_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { fixes: { type: "ARRAY", items: { type: "OBJECT", properties: { before: { type: "STRING" }, wrong: { type: "STRING" }, after: { type: "STRING" }, english: { type: "STRING" } }, required: ["before", "wrong", "after", "english"], propertyOrdering: ["before", "wrong", "after", "english"] } } },
  required: ["fixes"],
});

export function buildEnglishBody({ model, audio, draft, terms = [] }) {
  assertModel(model);
  const words = terms.slice(0, ENGLISH.maxTerms).join(", ");
  const parts = [audio, { text: `Draft transcript of this recording:\n"""\n${draft}\n"""${words ? `\nSpellings from the student's files, for a word you really hear (never add one that is not said): ${words}.` : ""}` }];
  const body = {
    systemInstruction: { parts: [{ text: ENGLISH_SYSTEM }] },
    contents: [{ role: "user", parts }],
    generationConfig: { maxOutputTokens: ENGLISH.maxOut, responseMimeType: "application/json", responseSchema: ENGLISH_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}

/* the answer → fixes (an answer cut at the output limit keeps every complete object) */
export function parseFixes(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  try { const j = JSON.parse(t), a = Array.isArray(j) ? j : j && j.fixes; if (Array.isArray(a)) return a; } catch (e) { /* salvage below */ }
  const out = [];
  for (const m of t.matchAll(/\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g)) { try { const o = JSON.parse(m[0]); if (typeof o.english === "string") out.push(o); } catch (e) { /* a broken object */ } }
  return out.length || /"fixes"/.test(t) ? out : null;
}

const WORD = /[\p{L}\p{N}\p{M}ـ]+(?:['.\-/+][\p{L}\p{N}\p{M}]+)*%?/gu;
const key = (w) => normAr(w).replace(/ـ/g, "").toLowerCase();
const tokens = (s) => [...String(s || "").matchAll(WORD)].map((m) => ({ s: m.index, e: m.index + m[0].length, w: m[0], k: key(m[0]) })).filter((t) => t.k);
const ENGLISH_ONLY = /^[A-Za-z0-9α-ωΑ-Ω][A-Za-z0-9α-ωΑ-Ω '’\-.\/+%,]*$/;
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
export function refusal(wrong, english) {
  const w = tokens(wrong);
  if (!w.length || w.length > 8) return "span";
  if (w.some((t) => NEG_SAFE.test(t.k))) return "negation";
  if (w.every((t) => LOAN.has(t.k.replace(/^ال/, "")))) return "loanword";
  const digits = (s) => (String(s).match(/\d+/g) || []).join(",");
  if (digits(wrong) && digits(wrong) !== digits(english)) return "number";
  if (spelledOut(wrong, english)) return "";
  const latin = !/[؀-ۿ]/.test(wrong);
  const bare = wrong.replace(/^\s*(?:و|ب|ل)?الـ?\s*/, "");
  const sim = Math.max(keySim(mixedSound(wrong), enKey(english)), keySim(mixedSound(bare), enKey(english)));
  return sim >= (latin ? ENGLISH.simLatin : ENGLISH.sim) ? "" : "sounds-different";
}

function locate(toks, before, wrong, after, from) {
  const seq = [...before, ...wrong, ...after];
  if (!seq.length) return -1;
  const at = (i) => seq.every((k, j) => toks[i + j] && toks[i + j].k === k);
  for (let i = from; i + seq.length <= toks.length; i++) if (at(i)) return i;
  let only = -1;                                                       // listed out of order: accepted only when the place is unique
  for (let i = 0; i < from && i + seq.length <= toks.length; i++) if (at(i)) { if (only >= 0) return -1; only = i; }
  return only;
}

/* draft + fixes → { text, edits: [{ from, to, why }], rejected: { reason: n } }.  Pure. */
export function applyFixes(draft, fixes) {
  const src = String(draft || ""), toks = tokens(src), rejected = {}, found = [];
  const no = (r) => { rejected[r] = (rejected[r] || 0) + 1; };
  let cursor = 0;
  for (const f of (Array.isArray(fixes) ? fixes : []).slice(0, ENGLISH.maxFixes)) {
    const english = String((f && f.english) || "").replace(/\s+/g, " ").trim();
    if (!english || english.length > 90 || english.split(" ").length > 9 || !ENGLISH_ONLY.test(english) || !/[A-Za-z]/.test(english)) { no("not-english"); continue; }
    const before = tokens(f.before).slice(-4).map((t) => t.k), wrong = tokens(f.wrong).map((t) => t.k), after = tokens(f.after).slice(0, 3).map((t) => t.k);
    if (before.length + after.length < (wrong.length ? 1 : 2)) { no("no-anchor"); continue; }
    let b = before, a = after, i = locate(toks, b, wrong, a, cursor);
    if (i < 0 && wrong.length) { b = before.slice(-1); a = []; i = locate(toks, b, wrong, a, cursor); if (i < 0) { b = []; a = after.slice(0, 1); i = locate(toks, b, wrong, a, cursor); } }       // one side quoted loosely: the other side and the replaced words still pin it
    if (i < 0) { no("not-found"); continue; }
    let first = i + b.length, n = wrong.length;
    if (!n) {                                                          // "skipped" — unless the draft already has it right there
      const near = toks.slice(Math.max(0, first - 4), first + 4).map((t) => t.k).join(" ");
      if (` ${near} `.includes(` ${tokens(english).map((t) => t.k).join(" ")} `)) { no("already-there"); continue; }
      for (let len = 3; len >= 1 && !n; len--) for (const at of [first - len, first]) {     // …or has it in Arabic letters right there: that is a replacement
        if (at < 0 || at + len > toks.length) continue;
        const span = src.slice(toks[at].s, toks[at + len - 1].e);
        if (/[؀-ۿ]/.test(span) && !refusal(span, english) && (spelledOut(span, english) || keySim(mixedSound(span.replace(/^الـ?\s*/, "")), enKey(english)) >= 0.8)) { first = at; n = len; break; }
      }
    }
    let start, end, to = english, from = "";
    if (n) {
      start = toks[first].s; end = toks[first + n - 1].e; from = src.slice(start, end);
      const why = refusal(from, english); if (why) { no(why); continue; }
      const article = /^((?:و|ب|ل)?ال)ـ?\s*(?=[ء-ي]{3,})/.exec(from);
      if (article && !/^al/i.test(english) && !spelledOut(from, english)) to = `${article[1]}ـ ${english}`;
      const gloss = /^\s*\(\s*([^()]{1,90}?)\s*\)/.exec(src.slice(end));                    // «كالسيتونين (Calcitonin)» → one Calcitonin
      if (gloss && gloss[1].toLowerCase() === english.toLowerCase()) end += gloss[0].length;
      if (from === to && end === toks[first + n - 1].e) continue;
    } else {
      start = end = first > 0 ? toks[first - 1].e : 0;
      to = first > 0 ? ` ${english}` : `${english} `;
    }
    if (found.some((e) => start < e.end && end > e.start) || found.some((e) => e.start === start && e.to === to)) { no("overlap"); continue; }
    found.push({ start, end, to, from, why: n ? "english-heard" : "english-added" });
    cursor = Math.max(cursor, first + n);
  }
  const limit = Math.max(ENGLISH.insertFloor, Math.round(toks.length * ENGLISH.insertShare));
  const added = found.filter((e) => e.why === "english-added");
  let keep = found;
  if (added.length > limit) { keep = found.filter((e) => e.why !== "english-added"); rejected["too-many-additions"] = added.length; }
  keep = keep.sort((x, y) => x.start - y.start || x.end - y.end);
  let text = "", at = 0;                                              // positions in the draft; an addition has start === end
  for (const e of keep) { text += src.slice(at, e.start) + e.to; at = e.end; }
  return { text: text + src.slice(at), edits: keep.map((e) => ({ from: e.from, to: e.to.trim(), why: e.why })), rejected };
}

/* one request for one piece.  `audio` = an inlineData part.  → { text, edits, rejected } ; throws what requestJson throws. */
export async function hearEnglish({ apiKey, model, audio, draft, terms = [], signal, request = requestJson }) {
  const body = buildEnglishBody({ model, audio, draft, terms });
  const r = await request({ apiKey, model, body, signal, timeoutMs: ENGLISH.timeoutMs });
  const fixes = parseFixes(r && r.text);
  if (!fixes) throw Object.assign(new Error("unreadable english answer"), { emptyReply: true });
  return { ...applyFixes(draft, fixes), usage: r.usage };
}
