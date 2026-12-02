/* ───────────── v3.93 · ONE non-streaming structured-output request (generateContent) ─────────────
   Shared by the small one-shot jobs that need a short JSON answer: the audio correction (audioger.js) and the lecture flashcards (flashcards.js).
   Errors carry the same fields the rest of the app reads (status, quota, busy, netBeforeStart, timeout), so quota.js bookkeeping works unchanged. */

import { API_BASE, hdrs, apiError, abortError, timeoutError } from "./gemini.js";

const DEFAULT_TIMEOUT = 120000;

export async function requestJson({ apiKey, model, body, signal, timeoutMs = DEFAULT_TIMEOUT }) {
  const ctrl = new AbortController(); let why = null;
  const link = () => ctrl.abort();
  if (signal) { if (signal.aborted) throw abortError(); signal.addEventListener("abort", link); }
  const timer = setTimeout(() => { why = "timeout"; ctrl.abort(); }, timeoutMs);
  try {
    let res;
    try { res = await fetch(`${API_BASE}/${model}:generateContent`, { method: "POST", headers: hdrs(apiKey), body: JSON.stringify(body), signal: ctrl.signal }); }
    catch (e) {
      if (signal && signal.aborted) throw abortError();
      if (why) throw timeoutError(`no answer within ${timeoutMs} ms`);
      throw Object.assign(new Error("مفيش اتصال بسيرفرات Google. اتأكد من النت وجرّب تاني."), { detail: "fetch: " + String((e && e.message) || e), netBeforeStart: true, busy: true });
    }
    const raw = await res.text();
    if (!res.ok) throw apiError(res.status, raw);
    let j; try { j = JSON.parse(raw); } catch (e) { throw Object.assign(new Error("رد غير مقروء من النموذج."), { busy: true, detail: "unreadable envelope" }); }
    if (j.promptFeedback && j.promptFeedback.blockReason) throw Object.assign(new Error("Google رفض الطلب ده."), { blocked: true, detail: "blocked: " + j.promptFeedback.blockReason });
    const cand = j.candidates && j.candidates[0];
    const text = ((cand && cand.content && cand.content.parts) || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    return { text, finish: cand && cand.finishReason, usage: j.usageMetadata };
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", link); }
}
