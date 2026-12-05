/* ───────────── Google's speech-to-text model, gemini-3.5-transcribe (v3.88 · PRIMARY engine since v3.97, by the owner's decision) ─────────────
   Switch it off with setTranscribeModel(false).  Its recognition quality has NOT been measured against the Lite path inside this project (`npm run asr:eval` on real lectures would).

   It is sent through the Interactions API (see transcribeViaModel below): ONLY the audio and `transcription_config`; the app's own instruction and temperature are not sent.
   Privacy: on a free key Google may use the content to improve its products (the same is true of every free-key request of this app).

   What happens when it fails is decided in audio.js / audiosched.js. */
import { uploadToGoogle, FILES_ENABLED } from "./gfiles.js";
import { API_ORIGIN } from "./config.js";
import { hdrs, apiError, abortError, timeoutError } from "./gemini.js";
import { TRANSCRIBE_MODEL, isBannedModel } from "./models.js";

export const TRANSCRIBE_KEY = "clinix:audio:tmodel";
let _off = false, _noHint = false;
export const __resetTranscribeModel = () => { _off = false; _noHint = false; };
export const transcribeModelOff = () => { _off = true; };

/* v4.06 · OFF by default: gemini-3.1-flash-lite is the primary engine.  On a real recording the piece this model heard came back with no English at all, and it takes no instructions.
   "1" / "on" (or a transcribe model id) switches it back on; the result "" = off, otherwise the model id */
export function getTranscribeModel() {
  if (_off) return "";
  let v = "";
  try { v = String(window.localStorage.getItem(TRANSCRIBE_KEY) || ""); } catch (e) { v = ""; }
  if (v === "" || v === "0" || v === "off") return "";
  if (v === "1" || v === "on") return TRANSCRIBE_MODEL;
  return v && /transcribe/i.test(v) && !isBannedModel(v) ? v : "";
}
export function setTranscribeModel(on) {
  _off = false;
  try { window.localStorage.setItem(TRANSCRIBE_KEY, on ? (typeof on === "string" ? on : "1") : "0"); } catch (e) { /* ignore */ }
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
/* v3.98 · the request as Google's current documentation shows it (https://ai.google.dev/gemini-api/docs/transcribe):
     Files API upload → POST /v1beta/interactions { model, input: [{ type: "audio", uri, mime_type }], generation_config: { transcription_config } }
   `custom_vocabulary` may NOT be combined with word timestamps or diarization (the API rejects it): this config never has either.
   `store: false` — the API keeps interactions by default.  The uploaded file is deleted afterwards (best effort; Google drops it after 48 h anyway).
   NEVER verified against the live service from this project. */
export const INTERACTIONS_URL = `${API_ORIGIN}/v1beta/interactions`;
export function transcriptionConfig({ vocabulary = null, languageCodes = null } = {}) {
  const cfg = { mode: { type: "verbatim" } };
  if (Array.isArray(vocabulary) && vocabulary.length) cfg.custom_vocabulary = vocabulary.slice(0, VOCAB_MAX);
  if (Array.isArray(languageCodes) && languageCodes.length) cfg.language_codes = [...languageCodes];
  return cfg;
}
/* the REST answer has no `output_text` (that is the SDKs' helper): the words are in steps[] → content[] → text */
export function parseInteraction(json) {
  const status = json && json.status;
  if (status && status !== "completed") throw Object.assign(new Error(`unfinished:${status}`), { unfinished: true });
  const text = ((json && json.steps) || []).filter((s) => s && s.type === "model_output")
    .flatMap((s) => s.content || []).filter((c) => c && c.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
  if (!text.trim()) throw Object.assign(new Error("empty"), { emptyReply: true });
  const u = (json && json.usage) || null, audio = u && (u.input_tokens_by_modality || []).find((m) => String(m.modality).toLowerCase() === "audio");
  return { text, usage: u ? { promptTokenCount: u.total_input_tokens || 0, audioTokens: (audio && audio.tokens) || 0 } : null };
}

export async function transcribeViaModel({ apiKey, model = TRANSCRIBE_MODEL, parts, signal, timeoutMs = 240000, fetchImpl, vocabulary = null, languageCodes = null, onUsage = null, onResend = null, onSend = null, useFiles = FILES_ENABLED }) {
  const doFetch = fetchImpl || globalThis.fetch;
  const audio = (parts || []).find((p) => p && (p.inlineData || p.fileData));
  if (!audio) throw new Error("no audio part");
  if (signal && signal.aborted) throw abortError();
  const ctrl = new AbortController();
  const link = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", link, { once: true });
  let timedOut = false, uploaded = "";
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    let input;
    if (audio.fileData) input = { type: "audio", uri: audio.fileData.fileUri, mime_type: audio.fileData.mimeType };
    else if (useFiles) {
      const { mimeType = "audio/ogg", data } = audio.inlineData;
      let f;
      try { f = await uploadToGoogle({ apiKey, mimeType, data, name: "lecture-audio", signal: ctrl.signal, activeWaitMs: 90000, ...(fetchImpl ? { fetchImpl } : {}) }); }
      catch (e) { if (ctrl.signal.aborted) throw e; throw Object.assign(new Error(`upload failed: ${(e && e.message) || e}`), { upload: true, status: e && e.status }); }
      uploaded = (String(f.fileUri).match(/files\/[^/?#]+$/) || [""])[0];
      input = { type: "audio", uri: f.fileUri, mime_type: f.mimeType || mimeType };
    } else input = { type: "audio", data: audio.inlineData.data, mime_type: audio.inlineData.mimeType };       // VITE_FILES_API=off
    const cfg = transcriptionConfig({ vocabulary, languageCodes: _noHint ? null : languageCodes });
    const send = () => { if (onSend) onSend(); return doFetch(INTERACTIONS_URL, { method: "POST", headers: hdrs(apiKey), body: JSON.stringify({ model, input: [input], store: false, generation_config: { transcription_config: cfg } }), signal: ctrl.signal }); };
    let res = await send(), raw = await res.text();
    /* only a refusal OF the language hint earns a second request, and the hint is then left out for the rest of the session */
    if (res.status === 400 && cfg.language_codes && /language/i.test(raw)) { delete cfg.language_codes; _noHint = true; if (onResend) onResend(); res = await send(); raw = await res.text(); }
    if (!res.ok) throw apiError(res.status, raw);
    let json = {}; try { json = JSON.parse(raw); } catch (e) { json = {}; }
    const out = parseInteraction(json);
    if (onUsage && out.usage) onUsage(out.usage);
    return out.text;
  } catch (e) {
    if (timedOut) throw timeoutError("transcribe-model");
    if (signal && signal.aborted) throw abortError();
    throw e;
  } finally {
    clearTimeout(timer); if (signal) signal.removeEventListener("abort", link);
    if (uploaded) Promise.resolve().then(() => doFetch(`${API_ORIGIN}/v1beta/${uploaded}`, { method: "DELETE", headers: { "x-goog-api-key": apiKey } })).catch(() => {});
  }
}
