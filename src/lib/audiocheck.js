/* ───────────── v4.07 · pointed questions and a deterministic guard (ON by default; "clinix:audio:check" = "0" turns it off) ─────────────
   Two requests that replace «hear everything again» with «answer these specific questions»:
     • VERIFY (audio + JSON): a short clip and a list of items from audiosuspect.js («does he say Tetanus or Tetany here?»). The answer is a few tokens per item,
       so it is far cheaper in time than a second full transcript.  The model is never asked to «review the transcript» (a reviewer tends to agree with the draft).
     • REPAIR (text only): English written in Arabic letters is found and rewritten as spans, never as a rewritten paragraph.
   NOTHING the model says is trusted blindly: applyVerdicts / applyRepair only take an answer that passes every check below (an option that was offered, Latin letters,
   a sound that matches, no negation, no number, no word with ق ع ح خ, a cap on the share of words changed).  Every change is listed with its original.
   Honest limit: whether the model really HEARS the right word is unmeasured.  Turn it on only when `npm run asr:eval` says it helps (docs: v4.07). */
import { requestJson } from "./jsonrequest.js";
import { checkFlag, verifyFlag } from "./audioflags.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { refusal, splitPrefix } from "./audioenglish.js";
import { arKey, enKey, keySim, normAr } from "./audiophon.js";
import { suspectItems, arEnRunItems } from "./audiosuspect.js";
import { plan as resolvePlan, render as resolveRender, parseResolve, applyResolve, parts as resolveParts } from "./audioresolve.js";
import { planWindows } from "./audioverify.js";

export const CHECK = { maxOut: 4096, timeoutMs: 60000, share: 0.08, floor: 3, repairShare: 0.6, repairFloor: 40, maxItems: 12, maxRepairChars: 6000, minRepairArabic: 20, simLatin: 0.5 };
export function checkOn() { return checkFlag(); }

/* ───────── VERIFY ───────── */
export const VERIFY_SYSTEM = `You verify specific places in a transcript against the audio. The audio is a clip of a university lecture in Egyptian Arabic mixed with English.
For each item, find that place in the clip, listen, and report the words actually spoken there.
Answer only about the listed items; never rewrite anything else. Arabic words stay in Arabic script; English words in English letters.
If you cannot find the place or cannot hear it clearly, answer "unclear".
Return JSON only.`;

export const VERIFY_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { verdicts: { type: "ARRAY", items: { type: "OBJECT", properties: { id: { type: "INTEGER" }, decision: { type: "STRING", enum: ["keep", "replace", "unclear"] }, text: { type: "STRING" }, confidence: { type: "STRING", enum: ["high", "medium", "low"] } }, required: ["id", "decision"], propertyOrdering: ["id", "decision", "text", "confidence"] } } },
  required: ["verdicts"],
});

/* the order of the offered words must not reveal the draft's choice: a fixed, id-driven order (deterministic for tests) */
export const shuffleOptions = (options, id) => (id % 2 ? [...options].reverse() : [...options]);
const one = (s) => String(s || "").replace(/\s+/g, " ").trim();

export function verifyPrompt(items) {
  return items.map((it) => {
    const ctx = `…${one(it.before)} ⟦${one(it.span)}⟧ ${one(it.after)}…`;
    let q;
    if (it.kind === "term_choice") q = `Which does the lecturer say at the marked place: ${shuffleOptions(it.options, it.id).map((o) => `"${o}"`).join(" or ")}? If it is neither, answer with the word actually said.`;
    else if (it.kind === "lone_al") q = "The draft has the article «ال» here and no noun after it. Which word is spoken right after it?";
    else q = "The marked words may be English written in Arabic letters. What exact words are spoken there? Write English words in English letters.";
    return `${it.id}. ${q}\n   ${ctx}`;
  }).join("\n");
}

export function buildVerifyBody({ model, audio, items }) {
  assertModel(model);
  if (!audio) throw new Error("no audio for the check");
  const body = {
    systemInstruction: { parts: [{ text: VERIFY_SYSTEM }] },
    contents: [{ role: "user", parts: [audio, { text: verifyPrompt(items) }] }],
    generationConfig: { maxOutputTokens: CHECK.maxOut, responseMimeType: "application/json", responseSchema: VERIFY_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}

/* the answer → [{ id, decision, text, confidence }] ; a cut-off answer is salvaged object by object */
export function parseVerdicts(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  const clean = (a) => (Array.isArray(a) ? a.filter((v) => v && Number.isInteger(v.id) && ["keep", "replace", "unclear"].includes(v.decision)).map((v) => ({ id: v.id, decision: v.decision, text: typeof v.text === "string" ? v.text : "", confidence: ["high", "medium", "low"].includes(v.confidence) ? v.confidence : "low" })) : null);
  try { const j = JSON.parse(t), arr = clean(Array.isArray(j) ? j : j && j.verdicts); if (arr) return arr; } catch (e) { /* salvage below */ }
  const out = [], re = /\{[^{}]*"id"\s*:\s*(\d+)[^{}]*\}/g;
  let m; while ((m = re.exec(t))) { try { const v = clean([JSON.parse(m[0])]); if (v && v.length) out.push(v[0]); } catch (e) { /* skip a broken object */ } }
  return out.length ? out : null;
}

const LATIN_ONLY = /^[A-Za-z][A-Za-z0-9 '’./+-]{0,59}$/;
const matchCase = (like, w) => (/^[A-Z]{2,}$/.test(like) ? w.toUpperCase() : /^[A-Z]/.test(like) ? w[0].toUpperCase() + w.slice(1) : w);
const NEGATIONS = /^(?:مش|لا|ما|مفيش|ولا|بدون|غير|عدم|ليس|لم|لن|not|no|never|without)$/i;

/* → { text, edits: [{ from, to, why, kind }], rejected: { reason: n }, unclear: [id] } ; `items` are the ones that were asked (positions in `text`) */
export function applyVerdicts(text, items, verdicts, { share = CHECK.share, floor = CHECK.floor } = {}) {
  const src = String(text || ""), rejected = {}, unclear = [], edits = [];
  const no = (r) => { rejected[r] = (rejected[r] || 0) + 1; };
  const byId = new Map(items.map((it) => [it.id, it]));
  const seen = new Set();
  const rank = { high: 0, medium: 1, low: 2 };
  for (const v of [...(verdicts || [])].sort((a, b) => rank[a.confidence] - rank[b.confidence])) {
    const it = byId.get(v.id);
    if (!it) { no("unknown-id"); continue; }
    if (seen.has(v.id)) { no("repeated-id"); continue; }
    seen.add(v.id);
    if (v.decision === "unclear" || v.confidence === "low") { unclear.push(v.id); continue; }
    if (v.decision === "keep") continue;
    const to = one(v.text);
    if (!to) { no("empty"); continue; }
    if (it.kind === "term_choice") {
      const hit = it.options.find((o) => o.toLowerCase() === to.toLowerCase());
      if (!hit || hit.toLowerCase() === it.span.toLowerCase()) { no(hit ? "same-as-draft" : "not-an-offered-option"); continue; }
      edits.push({ start: it.start, end: it.end, to: matchCase(it.span, hit), from: it.span, why: "term-verified", kind: it.kind, id: it.id });
    } else if (it.kind === "ar_en_run") {
      if (!LATIN_ONLY.test(to)) { no("not-latin"); continue; }
      const why = refusal(it.span, to);
      if (why) { no(why); continue; }
      const { p } = splitPrefix(it.span, to);
      edits.push({ start: it.start, end: it.end, to: p ? (p === "و" || p === "ف" ? `${p} ${to}` : `${p}ـ ${to}`) : to, from: it.span, why: "english-verified", kind: it.kind, id: it.id });
    } else if (it.kind === "lone_al") {
      const words = to.split(" ");
      if (words.length > 2) { no("too-long"); continue; }
      if (words.some((w) => NEGATIONS.test(normAr(w)) || /\d/.test(w))) { no("negation-or-number"); continue; }
      const latin = LATIN_ONLY.test(to);
      if (!latin && !words.every((w) => /^[\u0621-\u064A]{2,}$/.test(normAr(w)))) { no("not-a-word"); continue; }
      if (/^(?:و|ف|ب|ل|ك)?ال$/.test(normAr(to))) { no("another-article"); continue; }
      const glued = src[it.end - 1] === "ـ";
      edits.push({ start: it.end, end: it.end, to: latin ? `${glued ? "" : "ـ"} ${to}` : glued ? ` ${to}` : to, from: "", why: "noun-verified", kind: it.kind, id: it.id });
    } else no("kind");
  }
  const limit = Math.max(floor, Math.round((src.match(/\S+/g) || []).length * share));
  let keep = edits.sort((a, b) => a.start - b.start || a.end - b.end);
  if (keep.length > limit) { rejected["over-the-cap"] = keep.length - limit; keep = keep.slice(0, limit); }
  let out = "", at = 0; const done = [];
  for (const e of keep) { if (e.start < at) { no("overlap"); continue; } out += src.slice(at, e.start) + e.to; at = e.end; done.push(e); }
  return { text: out + src.slice(at), edits: done.map(({ from, to, why, kind }) => ({ from, to: to.trim(), why, kind })), rejected, unclear };
}

/* ───────── REPAIR (text only) ───────── */
export const REPAIR_SYSTEM = `Below is a paragraph of a lecture transcript in Egyptian Arabic mixed with English. Some English words or whole English phrases were written in Arabic letters, for example "ماوس كافتي بروبر" for "mouth cavity proper", "السمول انتستين" for "small intestine", "سومنولينس" for "somnolence", "ديبيرسيد ريفليكسس" for "depressed reflexes", "ميوكوبورتين" for "mucoprotein".
List each such place: "ar" = the exact substring as written, made only of Arabic-letter words (never put an English-letter word inside "ar"); "en" = the English it represents, in English letters only.
List every English word that is written in Arabic letters, medical or everyday. Copy "ar" exactly as it stands in the paragraph, keeping an attached article (ال) or prefix letter.
Medical and scientific terms written phonetically are the usual case: list them even when the term is rare or you are not completely sure, the app checks that the sound matches. Do not list real Arabic words, Arabic names, or loanwords normally written in Arabic (كالسيوم، هرمون، فيتامين). If a word is plainly Arabic, skip it. An ordinary Arabic word that stands inside an English phrase and is clearly the English word there counts as English: "بلد deoxygenated" is "blood deoxygenated", "رايت atrium" is "right atrium".
Return JSON only.`;
export const REPAIR_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { spans: { type: "ARRAY", items: { type: "OBJECT", properties: { ar: { type: "STRING" }, en: { type: "STRING" } }, required: ["ar", "en"], propertyOrdering: ["ar", "en"] } } },
  required: ["spans"],
});
export function buildRepairBody({ model, paragraph }) {
  assertModel(model);
  const body = {
    systemInstruction: { parts: [{ text: REPAIR_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: String(paragraph || "").slice(0, CHECK.maxRepairChars) }] }],
    generationConfig: { maxOutputTokens: CHECK.maxOut, responseMimeType: "application/json", responseSchema: REPAIR_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}
export function parseSpans(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  const clean = (a) => (Array.isArray(a) ? a.filter((s) => s && typeof s.ar === "string" && typeof s.en === "string").map((s) => ({ ar: s.ar, en: s.en })) : null);
  try { const j = JSON.parse(t), arr = clean(Array.isArray(j) ? j : j && j.spans); if (arr) return arr; } catch (e) { /* salvage below */ }
  const out = [], re = /\{\s*"ar"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"en"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  let m; while ((m = re.exec(t))) { try { out.push({ ar: JSON.parse(`"${m[1]}"`), en: JSON.parse(`"${m[2]}"`) }); } catch (e) { /* skip */ } }
  return out.length ? out : null;
}

/* a span whose `ar` holds English-letter words too: drop them from both sides when they sit at the ends and the same words end `en`.  → { ar, en } | null */
export function trimMixed(ar, en) {
  const a = one(ar).split(" "), e = one(en).split(" ");
  const isL = (w) => /^[A-Za-z][A-Za-z0-9'’-]*$/.test(w), same = (x, y) => x.toLowerCase() === y.toLowerCase();
  while (a.length && isL(a[0]) && e.length && same(a[0], e[0])) { a.shift(); e.shift(); }
  while (a.length && isL(a[a.length - 1]) && e.length && same(a[a.length - 1], e[e.length - 1])) { a.pop(); e.pop(); }
  if (!a.length || !e.length || a.some(isL)) return null;
  return { ar: a.join(" "), en: e.join(" ") };
}

/* v4.08 · «ديبوزيشن of كالسيوم» ↔ «deposition of calcium»: English-letter words anywhere in `ar` are anchors; the Arabic-letter runs between them are paired with the English words between the same anchors.
   → [{ ar, en }] (Arabic-only runs) | null when an anchor is not found in `en` in the same order, or a run has no English to pair with.  trimMixed is the special case with anchors at the ends. */
export function splitMixed(ar, en) {
  const a = one(ar).split(" "), e = one(en).split(" ");
  const isL = (w) => /^[A-Za-z][A-Za-z0-9'’-]*$/.test(w), same = (x, y) => x.toLowerCase() === y.toLowerCase();
  const out = []; let run = [], ep = 0;
  const close = (upto) => {
    const eng = e.slice(ep, upto);
    if (run.length ? !eng.length : eng.length) return false;
    if (run.length) out.push({ ar: run.join(" "), en: eng.join(" ") });
    run = []; return true;
  };
  for (const w of a) {
    if (!isL(w)) { run.push(w); continue; }
    let k = -1; for (let i = ep; i < e.length; i++) if (same(e[i], w)) { k = i; break; }
    if (k < 0 || !close(k)) return null;
    ep = k + 1;
  }
  if (!close(e.length)) return null;
  return out.length ? out : null;
}

/* where `ar` stands in `src` as WHOLE words: → { start, end, glued } ; `glued` = a one-letter Arabic prefix (و ف ب ل ك) that is written against the first word and stays Arabic */
const AR_LETTER = /[\u0621-\u064Aـ]/;
/* the text with the letters the model normalises (hamza, ى/ي, ة/ه, tatweel, diacritics) and runs of white space folded, and the original index of every kept character */
function normMap(src) {
  let n = ""; const map = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "ـ") continue;
    if (/\s/.test(c)) { if (n.endsWith(" ")) continue; n += " "; map.push(i); continue; }
    for (const y of normAr(c)) { n += y; map.push(i); }
  }
  return { n, map };
}
const PREFIX_OK = /^(?:[وف])?(?:(?:[بلك])?(?:ال)?|لل)$/;
/* v4.08 · the real runs showed `not-in-text: 37`: the model hands back «ديبوزيشن اوف» for «الديبوزيشن اوف» (it drops the attached article) and «ازاي» for «إزاي» (it normalises the letters).
   Where `ar` stands in `src` as WHOLE words, found on the normalised letters; a one-to-three-letter Arabic prefix written against the first word (و ف ب ل ك، ال، وال، بال، لل) is part of the word and stays Arabic.
   → [{ start, end, glued }] in the coordinates of `src`; `glued` = that prefix (as normalised). */
export function locateAll(src, ar) {
  const { n, map } = normMap(src), needle = normMap(one(ar)).n.trim();
  const out = [];
  if (!needle) return out;
  for (let at = n.indexOf(needle); at >= 0; at = n.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (end < n.length && /[\u0621-\u064A]/.test(n[end])) continue;                    // the span ends inside a longer word
    let ws = at; while (ws > 0 && /[\u0621-\u064A]/.test(n[ws - 1])) ws--;           // the start of the word the span begins in
    const prefix = n.slice(ws, at);
    if (prefix && !PREFIX_OK.test(prefix)) continue;
    out.push({ start: map[ws], end: map[end - 1] + 1, glued: prefix });
  }
  return out;
}
export const locateSpan = (src, ar) => locateAll(src, ar)[0] || null;

/* a span is rewritten only if it is in the text AS WRITTEN, the English is Latin-only, and it SOUNDS like the Arabic letters (refusal(): no negation, number, loanword alone, ق ع ح خ).
   A run of ≥ 2 words is an English PHRASE: the single-loanword exception does not apply inside it. */
export function applyRepair(paragraph, spans, { share = CHECK.repairShare, floor = CHECK.repairFloor } = {}) {
  const src = String(paragraph || ""), rejected = {}, found = [];
  const no = (r) => { rejected[r] = (rejected[r] || 0) + 1; };
  const pending = [...(spans || [])];
  for (let q = 0; q < pending.length; q++) {
    const s = pending[q];
    let ar = one(s.ar), en = one(s.en);
    if (!ar || !en) { no("empty"); continue; }
    if (!LATIN_ONLY.test(en)) { no("not-latin"); continue; }
    if (/[A-Za-z]/.test(ar)) {                                                     // «السمول intestine» / «ديبوزيشن of كالسيوم»: each Arabic-letter run is a span of its own, paired with the English between the same English-letter anchors
      const parts = splitMixed(ar, en);
      if (!parts) { no("already-latin"); continue; }
      for (const part of parts) pending.push(part);
      continue;
    }
    const locs = locateAll(src, ar);
    if (!locs.length) { no("not-in-text"); continue; }
    const why = refusal(ar, en);
    if (why) { no(why); continue; }
    for (const loc of locs) {                                                       // the same spelling is the same word: every place where it stands
      const p = loc.glued || splitPrefix(ar, en).p;
      found.push({ start: loc.start, end: loc.end, from: src.slice(loc.start, loc.end), to: p ? (p === "و" || p === "ف" ? `${p} ${en}` : `${p}ـ ${en}`) : en, why: "english-repaired" });
    }
  }
  const limit = Math.max(floor, Math.round((src.match(/\S+/g) || []).length * share));
  let keep = found.sort((a, b) => a.start - b.start || b.end - a.end);          // a longer span first: a span nested in it is the same words listed twice
  if (keep.length > limit) { rejected["over-the-cap"] = keep.length - limit; keep = keep.slice(0, limit); }
  let out = "", at = 0; const done = [];
  for (const e of keep) { if (e.start < at) { if (e.end <= at) no("nested"); else no("overlap"); continue; } out += src.slice(at, e.start) + e.to; at = e.end; done.push(e); }
  return { text: out + src.slice(at), edits: done.map(({ from, to, why }) => ({ from, to, why })), rejected };
}

/* one request through requestJson (the same transport as GER / the English hearing) → the model's text + usage */
export async function askJson({ apiKey, model, body, signal, request = requestJson, timeoutMs = CHECK.timeoutMs }) {
  const r = await request({ apiKey, model, body, signal, timeoutMs });
  return { text: String((r && r.text) || ""), usage: r && r.usage };
}
void arKey; void enKey; void keySim;

/* ───────── the stage ───────── */
export const CHECK_RUN = { resolve: true, off: true, repair: true, verify: false, repairAll: true, maxRepair: 8, maxItems: CHECK.maxItems, deadlineMs: 45000, window: { padSecs: 20, tailSecs: 20, maxWindows: 6, maxWindowSecs: 60, maxShare: 1, timeoutMs: CHECK.timeoutMs } };

/* the check of ONE piece while the others are still being heard: one text request, one short clip, a shorter deadline */
export const PIECE_RUN = { maxRepair: 2, maxItems: 5, deadlineMs: 30000, window: { maxWindows: 1 } };

/* the text cut into segments of ≤ max characters at blank lines (or a space): [{ start, end }] over the ORIGINAL text, so an untouched segment is copied back exactly */
export function segments(text, max = CHECK.maxRepairChars) {
  const src = String(text || ""), out = [];
  let start = 0;
  while (start < src.length) {
    let end = Math.min(src.length, start + max);
    if (end < src.length) {
      const nl = src.lastIndexOf("\n\n", end), sp = src.lastIndexOf(" ", end);
      end = nl > start + max / 2 ? nl : sp > start + max / 2 ? sp : end;
    }
    out.push({ start, end });
    start = end;
  }
  return out;
}

const raceDeadline = (promise, ms) => { let t; return Promise.race([promise, new Promise((res) => { t = setTimeout(() => res("late"), Math.max(0, ms)); })]).finally(() => clearTimeout(t)); };

/* text + pieces → { text, edits, info }.  Never throws except for the student's own cancel; any failure leaves the text exactly as it came in.
   deps: ask({ kind: "repair", paragraph } | { kind: "verify", audio, items }) → { text } | null ; clipFor(window, timedPieces) → an inlineData part | null ; loadPieces(pieces) */
export async function checkText({ text, pieces = null, terms = [], ask, clipFor, load, voiced = null, signal, log = () => {}, opts = {}, now = () => Date.now() }) {
  const o = { ...CHECK_RUN, ...opts, window: { ...CHECK_RUN.window, ...(opts.window || {}) } };
  const t0 = now();
  const info = { repairAsked: 0, repairEdits: 0, resolveAsked: 0, resolveEdits: 0, offN: 0, offWords: 0, verifyAsked: 0, items: 0, applied: 0, unclear: 0, failed: 0, late: 0, rejected: {} };
  const removed = [];
  const gone = () => { if (signal && signal.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" }); };
  const left = () => o.deadlineMs - (now() - t0);
  const bump = (r) => { for (const [k, n] of Object.entries(r || {})) info.rejected[k] = (info.rejected[k] || 0) + n; };
  const edits = [];
  let cur = String(text || "");
  gone();

  /* v5.0 · the numbered request: English-in-Arabic-letters AND the sentences that are not the lecture, one request per part of ≤ 6000 characters (a piece is one part) */
  if (o.resolve && typeof ask === "function") {
    const ps = resolveParts(cur).slice(0, o.maxRepair);
    const done = await Promise.all(ps.map(async (part) => {
      const sub = cur.slice(part.start, part.end), pl = resolvePlan(sub);
      if (pl.tokens.length < 8) return null;
      if (left() <= 0) { info.late++; return null; }
      try {
        info.resolveAsked++;
        const r = await raceDeadline(ask({ kind: "resolve", prompt: resolveRender(pl) }), left());
        if (r === "late" || !r) { if (r === "late") info.late++; return null; }
        const ans = parseResolve(r.text);
        if (!ans) { info.failed++; return null; }
        const a = applyResolve(pl, o.off ? ans : { ...ans, off: [] }, { terms }); bump(a.rejected);
        return (a.edits.length || a.removed.length) ? { part, a } : null;
      } catch (e) { if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e; info.failed++; return null; }
    }));
    gone();
    if (done.some(Boolean)) {
      let out = "", at = 0;
      for (const x of done.filter(Boolean).sort((p, q) => p.part.start - q.part.start)) {
        out += cur.slice(at, x.part.start) + x.a.text; at = x.part.end;
        edits.push(...x.a.edits); info.resolveEdits += x.a.edits.length; info.repairEdits += x.a.edits.length;
        for (const rm of x.a.removed) { removed.push(rm); info.offN++; info.offWords += rm.words; }
      }
      cur = out + cur.slice(at);
    }
  } else if (o.repair && typeof ask === "function") {
    /* v4.08: asked for EVERY segment that holds Arabic speech.  The real run had «الماوس كافتي بروبر», «السمول»، «الجيجينم»، «سكند بارت أوف» in pieces where the closed-class detector (function words, -tion/-ing) found nothing, so nothing was asked. */
    const hasArabic = (t) => (t.match(/[\u0600-\u06FF]{2,}/g) || []).length >= 8;
    const segs = segments(cur), targets = segs.filter((s) => (o.repairAll === false ? arEnRunItems(cur.slice(s.start, s.end)).length > 0 : hasArabic(cur.slice(s.start, s.end)))).slice(0, o.maxRepair);
    const done = await Promise.all(targets.map(async (s) => {
      if (left() <= 0) { info.late++; return null; }
      const paragraph = cur.slice(s.start, s.end);
      try {
        info.repairAsked++;
        const r = await raceDeadline(ask({ kind: "repair", paragraph }), left());
        if (r === "late" || !r) { if (r === "late") info.late++; return null; }
        const spans = parseSpans(r.text);
        if (!spans) { info.failed++; return null; }
        const a = applyRepair(paragraph, spans); bump(a.rejected);
        return a.edits.length ? { s, a } : null;
      } catch (e) { if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e; info.failed++; return null; }
    }));
    gone();
    if (done.some(Boolean)) {
      let out = "", at = 0;
      for (const x of done.filter(Boolean).sort((p, q) => p.s.start - q.s.start)) { out += cur.slice(at, x.s.start) + x.a.text; at = x.s.end; edits.push(...x.a.edits); info.repairEdits += x.a.edits.length; }
      cur = out + cur.slice(at);
    }
  }

  if (o.verify && typeof ask === "function" && typeof clipFor === "function" && pieces && pieces.length && left() > 0) {
    const items = suspectItems(cur, { terms, kinds: ["term_choice", "lone_al"], maxItems: o.maxItems });
    info.items = items.length;
    if (items.length) {
      try {
        const loaded = await (load || (async () => null))(pieces);
        const timed = loaded ? loaded.timed : pieces;
        /* planWindows ranks `why: "number-before-name"` first: the strongest items (the student's own files mention the other word) go first */
        const review = items.map((it) => ({ start: it.start, end: it.end, why: it.pri === 0 ? "number-before-name" : "english-in-arabic" }));
        const wins = planWindows({ pieces: timed, review, textLength: cur.length, endCut: false, opts: { ...o.window, voiced } });
        const verdicts = [], asked = [];
        await Promise.all(wins.map(async (w) => {
          if (left() <= 0) { info.late++; return; }
          const sub = w.items.map((n) => items[n]).filter(Boolean);
          if (!sub.length) return;
          try {
            const audio = await clipFor(w, loaded ? loaded.packets : null, timed);
            if (!audio) return;
            info.verifyAsked++;
            const r = await raceDeadline(ask({ kind: "verify", audio, items: sub }), left());
            if (r === "late" || !r) { if (r === "late") info.late++; return; }
            const v = parseVerdicts(r.text);
            if (!v) { info.failed++; return; }
            asked.push(...sub); verdicts.push(...v.filter((x) => sub.some((it) => it.id === x.id)));
          } catch (e) { if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e; info.failed++; }
        }));
        gone();
        if (verdicts.length) {
          const a = applyVerdicts(cur, asked, verdicts); bump(a.rejected);
          info.unclear = a.unclear.length; info.applied = a.edits.length;
          if (a.edits.length) { cur = a.text; edits.push(...a.edits); }
        }
      } catch (e) { if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e; info.failed++; try { log("audio-check", { failed: String((e && e.message) || e).slice(0, 100) }); } catch (e2) { /* log only */ } }
    }
  }
  info.ms = now() - t0;
  try { log("audio-check", info); } catch (e) { /* log only */ }
  return { text: cur, edits, removed, info };
}
