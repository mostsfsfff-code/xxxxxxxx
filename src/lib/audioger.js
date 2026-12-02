/* ───────────── v3.91 · GER: ONE text request that restores the English medical terms of a transcript ─────────────
   A Flash-Lite model hears a lecture well and still writes some English terms in Arabic letters («كامسل» for Cancellous, «سمايل» for Sesamoid, «77% مم هغلس» for 0.77 mmHg).
   Before v3.91 a piece that "looked Arabized" was sent to Flash / Pro AGAIN, as audio: several expensive requests per lecture. Now the audio is heard ONCE by Lite and this module
   makes a single TEXT request on Flash (a few thousand tokens, no audio):

     • Structured Output: responseMimeType "application/json" + a flat responseSchema { patches: [{ from, to }] } → no JSON to repair, no 400;
     • the model returns ONLY patches for medical / scientific terms, drug names, abbreviations, units and numbers that were written phonetically in Arabic letters;
     • the patches are applied HERE, in code, in ONE pass (longest `from` first, whole words only, nothing applied twice), after every patch has passed the safety rules below,
       so the Arabic explanation can never be rewritten, shortened or summarized by this stage;
     • free Flash quota gone, an error, a refusal, a timeout, an unreadable answer → the stage is skipped silently and the Lite transcript is delivered as it is (never a failure).

   The network is injectable (`deps.request`), so all of this is tested without one. */

import { abortError } from "./gemini.js";
import { requestJson } from "./jsonrequest.js";
import { noteSend, refundSend, noteQuotaError, paceMs, gerModels } from "./quota.js";
import { trackRequest } from "./usage.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";

export { requestJson };                                          // the generic one-shot structured request lives in jsonrequest.js now (the flashcards use it too)

export const GER = {
  minChars: 400,           // a shorter transcript is not worth a request
  maxChars: 300000,        // ≈ 2.5 h of speech; beyond it the request would be too large to be worth it
  minArabic: 40,           // Arabic letters needed for there to be anything to correct (an English lecture has nothing Arabized)
  maxOut: 8192,            // lint: hidden thinking must not swallow the (short) answer
  timeoutMs: 120000,
  maxPaceMs: 15000,        // a Flash model resting longer than this is passed over (the stage never makes the student wait)
  maxAttempts: 2,          // at most two Flash models are TRIED, and only after a 429 / 5xx / timeout (Google did no work); one answered request is the rule
  maxPatches: 150,
  maxFrom: 60,             // a term or a short phrase, never a sentence
  maxTo: 80,
  maxShare: 0.05,          // a patch may not rewrite more than this share of the transcript
};

export const GER_SYSTEM = `You proofread a speech-to-text transcript of a medical / scientific lecture (Arabic explanation with English terms).
Find places where an English medical or scientific term, drug name, abbreviation, unit, or a number with its unit was written phonetically in Arabic letters, and return patches that restore the correct form.
Rules:
- Return ONLY patches {from, to}. "from" is the exact Arabic-letter text copied verbatim from the transcript (a term or a short phrase, one line); "to" is the correct replacement.
- Fix only phonetic Arabization of terms, drug names, abbreviations, units and numbers. Examples: «كامسل» → Cancellous, «سمايل» → Sesamoid, «77% مم هغلس» → 0.77 mmHg.
- Never touch the Arabic explanation, grammar, dialect, wording or order; never summarize, translate or explain; a word that is genuinely Arabic is not a patch. When unsure, no patch.
- Each "from" appears once. An empty list is a valid answer.`;

/* flat on purpose: one array of two-string objects, nothing nested (a nested or free-form schema is what produces 400s and broken JSON) */
export const GER_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { patches: { type: "ARRAY", items: { type: "OBJECT", properties: { from: { type: "STRING" }, to: { type: "STRING" } }, required: ["from", "to"], propertyOrdering: ["from", "to"] } } },
  required: ["patches"],
});

export function buildGerBody({ model, text, terms = [] }) {
  assertModel(model);
  const parts = [];
  if (terms && terms.length) parts.push({ text: `Spelling reference (terms from the student's own files; use for the spelling only, never add one that is not in the transcript): ${terms.join(", ")}.` });
  parts.push({ text: `TRANSCRIPT:\n${text}` });
  const body = {
    systemInstruction: { parts: [{ text: GER_SYSTEM }] },
    contents: [{ role: "user", parts }],
    generationConfig: { maxOutputTokens: GER.maxOut, responseMimeType: "application/json", responseSchema: GER_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);                                         // no -latest, no sampling parameters, no budget, thinking floor: the same linter as the question engine
  return body;
}

/* ── the answer → patches (JSON.parse; a cut-off answer is salvaged object by object) ── */
export function parsePatches(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t);
    const arr = Array.isArray(j) ? j : j && Array.isArray(j.patches) ? j.patches : null;
    if (arr) return arr;
  } catch (e) { /* salvage below */ }
  const out = [], re = /\{\s*"from"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"to"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;
  let m;
  while ((m = re.exec(t))) { try { out.push({ from: JSON.parse(m[1]), to: JSON.parse(m[2]) }); } catch (e) { /* skip one broken pair */ } }
  return out.length ? out : null;
}

/* ── the safety rules: a patch that fails any of them is dropped, the others still apply ── */
const AR = /[\u0600-\u06FF]/g;
const arCount = (s) => (String(s).match(AR) || []).length;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");              // "-" is literal outside a class (an escaped "-" is a SyntaxError under the u flag)
const countOf = (text, sub) => { let n = 0, i = 0; while ((i = text.indexOf(sub, i)) >= 0) { n++; i += sub.length; } return n; };

export function vetPatches(patches, text) {
  const ok = [], rejected = [], seen = new Set(), src = String(text || "");
  const no = (from, why) => rejected.push({ from: String(from == null ? "" : from).slice(0, 40), why });
  for (const p of Array.isArray(patches) ? patches : []) {
    if (!p || typeof p.from !== "string" || typeof p.to !== "string") { no(p && p.from, "not-strings"); continue; }
    const from = p.from.trim(), to = p.to.trim();
    if (!from || !to) { no(from, "empty"); continue; }                                              // an empty replacement would delete text
    if (from === to) { no(from, "same"); continue; }
    if (from.length < 2 || from.length > GER.maxFrom || to.length > GER.maxTo || to.length > from.length * 3 + 24) { no(from, "size"); continue; }
    if (/[\r\n]/.test(from) || /[\r\n`{}<>]/.test(to)) { no(from, "shape"); continue; }
    if (!arCount(from)) { no(from, "from-not-arabic"); continue; }                                  // only Arabic-letter spellings are ever replaced: English text is never touched
    if (!/[A-Za-z0-9]/.test(to)) { no(from, "to-not-latin"); continue; }                            // the result must be an English term / unit / number
    if (arCount(to) > arCount(from)) { no(from, "adds-arabic"); continue; }                         // a patch cannot bring new Arabic wording in
    if (seen.has(from)) { no(from, "duplicate"); continue; }
    const n = countOf(src, from);
    if (!n) { no(from, "not-found"); continue; }
    if (n * from.length > src.length * GER.maxShare) { no(from, "too-broad"); continue; }          // a short Arabic string that is everywhere is a word, not a term
    seen.add(from); ok.push({ from, to });
    if (ok.length >= GER.maxPatches) break;
  }
  return { ok, rejected };
}

/* text + patches → { text, applied, replaced, rejected }.  ONE pass over the text with the longest `from` first (so a longer phrase wins over a term inside it and a replacement is never patched again),
   whole words only (the match may not touch a letter or a digit on either side). */
export function applyPatches(text, patches) {
  const src = String(text || "");
  const { ok, rejected } = vetPatches(patches, src);
  if (!ok.length) return { text: src, applied: 0, replaced: 0, rejected };
  const sorted = [...ok].sort((a, b) => b.from.length - a.from.length);
  const map = new Map(sorted.map((p) => [p.from, p.to])), hits = new Map();
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${sorted.map((p) => escRe(p.from)).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const out = src.replace(re, (m) => { hits.set(m, (hits.get(m) || 0) + 1); return map.has(m) ? map.get(m) : m; });
  for (const p of ok) if (!hits.has(p.from)) rejected.push({ from: p.from.slice(0, 40), why: "not-a-whole-word" });
  const replaced = [...hits.values()].reduce((t, n) => t + n, 0);
  if (out.length < src.length * 0.8 || out.length > src.length * 1.25) return { text: src, applied: 0, replaced: 0, rejected: [...rejected, { from: "*", why: "length-guard" }] };   // never happens with the rules above; the last line of defence
  return { text: out, applied: hits.size, replaced, rejected };
}

const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  if (signal) signal.addEventListener("abort", () => { clearTimeout(t); rej(abortError()); }, { once: true });
});

/* the stage.  → { text, n, replaced, ms, model?, skipped? }  — `text` is ALWAYS usable: the corrected text, or the one that came in.  Throws only the student's own cancel (AbortError). */
export async function gerCorrect(text, { apiKey, models = [], terms = [], signal, deps = {}, log = () => {} } = {}) {
  const d = { request: requestJson, sleep, now: () => Date.now(), ...deps };
  const t0 = d.now(), src = String(text || "");
  const skip = (reason, extra = {}) => { try { log("audio-ger", { skipped: reason, ms: d.now() - t0, ...extra }); } catch (e) { /* ignore */ } return { text: src, n: 0, replaced: 0, ms: d.now() - t0, skipped: reason }; };
  if (!apiKey) return skip("no-key");
  if (src.length < GER.minChars) return skip("too-short");
  if (src.length > GER.maxChars) return skip("too-long", { chars: src.length });
  if (arCount(src) < GER.minArabic) return skip("no-arabic");
  const cands = gerModels(apiKey, models);                        // Flash only, today's quota not finished
  if (!cands.length) return skip("no-flash-quota");
  let why = "unknown";
  for (const model of cands.slice(0, GER.maxAttempts)) {
    if (signal && signal.aborted) throw abortError();
    const wait = paceMs(apiKey, model);
    if (wait > GER.maxPaceMs) { why = "flash-resting"; continue; }
    if (wait > 0) await d.sleep(wait, signal);
    let body;
    try { body = buildGerBody({ model, text: src, terms }); } catch (e) { return skip("bad-request", { error: String((e && e.message) || e).slice(0, 100) }); }
    const stamp = noteSend(apiKey, model);
    try { trackRequest(model); } catch (e) { /* a counter problem is not a request problem */ }
    try {
      const r = await d.request({ apiKey, model, body, signal, timeoutMs: GER.timeoutMs });
      const patches = parsePatches(r && r.text);
      if (!patches) return skip("unreadable-answer", { model, finish: r && r.finish });          // the request was answered (and counted): no second one, the Lite text goes on
      const out = applyPatches(src, patches);
      const ms = d.now() - t0;
      try { log("audio-ger", { model, ms, asked: patches.length, applied: out.applied, replaced: out.replaced, rejected: out.rejected.length, why: out.rejected.slice(0, 8).map((x) => `${x.why}:${x.from}`), tokens: r && r.usage ? { in: r.usage.promptTokenCount, out: r.usage.candidatesTokenCount, thinking: r.usage.thoughtsTokenCount } : undefined }); } catch (e) { /* ignore */ }
      return { text: out.text, n: out.applied, replaced: out.replaced, ms, model };
    } catch (e) {
      if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e;
      if (stamp && e && (e.status === 429 || e.status >= 500 || e.timeout || e.netBeforeStart)) { try { refundSend(apiKey, model, stamp); } catch (e2) { /* ignore */ } }   // Google did not do the work: not counted
      if (e && e.status === 429 && e.quota) { try { noteQuotaError(apiKey, model, e.quota); } catch (e2) { /* ignore */ } }
      why = String((e && (e.status || e.kind || e.detail || e.message)) || "error").slice(0, 80);
      if (!e || e.fatal || e.blocked || e.lint || e.status === 400) break;                       // the same request would fail again on the next model
    }
  }
  return skip(why);
}
