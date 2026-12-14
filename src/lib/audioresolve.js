/* ───────────── v5.0 · ONE text request per piece, answered in NUMBERS (no free text to find again) ─────────────
   Two jobs that need the same thing — a model that READS the sentence — and that a word list can never do:
     1 · English words (medical or everyday) written in Arabic letters: «الهارت», «بيتنق», «الأريس أوف نيرفز سيستم».
         No list of terms: the model decides from the sentence; the app only checks that the sound matches and that nothing ordinary was touched.
     2 · sentences that are not the lecture (taking names, telling students to be quiet, a quarrel with a student, the platform and the exam dates): decided by what the sentence DOES, not by words it contains.
   Why numbers: the first real runs asked the model to hand back the exact Arabic text of each place; the log said `not-in-text 16`, `already-latin 18`, `nested 20` — the answer had to be found again in the text and often could not.
   Here every Arabic-letter word carries a number («[12]الهارت»); the answer is «tokens 12 to 12 are "heart"» and sentence numbers «off». Nothing to search, nothing to overlap by accident.
   Everything the model says goes through a deterministic guard; any failure leaves the text as it was.  The model's judgement is UNMEASURED here (no key, no audio): see CHANGES. */
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { refusal, splitPrefix } from "./audioenglish.js";
import { isOrdinaryArabic } from "./audiophon.js";
import { lexiconWords } from "./audiosuspect.js";

export const RESOLVE = { maxChars: 6000, maxOut: 4096, maxPhrase: 8, englishShare: 0.6, englishFloor: 40, offShare: 0.3, offMaxWords: 60, latinOnly: /^[A-Za-z][A-Za-z0-9 '’./+-]{0,59}$/ };

/* ── 1 · the text → numbered sentences and numbered Arabic-letter words ── */
const AR_WORD = /[\u0621-\u064A\u064B-\u0652\u0640]+/g;
export function plan(text) {
  const src = String(text || ""), sentences = [], tokens = [];
  const re = /[^.؟?!\n]+[.؟?!]*\s*/g;
  let m;
  while ((m = re.exec(src))) {
    const body = m[0];
    if (!/\S/.test(body.replace(/[.؟?!]/g, ""))) continue;
    const sid = sentences.length + 1, from = m.index, to = m.index + body.length;
    sentences.push({ id: sid, start: from, end: to, tokens: [] });
    for (const t of body.matchAll(AR_WORD)) {
      const tok = { id: tokens.length + 1, sid, text: t[0], start: from + t.index, end: from + t.index + t[0].length };
      tokens.push(tok); sentences[sid - 1].tokens.push(tok.id);
    }
  }
  return { src, sentences, tokens };
}

/* what the model reads: «S3: ده شكل [12]الهارت [13]بتاعنا» */
export function render(p) {
  const out = [];
  for (const s of p.sentences) {
    let line = "", at = s.start;
    for (const id of s.tokens) { const t = p.tokens[id - 1]; line += p.src.slice(at, t.start) + `[${t.id}]${t.text}`; at = t.end; }
    line += p.src.slice(at, s.end);
    out.push(`S${s.id}: ${line.replace(/\s+/g, " ").trim()}`);
  }
  return out.join("\n");
}

/* ── 2 · the request ── */
export const RESOLVE_SYSTEM = `You get a lecture transcript (Egyptian Arabic mixed with English) cut into numbered sentences (S1, S2 …). Every word written in Arabic letters carries a number in square brackets, for example [12]الهارت. Do two jobs and answer with JSON only.

Job 1, "english": find English words that were written in Arabic letters: medical or scientific terms and everyday English, single words or phrases. For each, give the number of its first and last word and the English in English letters: {"a":12,"b":12,"en":"heart"}. A phrase is ONE entry (for example [40]الأريس [41]أوف [42]نيرفز [43]سيستم is a=40, b=43, "arrest of nervous system"). An ordinary Arabic word that stands inside an English phrase and is clearly the English word there counts ([5]بلد [6]deoxygenated is "blood" at a=5, b=5). Medical terms written phonetically are the usual case: list them even when rare or when you are not completely sure; the app checks that the sound matches. Real Arabic words, Arabic names and loanwords normally written in Arabic (كالسيوم، هرمون، فيتامين، تليفون) stay as they are: for example ثلث is "one third", not English.

Job 2, "off": list the numbers of the sentences that are NOT the lecture: classroom management (asking for silence, telling students to sit, leave or stop talking, taking names, attendance), talk to or about one particular student, quarrels or jokes that teach nothing, and administration (the platform, exam dates, times, number of questions, grades). Keep everything that teaches: explanations, examples, stories and jokes that illustrate the subject, advice about what will come in the exam, and questions to the class about the subject. If a sentence is mixed or you are unsure, do not list it.`;

export const RESOLVE_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: {
    english: { type: "ARRAY", items: { type: "OBJECT", properties: { a: { type: "INTEGER" }, b: { type: "INTEGER" }, en: { type: "STRING" } }, required: ["a", "b", "en"], propertyOrdering: ["a", "b", "en"] } },
    off: { type: "ARRAY", items: { type: "INTEGER" } },
  },
  required: ["english", "off"],
});

export function buildResolveBody({ model, prompt }) {
  assertModel(model);
  const body = {
    systemInstruction: { parts: [{ text: RESOLVE_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: String(prompt || "") }] }],
    generationConfig: { maxOutputTokens: RESOLVE.maxOut, responseMimeType: "application/json", responseSchema: RESOLVE_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}

export function parseResolve(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  const ok = (j) => {
    if (!j || typeof j !== "object") return null;
    const english = Array.isArray(j.english) ? j.english.filter((x) => x && Number.isInteger(x.a) && Number.isInteger(x.b) && typeof x.en === "string").map((x) => ({ a: x.a, b: x.b, en: x.en })) : [];
    const off = Array.isArray(j.off) ? j.off.filter((x) => Number.isInteger(x)) : [];
    return { english, off };
  };
  try { const r = ok(JSON.parse(t)); if (r) return r; } catch (e) { /* salvage below */ }
  const english = [], re = /\{\s*"a"\s*:\s*(\d+)\s*,\s*"b"\s*:\s*(\d+)\s*,\s*"en"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  let m; while ((m = re.exec(t))) { try { english.push({ a: +m[1], b: +m[2], en: JSON.parse(`"${m[3]}"`) }); } catch (e) { /* skip */ } }
  const om = /"off"\s*:\s*\[([^\]]*)/.exec(t), off = om ? (om[1].match(/\d+/g) || []).map(Number) : [];
  return english.length || off.length ? { english, off } : null;
}

/* ── 3 · the guard ── */
const one = (s) => String(s || "").replace(/\s+/g, " ").trim();
const prefixText = (p, en) => (p ? (p === "و" || p === "ف" ? `${p} ${en}` : `${p}ـ ${en}`) : en);

/* the right words are often a few numbers away: the SAME length, the same guards, a stricter sound (≥ 0.8), and only one best place */
function relocate(p, a, b, en) {
  let best = null, tie = false;
  for (let d = -4; d <= 4; d++) {
    const x = a + d, y = b + d;
    if (!d || x < 1 || y > p.tokens.length || p.tokens[x - 1].sid !== p.tokens[y - 1].sid) continue;
    const ta = p.tokens[x - 1], tb = p.tokens[y - 1], slice = p.src.slice(ta.start, tb.end);
    if (/[A-Za-z]/.test(slice) || p.tokens.slice(x - 1, y).some((t) => isOrdinaryArabic(t.text)) || refusal(slice, en)) continue;
    const s = splitPrefix(slice, en).sim;
    if (s < 0.8) continue;
    if (!best || s > best.s) { best = { s, start: ta.start, end: tb.end, from: slice, to: prefixText(splitPrefix(slice, en).p, en), n: y - x + 1 }; tie = false; }
    else if (s === best.s) tie = true;
  }
  return tie ? null : best;
}

/* → { text, edits: [{from,to,why:"english-resolved"}], removed: [{text,words}], rejected: {reason:n} } */
export function applyResolve(p, answer, { terms = [], share = RESOLVE.englishShare, floor = RESOLVE.englishFloor, offShare = RESOLVE.offShare } = {}) {
  const rejected = {}, no = (r) => { rejected[r] = (rejected[r] || 0) + 1; };
  const src = p.src, found = [];
  const wordsIn = (s) => (s.match(/\S+/g) || []).length, totalWords = wordsIn(src);
  for (const x of (answer && answer.english) || []) {
    const { a, b } = x, en = one(x.en);
    if (!(a >= 1 && b >= a && b <= p.tokens.length)) { no("bad-ids"); continue; }
    if (b - a + 1 > RESOLVE.maxPhrase) { no("too-long"); continue; }
    const ta = p.tokens[a - 1], tb = p.tokens[b - 1];
    if (ta.sid !== tb.sid) { no("crosses-sentences"); continue; }
    if (!RESOLVE.latinOnly.test(en)) { no("not-latin"); continue; }
    const slice = src.slice(ta.start, tb.end);
    if (/[A-Za-z]/.test(slice)) { no("english-letters-inside"); continue; }
    const ids = []; for (let k = a; k <= b; k++) ids.push(k);
    const ordinary = ids.map((k) => isOrdinaryArabic(p.tokens[k - 1].text));
    if (ordinary.every(Boolean)) {                                                            // only ordinary Arabic: English only when an English word stands right next to it
      const before = src.slice(Math.max(0, ta.start - 40), ta.start), after = src.slice(tb.end, tb.end + 40);
      if (!(/[A-Za-z]{3,}[\s\u0640]*(?:[\u0621-\u064A]{1,3}[\s\u0640]+){0,1}$/.test(before) || /^[\s\u0640]*(?:[\u0621-\u064A]{1,3}[\s\u0640]+){0,2}[A-Za-z]{3,}/.test(after))) { const m = relocate(p, a, b, en); if (m) { found.push(m); no("relocated"); } else no("ordinary-word"); continue; }
    }
    const why = refusal(slice, en, { arabicLetters: ordinary.some(Boolean) });             // not ordinary by the corpus → ق ع ح خ prove nothing («بيتنق» = pitting)
    if (why) {
      const moved = why === "sounds-different" ? relocate(p, a, b, en) : null;              // the model miscounted by a few words
      if (moved) { found.push(moved); no("relocated"); } else no(why);
      continue;
    }
    found.push({ start: ta.start, end: tb.end, from: slice, to: prefixText(splitPrefix(slice, en).p, en), n: b - a + 1 });
  }
  const arTokens = p.tokens.length, limit = Math.max(floor, Math.round(arTokens * share));
  let keep = found.sort((x, y) => x.start - y.start || y.end - x.end);
  if (keep.length > limit) { no("over-the-cap"); keep = keep.slice(0, limit); }
  const chosen = []; let at = 0;
  for (const e of keep) { if (e.start < at) { no("overlap"); continue; } chosen.push(e); at = e.end; }

  /* sentences that are not the lecture */
  const lex = lexiconWords(terms), cut = new Set(), offIds = new Set((answer && answer.off) || []);
  let offWords = 0;
  for (const sid of [...offIds].sort((x, y) => x - y)) {
    const s = p.sentences[sid - 1];
    if (!s) { no("off-bad-id"); continue; }
    const body = src.slice(s.start, s.end);
    if (wordsIn(body) > RESOLVE.offMaxWords) { no("off-too-long"); continue; }
    if ([...lex].some((w) => w.length >= 4 && body.toLowerCase().includes(w))) { no("off-has-a-term-of-the-files"); continue; }
    if (chosen.some((e) => e.start >= s.start && e.end <= s.end)) { no("off-has-a-term"); continue; }
    cut.add(sid); offWords += wordsIn(body);
  }
  if (offWords > totalWords * offShare) { no("off-too-much"); cut.clear(); offWords = 0; }

  let out = "", pos = 0; const removed = []; let run = [];
  const flush = () => { if (run.length) { removed.push({ text: run.map((s) => src.slice(s.start, s.end).trim()).join(" "), words: run.reduce((n, s) => n + wordsIn(src.slice(s.start, s.end)), 0) }); run = []; } };
  const edits = chosen.map((e) => ({ from: e.from, to: e.to, why: "english-resolved" }));
  const items = [...chosen.map((e) => ({ kind: "e", ...e })), ...[...cut].map((sid) => ({ kind: "o", start: p.sentences[sid - 1].start, end: p.sentences[sid - 1].end, sid }))].sort((x, y) => x.start - y.start);
  let lastOff = -2;
  for (const it of items) {
    if (it.start < pos) continue;
    out += src.slice(pos, it.start);
    if (it.kind === "e") { flush(); out += it.to; pos = it.end; }
    else { if (it.sid !== lastOff + 1) flush(); run.push(it); lastOff = it.sid; pos = it.end; }
  }
  flush();
  out += src.slice(pos);
  out = out.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").replace(/^\s+/, "");
  return { text: out, edits, removed: removed.filter((r) => r.text), rejected };
}

/* the pieces of one request: the text cut at sentence ends into parts of ≤ maxChars (a part = one request) */
export function parts(text, max = RESOLVE.maxChars) {
  const src = String(text || ""), out = [];
  let start = 0;
  while (start < src.length) {
    let end = Math.min(src.length, start + max);
    if (end < src.length) {
      const cand = Math.max(src.lastIndexOf("\n", end), src.lastIndexOf(". ", end), src.lastIndexOf("؟", end), src.lastIndexOf("? ", end), src.lastIndexOf("! ", end));
      end = cand > start + max / 2 ? cand + 1 : (src.lastIndexOf(" ", end) > start + max / 2 ? src.lastIndexOf(" ", end) : end);
    }
    out.push({ start, end }); start = end;
  }
  return out;
}
