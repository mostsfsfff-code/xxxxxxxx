/* ───────────── Optional: Google's speech-to-text model, gemini-3.5-transcribe (v3.88) ─────────────
   OFF by default. Turn it on with setTranscribeModel(true) (or localStorage "clinix:audio:tmodel" = "1" / the model id).  It stays OFF until `npm run asr:eval`, run on real lectures, shows it
   beating the current path on term accuracy, latency and cost (v3.94: it was never measured against the current engine; nothing in this repo proves it better).

   It is a plain `generateContent` request (one answer, not a stream) that carries ONLY the audio and `audioTranscriptionConfig: { mode: "VERBATIM", customVocabulary: [...] }`; that is all Google
   documents for this model, so the app's own instruction (English medical terms / Latin digits, no intro) and temperature 0 are NOT sent to it, and the «words likely to be spoken» line of
   the normal path travels as `customVocabulary` instead (Google: up to 1 000 phrases, best results up to ~100, distinct domain terms only; it cannot be combined with diarization or word
   timestamps, which this app never asks for; one unary request ≤ 1 hour of audio). If you need the app's own rules, leave it off: the normal path applies them.
   Privacy: on a free key Google may use the content to improve its products (the same is true of every free-key request of this app); a paid key is not used for that.

   Whatever goes wrong (model not available for the key, a 4xx, a timeout, an empty answer) the caller falls back to the normal path for that piece, and a refusal that says
   "this model cannot be used here" (400 / 403 / 404) switches the model off for the rest of the session so the next pieces do not pay a failed round trip. */
import { API_BASE, hdrs, apiError, abortError, timeoutError } from "./gemini.js";
import { TRANSCRIBE_MODEL, isBannedModel } from "./models.js";

export const TRANSCRIBE_KEY = "clinix:audio:tmodel";
let _off = false;
export const __resetTranscribeModel = () => { _off = false; };
export const transcribeModelOff = () => { _off = true; };

/* "" = off, otherwise the model id to try first */
export function getTranscribeModel() {
  if (_off) return "";
  let v = "";
  try { v = String(window.localStorage.getItem(TRANSCRIBE_KEY) || ""); } catch (e) { v = ""; }
  if (v === "1" || v === "on") return TRANSCRIBE_MODEL;
  return v && /transcribe/i.test(v) && !isBannedModel(v) ? v : "";
}
export function setTranscribeModel(on) {
  _off = false;
  try { if (on) window.localStorage.setItem(TRANSCRIBE_KEY, typeof on === "string" ? on : "1"); else window.localStorage.removeItem(TRANSCRIBE_KEY); } catch (e) { /* ignore */ }
}

/* the bias list (v3.95): ONLY terms the student's own files / title contain, best first, distinct, 3+ letters, at most `max`.
   It is NOT padded from the built-in dictionary any more: a cardiology lecture used to receive ≈ 90 digestive terms that were never going to be said. */
export const VOCAB_MAX = 100;
export const AUDIO_LANGS = Object.freeze(["ar-EG", "en-US"]);     // language hint: Egyptian Arabic mixed with English
export function vocabularyFor(terms = [], max = VOCAB_MAX) {
  const seen = new Set(), out = [];
  for (const t of terms || []) {
    const w = String(t || "").replace(/\s+/g, " ").trim(), k = w.toLowerCase();
    if (w.length >= 3 && w.length <= 60 && !seen.has(k) && out.length < max) { seen.add(k); out.push(w); }
  }
  return out;
}

/* → the transcript (a string).  Throws the app's usual API errors (status, timeout …) and AbortError on cancel.
   `vocabulary` (optional) → customVocabulary; `languageCodes` (optional, e.g. ["ar-EG","en-US"]) → a language hint; if Google refuses it (400) the same request is sent once without it. */
export async function transcribeViaModel({ apiKey, model = TRANSCRIBE_MODEL, parts, signal, timeoutMs = 240000, fetchImpl, vocabulary = null, languageCodes = null }) {
  const doFetch = fetchImpl || globalThis.fetch;
  const audio = (parts || []).filter((p) => p && (p.inlineData || p.fileData));
  if (!audio.length) throw new Error("no audio part");
  if (signal && signal.aborted) throw abortError();
  const ctrl = new AbortController();
  const link = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", link, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    const cfg = { mode: "VERBATIM" };
    if (Array.isArray(vocabulary) && vocabulary.length) cfg.customVocabulary = vocabulary.slice(0, VOCAB_MAX);
    if (Array.isArray(languageCodes) && languageCodes.length) cfg.languageCodes = languageCodes;
    const body = { contents: [{ role: "user", parts: audio }], generationConfig: { audioTranscriptionConfig: cfg } };
    const send = () => doFetch(`${API_BASE}/${model}:generateContent`, { method: "POST", headers: hdrs(apiKey), body: JSON.stringify(body), signal: ctrl.signal });
    let res = await send(), raw = await res.text();
    if (res.status === 400 && cfg.languageCodes) { delete cfg.languageCodes; res = await send(); raw = await res.text(); }
    if (!res.ok) throw apiError(res.status, raw);
    let json = {}; try { json = JSON.parse(raw); } catch (e) { json = {}; }
    const finish = json.candidates && json.candidates[0] && json.candidates[0].finishReason;
    if (finish && finish !== "STOP") throw Object.assign(new Error(`unfinished:${finish}`), { unfinished: true });      // cut off → the normal path hears this piece
    const text = ((json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [])
      .filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    if (!text.trim()) throw Object.assign(new Error("empty"), { emptyReply: true });
    return text;
  } catch (e) {
    if (timedOut) throw timeoutError("transcribe-model");
    if (signal && signal.aborted) throw abortError();
    throw e;
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", link); }
}
