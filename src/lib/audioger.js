/* ───────────── v3.94 · GER: local phonetic correction first, then ONE small request that only CHOOSES among candidates ─────────────
   History: v3.91 sent the WHOLE transcript to Flash and asked for patches (a 23-minute lecture ≈ 10 000 input tokens + hidden thinking over all of it, the slowest stage of the job),
   and the model still missed «تينيا كولاي» → Taenia coli, «هيباتك ضغط» → Hepatic duct …  Now:

     1. audiophon.js (local, 0 requests, ≈ 1 s for a 25 000-character lecture, works with NO key and NO quota) compares the Arabic words with the English dictionary BY SOUND and returns
          confirmed → applied here;   ambiguous → a few candidate terms each;   weak → never touched;
     2. only the AMBIGUOUS phrases (one entry per distinct spelling, ≤ 40, each with ±60 characters of context) go to Flash in ONE request. The model does not write text: it answers with the
        INDEX of the candidate that fits (or -1 = «ordinary Arabic, leave it»). It cannot invent a term, and it never sees the rest of the lecture;
     3. no ambiguous phrase → NO request at all;  quota gone / error / refusal / timeout / unreadable answer → the locally confirmed corrections are still delivered, the rest stays as heard.
   The text of the lecture is never rewritten, shortened or summarized: edits are positions in the original text that replace an Arabic spelling by one dictionary term.
   The network is injectable (`deps.request`), so all of this is tested without one. */

import { abortError } from "./gemini.js";
import { requestJson } from "./jsonrequest.js";
import { liteAudioModels } from "./models.js";
import { noteSend, refundSend, noteQuotaError, paceMs, finishedToday } from "./quota.js";
import { trackRequest } from "./usage.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { createCorrector, defaultCorrector, applyEdits, normAr } from "./audiophon.js";

export { requestJson };                                          // the generic one-shot structured request lives in jsonrequest.js (the flashcards use it too)

export const GER = {
  minChars: 200,           // a shorter transcript is not worth a pass
  maxChars: 300000,        // ≈ 2.5 h of speech
  minArabic: 40,           // Arabic letters needed for there to be anything to correct
  maxItems: 40,            // distinct ambiguous spellings in the ONE request (the strongest first)
  ctxChars: 60,            // characters of context on each side of an ambiguous spelling
  maxOut: 4096,            // the answer is ~10 tokens per item; the rest is room for hidden thinking
  timeoutMs: 60000,
  maxPaceMs: 15000,        // a Flash model resting longer than this is passed over (the stage never makes the student wait)
  maxAttempts: 2,          // at most two Flash models are TRIED, and only after a 429 / 5xx / timeout (Google did no work); one answered request is the rule
};

export const GER_SYSTEM = `Each item is a phrase heard in an Arabic medical lecture, marked ⟦like this⟧ inside its sentence. It MAY be an English medical term that the speech-to-text wrote in Arabic letters.
For each item choose the number of the candidate that the marked phrase is a phonetic spelling of, judging by the words around it. If the phrase is ordinary Arabic, or no candidate fits, answer -1.
Never invent a term. Answer only the JSON.`;

/* flat on purpose: one array of two-integer objects, nothing nested */
export const GER_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { picks: { type: "ARRAY", items: { type: "OBJECT", properties: { i: { type: "INTEGER" }, c: { type: "INTEGER" } }, required: ["i", "c"], propertyOrdering: ["i", "c"] } } },
  required: ["picks"],
});

const AR = /[\u0600-\u06FF]/g;
const arCount = (s) => (String(s).match(AR) || []).length;
const oneLine = (s) => String(s).replace(/\s+/g, " ");

/* the ambiguous windows → one item per DISTINCT spelling: { id, text (marked), cands, at: [positions] } , strongest first, at most GER.maxItems */
export function buildItems(src, ambiguous, { max = GER.maxItems, ctx = GER.ctxChars } = {}) {
  const groups = new Map();
  for (const a of ambiguous || []) {
    const k = normAr(a.from).replace(/\s+/g, " ") + "|" + (a.cands || []).join("/");
    const g = groups.get(k);
    if (g) g.at.push(a); else groups.set(k, { first: a, at: [a], sim: a.sim });
  }
  const list = [...groups.values()].sort((x, y) => y.at.length - x.at.length || y.sim - x.sim || x.first.start - y.first.start).slice(0, max);
  return list.map((g, id) => {
    const a = g.first;
    const before = oneLine(src.slice(Math.max(0, a.start - ctx), a.start)).replace(/^\S*\s/, ""), after = oneLine(src.slice(a.end, a.end + ctx)).replace(/\s\S*$/, "");
    return { id, text: `…${before}⟦${oneLine(a.from)}⟧${after}…`, cands: a.cands, at: g.at };
  });
}

export function buildPickBody({ model, items }) {
  assertModel(model);
  const lines = items.map((it) => `${it.id}. ${it.text}\n   ${it.cands.map((c, n) => `${n}) ${c}`).join("  ")}`).join("\n");
  const body = {
    systemInstruction: { parts: [{ text: GER_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: lines }] }],
    generationConfig: { maxOutputTokens: GER.maxOut, responseMimeType: "application/json", responseSchema: GER_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);                                         // no -latest, no sampling parameters, no budget, thinking floor: the same linter as the question engine
  return body;
}

/* the answer → [{ i, c }] (a cut-off answer is salvaged object by object) */
export function parsePicks(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t), arr = Array.isArray(j) ? j : j && Array.isArray(j.picks) ? j.picks : null;
    if (arr) return arr;
  } catch (e) { /* salvage below */ }
  const out = [], re = /\{\s*"i"\s*:\s*(-?\d+)\s*,\s*"c"\s*:\s*(-?\d+)\s*\}/g;
  let m; while ((m = re.exec(t))) out.push({ i: Number(m[1]), c: Number(m[2]) });
  return out.length ? out : null;
}

/* picks + items → edits. A pick that is out of range, repeated or not an integer is dropped; -1 = leave it. */
export function picksToEdits(picks, items) {
  const edits = [], done = new Set();
  for (const p of Array.isArray(picks) ? picks : []) {
    if (!p || !Number.isInteger(p.i) || !Number.isInteger(p.c) || done.has(p.i)) continue;
    const it = items[p.i]; if (!it || p.c < 0 || p.c >= it.cands.length) continue;
    done.add(p.i);
    for (const a of it.at) edits.push({ start: a.start, end: a.end, to: attachPrefix(a.p, it.cands[p.c]) });
  }
  return edits;
}
const attachPrefix = (p, en) => (!p ? en : /(ال|لل)$/.test(p) || /^[بلك]$/.test(p) || p.length > 1 ? `${p}ـ ${en}` : `${p} ${en}`);

const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  if (signal) signal.addEventListener("abort", () => { clearTimeout(t); rej(abortError()); }, { once: true });
});

/* the stage.  → { text, n, replaced, ms, model?, skipped?, local, asked, requests }  — `text` is ALWAYS usable: the corrected text, or the one that came in.  Throws only the student's own cancel (AbortError). */
/* v4.06.1 · the owner's choice: this request runs on Flash-Lite, 3.1 first; Flash is not asked */
export const pickModels = (apiKey, models) => {
  const lite = [...new Set(models || [])].filter((n) => /lite/.test(n) && !finishedToday(apiKey, n));
  const first = liteAudioModels(lite).filter((n) => lite.includes(n));
  return [...new Set([...first, ...lite])];
};

export async function gerCorrect(text, { apiKey, models = [], terms = [], signal, deps = {}, log = () => {} } = {}) {
  const d = { request: requestJson, sleep, now: () => Date.now(), ...deps };
  const t0 = d.now(), src = String(text || "");
  const done = (out, extra = {}) => { try { log("audio-ger", { ms: d.now() - t0, ...extra }); } catch (e) { /* ignore */ } return { text: out, n: 0, replaced: 0, ms: d.now() - t0, local: null, asked: 0, requests: 0, ...extra }; };
  if (src.length < GER.minChars) return done(src, { skipped: "too-short" });
  if (src.length > GER.maxChars) return done(src, { skipped: "too-long", chars: src.length });
  if (arCount(src) < GER.minArabic) return done(src, { skipped: "no-arabic" });
  if (signal && signal.aborted) throw abortError();

  /* 1 · local: no key, no quota, no request */
  let an;
  try { an = (d.corrector || (terms && terms.length ? createCorrector({ ctxTerms: terms }) : defaultCorrector())).analyze(src); }
  catch (e) { return done(src, { skipped: "local-failed", error: String((e && e.message) || e).slice(0, 100) }); }
  const edits = an.confirmed.map((c) => ({ start: c.start, end: c.end, to: c.to }));
  const items = buildItems(src, an.ambiguous);
  const local = { confirmed: an.confirmed.length, ambiguous: an.ambiguous.length, distinct: items.length, weak: an.weak, ms: an.ms };

  /* 2 · ONE request, ambiguous phrases only */
  let model, tokens, requests = 0, why = null;
  if (items.length && apiKey) {
    const cands = pickModels(apiKey, models);                    // v4.06.1: Lite only (3.1 first), today's quota not finished
    if (!cands.length) why = "no-lite-quota";
    for (const m of cands.slice(0, GER.maxAttempts)) {
      if (signal && signal.aborted) throw abortError();
      const wait = paceMs(apiKey, m);
      if (wait > GER.maxPaceMs) { why = "lite-resting"; continue; }
      if (wait > 0) await d.sleep(wait, signal);
      let body;
      try { body = buildPickBody({ model: m, items }); } catch (e) { why = "bad-request"; break; }
      const stamp = noteSend(apiKey, m);
      try { trackRequest(m); } catch (e) { /* a counter problem is not a request problem */ }
      try {
        requests++;
        const r = await d.request({ apiKey, model: m, body, signal, timeoutMs: GER.timeoutMs });
        const picks = parsePicks(r && r.text);
        model = m; tokens = r && r.usage ? { in: r.usage.promptTokenCount, out: r.usage.candidatesTokenCount, thinking: r.usage.thoughtsTokenCount } : undefined;
        if (!picks) { why = "unreadable-answer"; break; }          // answered (and counted): no second request, the local result goes on
        edits.push(...picksToEdits(picks, items)); why = null; break;
      } catch (e) {
        if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e;
        if (stamp && e && (e.status === 429 || e.status >= 500 || e.timeout || e.netBeforeStart)) { try { refundSend(apiKey, m, stamp); } catch (e2) { /* ignore */ } requests--; }   // Google did not do the work: not counted
        if (e && e.status === 429 && e.quota) { try { noteQuotaError(apiKey, m, e.quota); } catch (e2) { /* ignore */ } }
        why = String((e && (e.status || e.kind || e.detail || e.message)) || "error").slice(0, 80);
        if (!e || e.fatal || e.blocked || e.lint || e.status === 400) break;                     // the same request would fail again on the next model
      }
    }
  } else if (items.length) why = "no-key";

  /* 3 · apply (positions in the original text, one pass) */
  const out = applyEdits(src, edits);
  if (!out.applied || out.text.length < src.length * 0.8 || out.text.length > src.length * 1.5 || !out.text.trim()) {
    return done(src, { skipped: why || "nothing-to-fix", local, asked: items.length, requests, model, tokens, why });
  }
  const terms2 = new Set(edits.map((e) => e.to.replace(/^\S*ـ\s/, "")));
  return done(out.text, { n: terms2.size, replaced: out.applied, edits: edits.map((e) => ({ from: src.slice(e.start, e.end), to: e.to, why: "term" })), model, local, asked: items.length, requests, tokens, why });
}
