/* ───────────── Audio files (v3.41): the recording is paid for ONCE ─────────────
   How Gemini charges for sound: every SECOND of audio is 32 tokens (1 minute = 1,920 · 1 hour = 115,200), whatever the format, the bitrate or the
   sample rate. So "smaller file" saves upload time but not one token; what costs tokens is DURATION × THE NUMBER OF REQUESTS THAT CARRY THE AUDIO.

   This app sends the source with every request of an analysis (words + explanation + summary = 3-5) and with every chat turn. A 30-minute lecture
   left as audio would cost 57,600 tokens × each of them. So the recording is turned into TEXT one time, right when the student adds it
   (docs.js → readItem), and from then on it is an ordinary text item: the analysis, the chat, the batch and the exam builder never see the audio again.
   Speech is about 5-8 times fewer tokens as text (a minute ≈ 150 words ≈ 250 tokens, against 1,920 as audio).

   What keeps the quality (nothing below changes how the words are heard):
   • v3.42: before the upload the file is shrunk on the phone to 16 kHz mono Opus 32 kbps (audiopack.js) — what Gemini hears anyway, 4× fewer bytes to upload;
     if that is not possible, or Google refuses it, the ORIGINAL goes untouched (no speed-up, no cutting of the sound);
   • ONE request, no thinking, no second "hedged" model racing the first (noHedge in gemini.js: a race would pay for the same audio twice);
   • v3.91 · ONE request per lecture (or per piece) on gemini-3.1-flash-lite FIRST (models.js → audioModelOrder; before any other Lite model, which lose accuracy on audio), Flash / Pro only
     as the fail-over of a 429 / 503 or of a loop; the old gate that re-sent «Arabized» pieces to Pro as audio is gone — a single TEXT request on Flash restores the English medical terms instead
     (audioger.js, Structured Output patches applied in code, skipped silently when the free Flash quota is gone);
   v3.94 · that correction is now LOCAL first (audiophon.js: Arabic spelling → English term by sound, 0 requests, no key needed) and the Flash request only CHOOSES among a few candidates for the
   phrases the local pass could not settle (one small request, none at all when there is nothing ambiguous): the lecture is never sent whole;
   • v3.91 · the recording is cleaned locally before the compression (audiopack.js: high-pass · presence · compressor) and every request carries the terms of the student's own files
     (lecture title, open PDFs / notes: audioterms.js, regex only, 0 requests) as «expected words, only if really heard»;
   • the same file is never transcribed twice (fingerprint → cached transcript);
   • big files go up once through the Files API straight from the File (no base64 copy); small ones inline.

   Safety net (this runs against Google's live API and must never be able to hurt an analysis):
   • Google refuses the format (m4a / webm / amr …) → the file is decoded in the browser, turned into 16 kHz mono WAV (what Gemini hears anyway) and sent once more;
   • Google cannot use the uploaded link → the request is repeated (inline when the file is small, a fresh upload otherwise);
   • silence / music / no speech → an honest message, never an empty "lesson".
   The functions that talk to the network are injectable (`deps`), so all of this is tested without a network. */

import { runOnce, getModelLists, isTransient } from "./gemini.js";
import { tierOf } from "./router.js";
import { orderForTask, noteQuotaError, noteSend, gerModels } from "./quota.js";
import { uploadToGoogle, FILES_ENABLED, looksLikeFileError, recallUpload, rememberUpload, forgetUpload } from "./gfiles.js";
import { store } from "./storage.js";
import { AUDIO_MIME, isAudioFile, mimeFor } from "./audio-types.js";
import { packAudio, PACK } from "./audiopack.js";
import { createAudioProgress, timingLine } from "./audio-progress.js";
import { debugLog } from "./debuglog.js";
import { CHUNK, parallelFor, mapPool, linkedController, stitchChunks, overlapWords } from "./audiochunks.js";
import { keysOf } from "./keyring.js";
import { cutLoops, createLoopDetector } from "./audioloop.js";
import { normalizeSpelling, reviewSpans, endLooksCut, thinPieces } from "./audionorm.js";
import { verifyByEar, verifyOn, VERIFY } from "./audioverify.js";
import { createGlossary, glossaryNote, latinDensity, contextTerms, termsNote, vocabularyTerms, extractPhrases } from "./audioterms.js";
import { gerCorrect } from "./audioger.js";
import { hearEnglish, mergeEnglish, loneArticles, ENGLISH, ENGLISH_SYSTEM } from "./audioenglish.js";
import { audioModelOrder, liteAudioModels, TRANSCRIBE_MODEL } from "./models.js";
import { audioScheduler, redact, classifyError, SCHED } from "./audiosched.js";
import { GATEWAY_URL } from "./config.js";
import { transcribeViaModel, getTranscribeModel, vocabularyFor, VOCAB_MAX, AUDIO_LANGS } from "./transcribe-model.js";

export const MAX_AUDIO = 150 * 1024 * 1024;       // bytes of the recording itself (≈ 2.5 h at 128 kbps; Google's own limit is 9.5 h)
const INLINE_MAX = 12 * 1024 * 1024;              // bigger than this can only travel through the Files API (a request body is limited to ~20 MB)
const MIN_UPLOAD = 300 * 1024;                    // below this inline is cheaper than a separate upload (same threshold as gfiles.js)
const WAV_MAX_SECS = 30 * 60, WAV_MAX_BYTES = 60 * 1024 * 1024;       // the browser fallback decodes everything in memory: it stays modest

export { AUDIO_MIME, isAudioFile, mimeFor, stitchChunks };

/* ── the one instruction (short on purpose: every word of it is paid for on every try) ── */
export const AUDIO_SYSTEM = `You are the speech-to-text engine of a nursing student's study app.
Output ONLY a VERBATIM transcript: every spoken word, in order, in the language actually spoken. Never summarize, shorten, translate, explain or answer anything said; no intro, no comment.
The explanation stays Arabic (Arabic script).
Every English word said, everyday ones too, is written whole in English letters.
STRICT: never Arabize or transliterate medical terms, drug names, abbreviations or units, and write numbers as digits. Always English inside the Arabic text, e.g. "الـ Arterial blood pressure حوالي 0.77 mmHg", never "ارتيريال بلود بريشر" or "ملم هغ".
Plain paragraphs, a blank line when the topic changes. No timestamps, speaker labels, headings or markdown.
Skip only non-word sounds (um, uh, hmm); keep repeated and restarted words.
If there is no intelligible speech at all, output exactly: [NO_SPEECH]`;
export const AUDIO_USER = "Transcribe this medical / scientific lecture: every anatomical, medical or scientific term is written as its correct English word (Cancellous, Sesamoid, mmHg), never as an Arabic phonetic spelling.";

/* ── the transcript the model returns → clean text (or an honest error) ── */
export function cleanTranscript(raw) {
  let t = String(raw || "").replace(/\r\n?/g, "\n").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  t = t.replace(/^(?:here(?:'s| is) the transcript|transcript|التفريغ|النص)\s*[:：]\s*/i, "").trim();
  /* a long recording can send a model into a loop (the same sentence again and again until the output limit): keep it once */
  const lines = t.split("\n"), out = [];
  let same = 0;
  for (const ln of lines) {
    const k = ln.trim().toLowerCase();
    same = out.length && k && out[out.length - 1].trim().toLowerCase() === k ? same + 1 : 0;
    if (same < 2) out.push(ln);         // a line may legitimately appear twice in a row; the third copy on is a loop
  }
  t = out.join("\n");
  t = cutLoops(t);                    // v3.88 · a repeated sentence (≥ 4 in a row) or paragraph (100–4 000 characters, twice in a row): the first copy stays — linear time, no backtracking regex
  return t.replace(/\n{3,}/g, "\n\n").trim();
}
export const hasSpeech = (t) => !!t && !/^\[?\s*NO_SPEECH\s*\]?\.?$/i.test(t.trim()) && t.replace(/\s+/g, "").length >= 12;

/* ── fingerprint of a file (size + hash of its first and last 64 KB): the same recording is never paid for twice ── */
export async function fingerprint(file) {
  const edge = 65536;
  const head = new Uint8Array(await file.slice(0, edge).arrayBuffer());
  const tail = file.size > edge * 2 ? new Uint8Array(await file.slice(file.size - edge).arrayBuffer()) : new Uint8Array(0);
  const all = new Uint8Array(head.length + tail.length);
  all.set(head, 0); all.set(tail, head.length);
  let hex = "";
  try {
    if (globalThis.crypto && globalThis.crypto.subtle) {
      const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", all));
      hex = [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch (e) { hex = ""; }
  if (!hex) { let h = 2166136261; for (let i = 0; i < all.length; i++) { h ^= all[i]; h = Math.imul(h, 16777619) >>> 0; } hex = h.toString(16); }
  return `${file.size}-${hex}`;
}

/* ── remembered transcripts (IndexedDB through the app's store; the newest 30) ── */
const IDX = "clinix:audio:idx";
export const audioCache = {
  /* v4.03 · every remembered transcript, gone (the lessons the student saved keep their own text: they are not touched) */
  async clear() {
    try {
      for (const fp of (await store.get(IDX)) || []) { try { await store.del(`clinix:audio:${fp}`); } catch (e) { /* ignore */ } }
      await store.del(IDX);
    } catch (e) { /* a storage problem never reaches the student */ }
  },
  async get(fp) { try { const r = await store.get(`clinix:audio:${fp}`); return r && typeof r.text === "string" ? r : null; } catch (e) { return null; } },
  async set(fp, rec) {
    try {
      await store.set(`clinix:audio:${fp}`, rec);
      let idx = (await store.get(IDX)) || [];
      idx = [fp, ...idx.filter((x) => x !== fp)];
      for (const old of idx.slice(30)) { try { await store.del(`clinix:audio:${old}`); } catch (e) { /* ignore */ } }
      await store.set(IDX, idx.slice(0, 30));
    } catch (e) { /* a cache problem never reaches the student */ }
  },
};

/* v3.97 · the pieces of a LONG recording that are already heard, kept until the whole transcript exists: adding the same file again sends only what is missing */
export const partsStore = {
  async get(fp) { try { return (await store.get(`clinix:audio:part:${fp}`)) || {}; } catch (e) { return {}; } },
  async set(fp, v) { try { await store.set(`clinix:audio:part:${fp}`, v); } catch (e) { /* memory only */ } },
  async del(fp) { try { await store.del(`clinix:audio:part:${fp}`); } catch (e) { /* ignore */ } },
};

/* v3.97 · sent to Flash-Lite only (the speech model takes no instructions) */
export const LITE_NOTE = "قواعد التفاصيل: اكتب الأرقام والجرعات والوحدات والاختصارات وأسماء الأدوية زي ما اتسمعت بالظبط، ومتحذفش أي نفي (مش، ما…ش، لا، not, no)، ومتكملش ولا تصحح كلام المحاضر، ولو كلمة مش واضحة متخمنهاش من القاموس.";
/* v4.00 · a short natural-language description of the recording, for Flash-Lite only.  The title is used only when it says something (not a phone's automatic file name). */
const GENERIC_TITLE = /^(whats ?app|audio|aud|voice|record(ing)?|new ?record(ing)?|rec|ptt|vn|track|memo|untitled|تسجيل|صوت|ريكورد)([\s_.()-]|\d|$)/i;
export function lectureTitle(name) {
  const t = String(name || "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[«»"\n\r]+/g, " ").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  const letters = (t.match(/[a-z\u0621-\u064a]/gi) || []).length;
  return letters >= 4 && letters >= t.replace(/\s/g, "").length / 2 && !GENERIC_TITLE.test(t) ? t.slice(0, 90) : "";
}
export function lectureNote(name) {
  const title = lectureTitle(name);
  return "About this recording: a university medical / nursing lecture given in Egypt. The lecturer speaks Egyptian colloquial Arabic and switches into English for medical terms, often inside one sentence. " +
    "Write the Arabic words in the Egyptian form you hear (do not turn them into Modern Standard Arabic) and the English words in English letters." +
    (title ? ` The recording is titled «${title}»: background only, never write anything that is not said.` : "");
}
export const LITE_TERMS = 30;
export const contextNote = (tail) => (tail ? `للسياق فقط، ده آخر كلام اتقال قبل المقطع ده. متكتبوش تاني: «${tail}»` : "");
const lastWords = (t, n = 25) => String(t || "").trim().split(/\s+/).slice(-n).join(" ");
function dropEcho(tail, text) {                                    // a model that repeats the context it was shown: only a LONG repeat is removed
  if (!tail) return text;
  const ov = overlapWords(tail, text);
  if (!(ov.drop >= 8)) return text;
  const words = [...text.matchAll(/\S+/g)];
  return words[ov.drop] ? text.slice(words[ov.drop].index) : text;
}

/* ── browser fallback: any format the browser can play → 16 kHz mono 16-bit WAV (Gemini downsamples to 16 kHz mono itself, so nothing audible is lost) ── */
export function resampleLinear(data, from, to) {
  if (from === to) return data;
  const n = Math.max(1, Math.round((data.length * to) / from)), out = new Float32Array(n), k = from / to;
  for (let i = 0; i < n; i++) {
    const p = i * k, i0 = Math.floor(p), i1 = Math.min(data.length - 1, i0 + 1), f = p - i0;
    out[i] = data[i0] * (1 - f) + data[i1] * f;
  }
  return out;
}
export function encodeWav(samples, rate = 16000) {
  const buf = new ArrayBuffer(44 + samples.length * 2), dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, "data"); dv.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}
export async function decodeToWav(file) {
  const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
  if (!AC) throw new Error("المتصفح ده مش بيقدر يفتح الملف الصوتي ده. حوّله MP3 أو M4A وارفعه تاني.");
  if (file.size > WAV_MAX_BYTES) throw new Error("صيغة الملف الصوتي ده مش مقبولة والملف كبير على التحويل. حوّله MP3 وارفعه.");
  let ctx;
  try { ctx = new AC({ sampleRate: 16000 }); } catch (e) { ctx = new AC(); }
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    if (buf.duration > WAV_MAX_SECS) throw new Error("صيغة الملف الصوتي ده مش مقبولة والتسجيل طويل على التحويل. حوّله MP3 وارفعه.");
    const mono = new Float32Array(buf.length), ch = buf.numberOfChannels;
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < buf.length; i++) mono[i] += d[i] / ch; }
    return encodeWav(resampleLinear(mono, buf.sampleRate, 16000), 16000);
  } catch (e) {
    if (e && /مش/.test(e.message || "")) throw e;
    throw new Error("مقدرتش أفتح الملف الصوتي ده (تالف أو صيغته غريبة). جرّب MP3 أو M4A.");
  } finally { try { ctx.close(); } catch (e) { /* ignore */ } }
}

/* a Blob → base64 (no FileReader: it does not exist outside a browser, and this must also run in the tests) */
const readB64 = async (blob) => {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
};

/* Google said "I cannot take this format" (and not "bad key" / "busy") */
export const looksLikeFormatError = (e) => {
  const m = `${(e && e.message) || ""} ${(e && e.detail) || ""}`;
  return !!e && (e.status === 400 || e.status === 415 || !e.status) && /mime|unsupported|not supported|invalid argument|audio|decode|format|codec/i.test(m)
    && !/api key|quota|rate|busy|overload|exhausted|timeout|مفيش اتصال/i.test(m);
};

/* the next model to try after `tried` failed: the weakest of the STRONGER tiers first, then another of the same tier, and only as a last resort a weaker one (null = nothing left) */
const RANK = { weak: 0, mid: 1, strong: 2 };
const rank = (m) => RANK[tierOf(m)];
export function nextStronger(list, tried) {
  const done = new Set(tried), left = [...new Set(list || [])].filter((m) => !done.has(m));
  if (!left.length) return null;
  const top = done.size ? Math.max(...[...done].map(rank)) : -1;
  const up = left.filter((m) => rank(m) > top).sort((a, b) => rank(a) - rank(b));
  if (up.length) return up[0];
  const same = left.filter((m) => rank(m) === top);
  return same.length ? same[0] : left.sort((a, b) => rank(b) - rank(a))[0];
}

/* the transcript of one recording.  → { text, truncated?, cached, via: "native" | "wav" }   (throws a message written for the student)
   v3.84.8 · `onProgress({ stage, pct, stagePct, label, detail })` reports ONE honest bar for the whole job (audio-progress.js):
   packing → uploading → processing (Google: PROCESSING → ACTIVE) → transcribing → ready. 100 % exists only at «ready». `onStatus(label)` keeps working as before.
   One AbortSignal stops every stage: the compression loop, the upload (XHR abort), the ACTIVE polling and the transcription request. */
export async function transcribeAudio(file, { apiKey, signal, onStatus = () => {}, onProgress = () => {}, context = null, terms: termsIn = null, english = "off", reuse = true, deps = {} } = {}) {
  const trail = [], started = Date.now();
  const d = { run: runOnce, upload: uploadToGoogle, cache: audioCache, lists: getModelLists, toWav: decodeToWav, uploads: FILES_ENABLED, pack: packAudio, recall: recallUpload, remember: rememberUpload, forget: forgetUpload, log: debugLog, parts: partsStore, sched: audioScheduler, viaModel: transcribeViaModel, ger: gerCorrect, verify: verifyOn(), ...deps };
  const sink = d.log;
  d.log = (tag, detail) => {
    if (/^audio-/.test(tag) && trail.length < 120) trail.push(`${Math.round((Date.now() - started) / 1000)}s ${tag.slice(6)} ${JSON.stringify(detail)}`.replace(/AIza[\w-]{10,}|AQ\.[\w-]{10,}/g, "***").slice(0, 220));
    sink(tag, detail);
  };
  const keyCount = () => { try { return d.keyCount === undefined ? keysOf("gemini").length : d.keyCount; } catch (e) { return 0; } };
  const aborted = () => { if (signal && signal.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" }); };
  if (!apiKey) throw new Error("الصوت بيتحوّل لنص بـ Google Gemini، ومحتاج مفتاح. أضف مفتاح من أيقونة 🔑.");
  if (file.size > MAX_AUDIO) throw new Error(`الملف الصوتي كبير (${Math.round(file.size / 1048576)} ميجا) والحد ${Math.round(MAX_AUDIO / 1048576)} ميجا. قسّمه أو قصّه.`);
  if (file.size < 1024) throw new Error("الملف الصوتي فاضي أو تالف.");
  aborted();

  /* v3.91 · the expected words: the recording's own name + the files open next to it (regex over text that is already in memory: no request, no token) */
  let terms = [];
  const termSrc = { title: (context && context.title) || file.name || "", items: (context && context.items) || [] };
  try { terms = Array.isArray(termsIn) ? termsIn.slice(0, 50) : [...new Set([...extractPhrases(termSrc, { max: 12 }), ...contextTerms(termSrc)])].slice(0, 50); } catch (e) { terms = []; }
  let vocabMemo = null;                                    // built only when the optional speech model is on (up to 100 terms)
  const vocabTerms = () => { if (!vocabMemo) { try { vocabMemo = Array.isArray(termsIn) ? termsIn.slice(0, VOCAB_MAX) : vocabularyTerms(termSrc, { max: VOCAB_MAX }); } catch (e) { vocabMemo = []; } } return vocabMemo; };
  /* v4.00 · a long list of expected words makes a model write words nobody said: Flash-Lite gets the first LITE_TERMS only (the later correction stage still has them all) */
  const hint = termsNote(terms.slice(0, LITE_TERMS));
  const about = d.liteContext === false ? null : lectureNote(termSrc.title);

  const willPack = !!deps.pack || (typeof globalThis.AudioEncoder !== "undefined" && file.size >= PACK.minBytes && file.size <= PACK.maxBytes);
  const prog = createAudioProgress({ packing: willPack, emit: (p) => { onStatus(p.detail && p.stage !== "packing" && p.stage !== "ready" ? `${p.label} (${p.detail})` : p.label); onProgress(p); } });

  const fp = await fingerprint(file);
  aborted();
  /* v4.02 · "lite" / "flash": every piece is heard a second time for its English (audioenglish.js).  Its transcript is remembered apart, so a recording transcribed
     before this existed is heard again instead of returning the old text. */
  const enMode = english === "lite" || english === "flash" ? english : "off";
  const cacheKey = enMode === "off" ? fp : `${fp}:en`;
  /* v4.03 · reuse = false (the app): a recording added again is heard again; what older versions remembered is deleted */
  if (!reuse && d.cache.clear) await d.cache.clear();
  const hit = reuse ? await d.cache.get(cacheKey) : null;
  if (hit) {
    prog.ready("الصوت ده اتفرّغ قبل كده، بنجيبه من الذاكرة (من غير توكنز) ✓");
    let extra = {}, text = hit.text;
    if (hit.heard || hit.review) extra = { heard: hit.heard, edits: hit.edits, review: hit.review, checks: hit.checks };
    else try {                                          // v3.96 · a transcript remembered by an older version gets the offline spelling pass too (no request)
      const s = normalizeSpelling(hit.text, { terms });
      text = s.text; extra = { heard: s.edits.length ? hit.text : undefined, edits: s.edits, review: reviewSpans(text), checks: { endCut: endLooksCut(text), thin: [], noFinish: 0 } };
    } catch (e) { /* the remembered text as it is */ }
    return { text, ...extra, truncated: !!hit.truncated, cached: true, via: hit.via || "native" };
  }

  /* where the recording travels: a link (big files, uploaded once straight from the File) or inline (small ones) */
  let uploaded = false;
  const partsFor = async (blob, mime, { fresh = false } = {}) => {
    aborted();
    if (d.uploads && blob.size >= MIN_UPLOAD) {
      try {
        const ukey = `audio:${fp}:${blob.size}`;                      // the SAME bytes (original or packed) are never uploaded twice
        const known = fresh ? null : d.recall(ukey, apiKey);
        if (known && known.fileUri) { uploaded = true; d.log("audio-upload", { reused: true, bytes: blob.size }); return [{ fileData: { mimeType: known.mimeType || mime, fileUri: known.fileUri } }, { text: AUDIO_USER }]; }
        prog.uploading(0, blob.size);
        const onUp = (done, total) => prog.uploading(done, total);
        const onProc = (st) => prog.processing(st.waitedMs || 0);
        const f = await d.upload({ apiKey, mimeType: mime, blob, name: (file.name || "audio").slice(0, 100), signal, onProgress: onUp, onProcessing: onProc, activeWaitMs: 90000 });
        if (f && f.fileUri) { uploaded = true; try { d.remember(ukey, apiKey, f); } catch (e) { /* memory only */ } return [{ fileData: { mimeType: f.mimeType || mime, fileUri: f.fileUri } }, { text: AUDIO_USER }]; }
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        d.log("audio-upload", { failed: String((e && e.message) || e).slice(0, 120) });
        /* the upload failed: a small file still goes inline; a big one cannot */
      }
    }
    uploaded = false;
    if (blob.size > INLINE_MAX) throw new Error("مقدرتش أرفع الملف الصوتي (النت أو Google). جرّب تاني أو ارفع ملف أصغر.");
    return [{ inlineData: { mimeType: mime, data: await readB64(blob) } }, { text: AUDIO_USER }];
  };

  /* a rough length from the size (128 kbps ≈ 16 KB/s) only to set patient timeouts: Google reads audio fast, but the first word comes after it has heard it */
  const secs = Math.min(3 * 3600, file.size / 16000);
  const expectedChars = Math.round(secs * 14);
  let realSecs = 0;                                  // v3.97: the packer knows the true length (a file-size guess would misjudge the token budget)
  /* v3.88 · ONE guarded request for a recording (or one piece of it):
       • the stream is watched LIVE: when the tail of the text becomes a loop (the same sentence 4×, the same 100–4 000 character block twice) the request is stopped at once;
       • a loop, a 503 / busy / timeout (isTransient) → the SAME piece, and only it, is sent again to the next STRONGER model (nextStronger), at most CHUNK.maxAttempts in all;
       • the first attempt carries the whole ordered list exactly as before, so the engine's own fail-over inside one request is unchanged;
       • if every attempt looped, the best text found (cut at the start of the loop) is kept rather than losing the piece; if they failed for another reason the error is thrown;
       • gemini-3.5-transcribe first when it has room (audiosched.js), a Flash-Lite engine otherwise (v4.00: models.js → LITE_AUDIO_ORDER). */
  const stats = { failedParts: [], retries: 0, used: new Set(), incomplete: 0, noFinish: 0, exhausted: false,
    /* v3.98 · where each piece went and WHY: noCapacity / circuitOpen = nothing was sent to the speech model; quota429 = Google really refused it */
    route: { speech: 0, lite: 0, noCapacity: 0, circuitOpen: 0, quota429: 0, otherError: 0 } };                                     // v3.89: every move to another model (a loop, a 503, a timeout) is counted and shown
  const sched = d.sched, badKeys = new Set();
  const ownKeys = () => { try { return d.keys ? d.keys() : keysOf("gemini"); } catch (e) { return []; } };
  const clean = (e) => redact((e && e.message) || e, [apiKey, ...ownKeys()]);
  const exhausted = (keys, models) => {
    stats.exhausted = true;
    const left = Math.min(...keys.flatMap((k) => models.map((m) => sched.openFor(k, m) || 60000)));
    const when = left > 3600e3 ? "الحصة اليومية بتتجدد منتصف الليل بتوقيت المحيط الهادي." : `جرّب تاني بعد حوالي ${Math.max(1, Math.ceil(left / 60000))} دقيقة.`;
    return Object.assign(new Error(`حصة التفريغ على مفتاحك خلصت دلوقتي. ${when}`), { status: 429, quotaExhausted: true });
  };
  const runGuarded = async ({ patient = false, parts: rawParts, secs: pieceSecs, sig, onChars = () => {}, tag = "", meta = {} }) => {
    const gone = () => { if (sig && sig.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" }); };
    const expected = Math.round(pieceSecs * 14);
    gone();
    const parts = [...rawParts, { text: LITE_NOTE }, ...(about ? [{ text: about }] : []), ...(hint ? [{ text: hint }] : [])];      // the expected words stay LAST
    const lists = d.lists(apiKey);
    const ranked = audioModelOrder(orderForTask(apiKey, "audio", [...new Set([...(lists.fast || []), ...(lists.pro || [])])]));
    const engines = d.liteModels || liteAudioModels(ranked);                          // v4.00: the Lite engines, most accurate first (models.js)
    const gaveUp = new Set();
    /* an uploaded link belongs to the key that uploaded it */
    const keys = rawParts.some((p) => p && p.fileData) ? [apiKey] : [...new Set([apiKey, ...ownKeys()])].filter(Boolean);
    const tm = d.tmodel === undefined ? (GATEWAY_URL ? "" : getTranscribeModel()) : d.tmodel;
    const vocabulary = tm ? vocabularyFor(vocabTerms()) : [];
    const tmTokens = () => sched.estimate(tm, pieceSecs, vocabulary.join(" ").length);
    const liteChars = AUDIO_SYSTEM.length + parts.reduce((n, p) => n + (p.text ? p.text.length : 0), 0);
    const liteEstimate = (m) => sched.estimate(m, pieceSecs, liteChars);
    /* the first Lite engine that can be asked now or within the longest wait: a short per-minute limit is waited for (accuracy), a long closure (day quota, retired) is not */
    const pickLite = (usableKeys) => {
      const left = engines.filter((m) => !gaveUp.has(m));
      return left.find((m) => usableKeys.some((k) => sched.openFor(k, m) <= SCHED.maxWaitMs)) || left[left.length - 1] || engines[engines.length - 1];
    };
    let tmDone = !tm, liteHits = 0, why = "";

    /* → the transcript, or null when this piece has to go on to another lane.  A bad key or a bad request is thrown: another model would not cure it. */
    const viaSpeechModel = async (ticket) => {
      let usage = null;
      try {
        const text = await d.viaModel({ apiKey: ticket.key, model: tm, parts: rawParts, signal: sig, vocabulary, languageCodes: AUDIO_LANGS, timeoutMs: 150000, onUsage: (u) => { usage = u; }, onResend: () => ticket.again(), onSend: () => ticket.sent(), useFiles: d.uploads !== false });
        if (text && !createLoopDetector().check(text, true)) {
          ticket.ok({ promptTokens: usage && usage.promptTokenCount, audioTokens: usage && usage.audioTokens, secs: pieceSecs });
          stats.route.speech++; onChars(text.length); meta.model = tm; meta.attempts = 1; stats.used.add(tm); return text;
        }
        ticket.fail(); tmDone = true; why = "otherError";
        d.log("audio-route", { tag, from: tm, why: "loop-or-empty", sent: true });
        return null;
      } catch (e) {
        if (e && e.upload) ticket.cancel(); else ticket.fail();
        if ((e && e.name === "AbortError") || (sig && sig.aborted)) throw e;
        if (rawParts.some((p) => p && p.fileData) && looksLikeFileError(e)) throw e;      // the link we were given is bad: the caller uploads again
        const kind = sched.trip(ticket.key, tm, e);
        d.log("audio-route", { tag, from: tm, why: kind, sent: !(e && e.upload), status: e && e.status, detail: clean(e).slice(0, 100) });
        if (kind === "auth") { badKeys.add(ticket.key); if (keys.every((k) => badKeys.has(k))) throw e; return null; }
        if (kind === "bad-request") throw e;
        if (kind === "quota-day" || kind === "quota-none") { try { noteQuotaError(ticket.key, tm, e.quota); } catch (e2) { /* books only */ } }
        why = /^quota/.test(kind) ? "quota429" : "otherError";
        if (!/^quota/.test(kind)) tmDone = true;                                        // another KEY may still have room; another try of this piece after any other failure may not
        return null;
      }
    };

    for (;;) {
      gone();
      const usable = keys.filter((k) => !badKeys.has(k));
      /* 1 · the speech model, only if it has room NOW (never queued for) */
      if (!tmDone) {
        let t = null;
        for (const key of usable) if ((t = sched.tryReserve(key, tm, tmTokens()))) break;
        if (t) { const text = await viaSpeechModel(t); if (text !== null) return text; continue; }
        if (!why && usable.length) {
          const reason = sched.reason(usable[0], tm, tmTokens());
          why = /^(circuit|daily)/.test(reason) ? "circuitOpen" : "noCapacity";
          d.log("audio-route", { tag, from: tm, why: why === "circuitOpen" ? "circuit-open" : "no-capacity", reason, sent: false });
        }
      }
      /* 2 · Flash-Lite — or whichever of the two gets room first */
      const lite = pickLite(usable), allLanes = tm ? [...engines, tm] : engines;
      const options = usable.map((key) => ({ key, model: lite, tokens: liteEstimate(lite), clamp: true }));
      if (!tmDone) options.push(...usable.map((key) => ({ key, model: tm, tokens: tmTokens() })));
      const ticket = await sched.acquire(options, { signal: sig, maxWaitMs: stats.exhausted ? 0 : d.maxWaitMs });
      if (!ticket) {
        if (engines.some((m) => m !== lite && !gaveUp.has(m))) { gaveUp.add(lite); continue; }      // the other Lite engine has its own allowance
        throw exhausted(usable, allLanes);
      }
      if (ticket.model !== lite) { const text = await viaSpeechModel(ticket); if (text !== null) return text; continue; }
      try { const text = await viaLite(ticket, lite); stats.route.lite++; if (tm && why) stats.route[why]++; return text; }
      catch (e) {
        if (e && e.liteQuota) { if (!e.hinted && usable.length < 2) liteHits++;           // no time given by Google: nothing to wait for
          if (++liteHits >= 1 + usable.length) {
            gaveUp.add(lite); liteHits = 0;
            if (engines.every((m) => gaveUp.has(m))) throw exhausted(usable, allLanes);
          }
          continue; }
        if (e && e.fatal && usable.length > 1) { badKeys.add(ticket.key); continue; }
        throw e;
      }
    }

    async function viaLite(ticket, lite) {
    const ordered = [lite, ...ranked.filter((m) => m !== lite)];                      // the others only rescue a loop / outage
    const tried = new Set();
    let models = ordered, lastErr = null, kept = "", loopsOnly = true, cutOff = "", cutModel = "";
    for (let attempt = 0; attempt < CHUNK.maxAttempts; attempt++) {
      gone();
      const actrl = linkedController(sig), det = createLoopDetector();
      let loop = null, model = "", seen = "", unfinished = "";
      try {
        const r = await d.run({
          apiKey: ticket.key, task: "audio", models: [models[0]], system: AUDIO_SYSTEM, parts,
          spec: { levels: ["medium"], budget: 1024 }, maxOut: tag ? 20000 : 60000,
          firstMs: patient ? CHUNK.firstByteMs * 1.5 : CHUNK.firstByteMs, idleMs: CHUNK.firstByteMs,
          noHedge: true, signal: actrl.signal,
          onText: (full, m) => {
            seen = String(full || ""); if (m) model = m;
            onChars(seen.length);
            if (!loop) { const hit = det.check(seen); if (hit) { loop = hit; actrl.abort(); } }       // stop paying for the loop the moment it shows
          },
        });
        const text = r && typeof r === "object" ? r.text : r;
        if (r && typeof r === "object" && r.model) model = r.model;
        if (!loop) loop = det.check(String(text || ""), true);                                          // a non-streamed answer is checked once, whole
        /* v3.95 · an answer that did not end with STOP (the output limit, a filter …) is missing the end of the audio: it is never accepted silently */
        if (!loop && r && typeof r === "object" && r.finish && r.finish !== "STOP") unfinished = String(r.finish);
        if (!loop && !unfinished && r && typeof r === "object" && r.finish === null) stats.noFinish++;     // the stream closed without saying it was done: flagged, not re-paid
        ticket.ok({ promptTokens: r && r.usage && r.usage.promptTokenCount, secs: pieceSecs });
        if (!loop && !unfinished) { meta.model = model || models[0]; meta.attempts = attempt + 1; stats.used.add(meta.model); return text; }
        seen = String(text || "");
        if (unfinished) { loopsOnly = false; if (seen.length > cutOff.length) { cutOff = seen; cutModel = model || models[0]; } }
      } catch (e) {
        if (!loop) {
          if ((e && e.name === "AbortError") || (sig && sig.aborted)) throw e;
          const kind = classifyError(e);
          const gone404 = kind === "unavailable" && engines.some((m) => m !== lite && !gaveUp.has(m));
          if ((/^quota/.test(kind) && models[0] === lite) || (gone404 && models[0] === lite)) {   // this engine's own allowance (or it is retired): the scheduler decides what is asked next
            ticket.fail(); sched.trip(ticket.key, lite, e);
            if (gone404) gaveUp.add(lite);
            d.log("audio-route", { tag, from: lite, why: kind });
            throw Object.assign(new Error("lite-quota"), { liteQuota: true, hinted: !!((e.quota && e.quota.retryMs) || e.retryAfterMs) });
          }
          if (looksLikeFormatError(e) || looksLikeFileError(e) || (!isTransient(e) && kind !== "unavailable")) throw e;
          lastErr = e; loopsOnly = false;
        }
      }
      if (loop) { const cut = cutLoops(seen); if (cut.length > kept.length) kept = cut; }
      d.log("audio-guard", { tag, attempt, model: model || models[0], why: unfinished ? `unfinished:${unfinished}` : loop ? `loop:${loop.period}x${loop.copies}` : redact((lastErr && (lastErr.status || lastErr.message)) || "", [apiKey, ...keys]).slice(0, 60) });
      tried.add(model || models[0]);
      /* v4.05.2: a TIME-OUT says nothing against Lite: the other Lite engine first (a loop still goes to a stronger model, as before) */
      const next = (!loop && lastErr && lastErr.timeout && engines.find((m) => ordered.includes(m) && !tried.has(m) && !gaveUp.has(m))) || nextStronger(ordered, tried);
      if (!next) break;
      stats.retries++;
      models = [next];
      if (attempt + 1 < CHUNK.maxAttempts) { const t = await sched.acquire([{ key: ticket.key, model: next, tokens: liteEstimate(next), clamp: true }], { signal: sig }); if (!t) break; ticket = t; }
    }
    /* every model that answered stopped early: the longest part is delivered, FLAGGED as incomplete (and not cached) */
    if (cutOff && cutOff.length >= kept.length) { stats.incomplete++; meta.incomplete = true; meta.model = cutModel; meta.attempts = tried.size; stats.used.add(cutModel); return cutOff; }
    if (kept && (loopsOnly || !lastErr)) { meta.model = [...tried].pop(); meta.attempts = tried.size; return kept; }
    if (lastErr) throw lastErr;
    if (kept) return kept;
    throw new Error("التفريغ دخل في تكرار ومقدرتش أكمله. جرّب تاني.");
    }
  };
  /* v4.05 · a failure of the REQUEST (slow, busy, cut, looping), not of the key, the quota or the file: there is another way to get this piece */
  const rescuable = (e) => !!e && e.name !== "AbortError" && !(signal && signal.aborted) && !e.quotaExhausted && !e.fatal && !looksLikeFormatError(e) && !looksLikeFileError(e) && !["auth", "bad-request"].includes(classifyError(e));
  /* only a request that was too slow or cut on the way is worth asking AGAIN (a busy model was already handed to others) */
  const slow = (e) => rescuable(e) && !!(e.timeout || e.interrupted);
  /* the second hearing is a whole transcript of the same sound: when the first one fails, it IS the piece */
  const fromSecond = async (twin, tag, e) => {
    const h = twin && await twin.done;
    const text = h ? cleanTranscript(h.text) : "";
    if (!hasSpeech(text) || text.split(/\s+/).length < ENGLISH.minWords) return "";
    stats.used.add(h.model); en.done++;
    d.log("audio-rescue", { tag, by: "second-hearing", model: h.model, after: redact((e && (e.detail || e.message)) || "", [apiKey, ...keys0()]).slice(0, 80) });
    return text;
  };
  const keys0 = () => { try { return d.keys ? d.keys() : keysOf("gemini"); } catch (e) { return []; } };
  const call = async (parts, patient = false) => {
    aborted();
    prog.transcribing(0, expectedChars);
    return runGuarded({ patient, parts, secs: realSecs || secs, sig: signal, onChars: (n) => prog.transcribing(n, expectedChars) });
  };

  /* v4.04 · the second hearing of one piece STARTS WITH the first one (it needs nothing from it), so it adds waiting only when it is the slower of the two,
     and never more than ENGLISH.graceMs.  It can only improve: no room, a refusal or too slow keeps the first transcript, and is counted. */
  const en = { done: 0, missed: 0, changed: 0, added: 0, rejected: 0 };
  const startSecond = ({ blob, mime, secs: pieceSecs, sig, tag = "" }) => {
    if (enMode === "off") return null;
    const ctrl = linkedController(sig);
    const run = async () => {
      if (!blob || blob.size > ENGLISH.maxBytes) { d.log("audio-english", { tag, skipped: "too-big" }); return null; }
      const lists = d.lists(apiKey), all = [...new Set([...(lists.fast || []), ...(lists.pro || [])])];
      const lites = d.liteModels || liteAudioModels(all);
      let models = [...new Set([...(enMode === "flash" ? gerModels(apiKey, all) : []), ...lites])];
      const keys = [...new Set([apiKey, ...(() => { try { return d.keys ? d.keys() : keysOf("gemini"); } catch (e) { return []; } })()])].filter(Boolean);
      const audio = { inlineData: { mimeType: mime, data: await readB64(blob) } };
      for (let attemptNo = 0; attemptNo < 3 && models.length; attemptNo++) {
        const options = models.flatMap((model) => keys.map((key) => ({ key, model, tokens: d.sched.estimate(model, pieceSecs, ENGLISH_SYSTEM.length), clamp: true })));
        const ticket = await d.sched.acquire(options, { signal: ctrl.signal, maxWaitMs: d.maxWaitMs === undefined ? SCHED.maxWaitMs : d.maxWaitMs });
        if (!ticket) break;
        try { noteSend(ticket.key, ticket.model); } catch (e) { /* books only */ }
        try {
          const r = await (d.english || hearEnglish)({ apiKey: ticket.key, model: ticket.model, audio, terms, signal: ctrl.signal });
          ticket.ok({ promptTokens: r.usage && r.usage.promptTokenCount, secs: pieceSecs });
          return { text: r.text, model: ticket.model };
        } catch (e) {
          ticket.fail();
          if (ctrl.signal.aborted || (e && e.name === "AbortError")) throw e;
          const kind = d.sched.trip(ticket.key, ticket.model, e);
          d.log("audio-english", { tag, model: ticket.model, failed: kind, detail: redact((e && e.message) || e, [apiKey, ...keys]).slice(0, 100) });
          models = models.filter((m) => m !== ticket.model);
        }
      }
      return null;
    };
    const t0 = Date.now();
    const done = run().then((r) => { d.log("audio-english-time", { tag, ms: Date.now() - t0, model: r ? r.model : null }); return r; }).catch((e) => { d.log("audio-english", { tag, failed: (e && e.name) || "error" }); return null; });   // never an unhandled rejection
    return { done, cancel: () => ctrl.abort() };
  };
  /* the first transcript is ready → wait (a little) for the second, and take its English */
  const withEnglish = async (second, text, { sig, tag = "" } = {}) => {
    const keep = { text, edits: [] };
    if (!second) return keep;
    if (!text || text.split(/\s+/).length < ENGLISH.minWords) { second.cancel(); return keep; }
    let timer;
    const heard2 = await Promise.race([second.done, new Promise((resolve) => { timer = setTimeout(() => resolve("late"), d.graceMs === undefined ? ENGLISH.graceMs : d.graceMs); })]);
    clearTimeout(timer);
    if (sig && sig.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" });
    if (heard2 === "late" || !heard2) {
      if (heard2 === "late") { second.cancel(); d.log("audio-english", { tag, skipped: "too-slow" }); }
      en.missed++;
      return keep;
    }
    const r = mergeEnglish(text, cleanTranscript(heard2.text), { terms });
    const added = r.edits.filter((x) => x.why === "english-added").length;
    en.done++; en.added += added; en.changed += r.edits.length - added; en.rejected += Object.values(r.rejected).reduce((a, b) => a + b, 0);
    d.log("audio-english", { tag, model: heard2.model, changed: r.edits.length - added, added, rejected: r.rejected });
    return { text: r.text, edits: r.edits };
  };

  const attempt = async (blob, mime, via) => {
    let parts = await partsFor(blob, mime);
    let raw, twin = null;
    const first = () => { const p = call(parts); if (!twin) twin = startSecond({ blob, mime, secs: realSecs || secs, sig: signal }); return p; };
    try {
    try { raw = await first(); }
    catch (e) {
      if (e && e.name === "AbortError") throw e;
      if (uploaded && looksLikeFileError(e)) {      // Google cannot use the link (another key, expired): once more, inline when it fits, otherwise a fresh upload
        try { d.forget(`audio:${fp}:${blob.size}`); } catch (e2) { /* ignore */ }
        parts = blob.size <= INLINE_MAX ? [{ inlineData: { mimeType: mime, data: await readB64(blob) } }, { text: AUDIO_USER }] : await partsFor(blob, mime, { fresh: true });
        raw = await call(parts);
      } else throw e;
    }
    } catch (e) {
      if (!rescuable(e)) { if (twin) twin.cancel(); throw e; }
      const other = await fromSecond(twin, "", e);
      if (other) return { raw: other, via };
      if (!slow(e)) throw e;
      d.log("audio-rescue", { by: "retry" });
      raw = await call(parts, true);
    }
    const heardText = cleanTranscript(raw);
    const second = await withEnglish(twin, hasSpeech(heardText) ? heardText : "", { sig: signal });
    return { raw, via, ...(second.edits.length ? { fixed: second.text, fixes: second.edits } : {}) };
  };

  /* v3.87 · a recording longer than 12 min arrives from packAudio already cut (inside pauses, or with a 2 s overlap): the pieces are sent INLINE, 3–4 at a time, and glued in time order.
     One AbortController for all of them (the student's cancel, or one piece failing for good, stops the rest); the fingerprint cache keeps the finished text under the ORIGINAL file's key. */
  const attemptChunks = async (chunks) => {
    const ctrl = linkedController(signal), n = chunks.length, fracs = new Array(n).fill(0);
    const bump = (i, f) => { fracs[i] = Math.max(fracs[i], Math.min(1, f)); prog.chunks(fracs, stats.retries); };
    d.log("audio-chunks", { n, overlapped: chunks.filter((c) => c.overlapBefore > 0).length, parallel: Math.min(n, CHUNK.parallelMax, Math.max(6, parallelFor(n, keyCount()))), bytes: chunks.map((c) => c.blob.size) });
    prog.chunks(fracs, stats.retries);
    const partsOf = async (blob) => {
      if (blob.size <= CHUNK.inlineMaxBytes) return [{ inlineData: { mimeType: "audio/ogg", data: await readB64(blob) } }, { text: AUDIO_USER }];
      /* the Files API is only the fallback for a piece too big for a request body */
      if (!d.uploads) throw new Error("مقدرتش أرفع جزء من الملف الصوتي (كبير على الإرسال). جرّب ملف أصغر.");
      const f = await d.upload({ apiKey, mimeType: "audio/ogg", blob, name: (file.name || "audio").slice(0, 90), signal: ctrl.signal, onProgress: () => {}, onProcessing: () => {}, activeWaitMs: 90000 });
      if (!f || !f.fileUri) throw new Error("مقدرتش أرفع جزء من الملف الصوتي. جرّب تاني.");
      return [{ fileData: { mimeType: f.mimeType || "audio/ogg", fileUri: f.fileUri } }, { text: AUDIO_USER }];
    };
    /* v3.90 · the English terms heard in the pieces that are already DONE are handed to the pieces that start later (and to a re-write): the spelling stays one spelling */
    const glossary = createGlossary();
    const saved = { ...(await d.parts.get(fp)) }, heardSoFar = new Array(n), missed = [];
    const idOf = (c, i) => `${i}:${c.from.toFixed(1)}:${c.to.toFixed(1)}`;
    let writing = Promise.resolve();
    const piece = async (c, i, patient = false) => {
      const was = saved[idOf(c, i)];
      if (was && typeof was.text === "string") {
        heardSoFar[i] = was.text; fracs[i] = 1; prog.chunks(fracs, stats.retries);
        const second = was.fixed !== undefined ? { text: was.fixed, edits: was.fixes || [] } : await withEnglish(startSecond({ blob: c.blob, mime: "audio/ogg", secs: Math.max(1, c.to - c.from), sig: ctrl.signal, tag: `chunk ${i + 1}/${n}` }), was.text, { sig: ctrl.signal, tag: `chunk ${i + 1}/${n}` });
        return { text: was.text, fixed: second.text, fixes: second.edits, model: was.model || "" };
      }
      const csecs = Math.max(1, c.to - c.from), expected = Math.round(csecs * 14);
      const t0 = Date.now(), r0 = stats.retries, meta = {};
      const parts = await partsOf(c.blob), note = glossaryNote(glossary.top(40)), tail = i > 0 && heardSoFar[i - 1] ? lastWords(heardSoFar[i - 1]) : "";
      if (note) parts.push({ text: note });
      if (tail) parts.push({ text: contextNote(tail) });
      const firstHearing = runGuarded({ patient, parts, secs: csecs, sig: ctrl.signal, tag: `chunk ${i + 1}/${n}`, meta, onChars: (len) => bump(i, Math.min(0.97, len / expected)) });
      const twin = startSecond({ blob: c.blob, mime: "audio/ogg", secs: csecs, sig: ctrl.signal, tag: `chunk ${i + 1}/${n}` });
      let raw;
      try { raw = await firstHearing; }
      catch (e) {
        if (!rescuable(e)) { if (twin) twin.cancel(); throw e; }
        const other = await fromSecond(twin, `chunk ${i + 1}/${n}`, e);
        if (!other) throw e;
        fracs[i] = 1; prog.chunks(fracs, stats.retries);
        heardSoFar[i] = dropEcho(tail, other);
        return { text: heardSoFar[i], fixed: heardSoFar[i], fixes: [], model: "" };
      }
      fracs[i] = 1; prog.chunks(fracs, stats.retries);
      const t = cleanTranscript(raw), text = hasSpeech(t) ? dropEcho(tail, t) : "";
      heardSoFar[i] = text;
      if (!meta.incomplete && text) { saved[idOf(c, i)] = { text, model: meta.model || "" }; writing = writing.then(() => d.parts.set(fp, { ...saved })); await writing; }
      const dn = latinDensity(text);
      d.log("audio-chunk-time", { piece: i + 1, of: n, audioSecs: Math.round(csecs), ms: Date.now() - t0, model: meta.model || "?", attempts: meta.attempts || 0, retriesSoFar: stats.retries - r0, latinDensity: Math.round(dn.density * 100) / 100, glossary: !!note });
      const missedBefore = en.missed;
      const second = await withEnglish(twin, text, { sig: ctrl.signal, tag: `chunk ${i + 1}/${n}` });
      if (enMode !== "off" && !meta.incomplete && text && en.missed === missedBefore) { saved[idOf(c, i)] = { text, model: meta.model || "", fixed: second.text, fixes: second.edits }; writing = writing.then(() => d.parts.set(fp, { ...saved })); await writing; }
      return { text, fixed: second.text, fixes: second.edits, model: meta.model || "" };
    };
    /* several in flight: the scheduler keeps the per-minute allowances, so the pool only bounds memory and connections.  An empty allowance does not abort the pieces already running */
    const width = Math.min(n, CHUNK.parallelMax, Math.max(6, parallelFor(n, keyCount())));
    const failed = [];
    const done = await mapPool(chunks, width, async (c, i) => {
      try { const r = await piece(c, i); glossary.add(r.fixed === undefined ? r.text : r.fixed); return r; }
      catch (e) {
        if (slow(e) && !ctrl.signal.aborted) { failed.push({ i, e }); return { text: "" }; }       // v4.05: one slow piece never stops the others
        if (!(e && e.quotaExhausted)) throw e;
        missed.push(e); return { text: "" };
      }
    }, ctrl, { staggerMs: d.staggerMs === undefined ? 300 : d.staggerMs });
    /* … and is asked again, alone and with more patience, once the others are in.  Still nothing → the lecture is delivered with that stretch MARKED, never silently */
    const lost = [];
    for (const f of failed.sort((a, b) => a.i - b.i)) {
      aborted();
      d.log("audio-rescue", { tag: `chunk ${f.i + 1}/${n}`, by: "retry" });
      try { done[f.i] = await piece(chunks[f.i], f.i, true); }
      catch (e) {
        if (e && e.quotaExhausted) { missed.push(e); continue; }
        if (!rescuable(e)) throw e;
        lost.push({ i: f.i, e });
      }
    }
    if (lost.length && !missed.length && done.every((r) => !r.text)) throw lost[0].e;
    for (const { i } of lost) {
      const from = Math.floor(chunks[i].from / 60), to = Math.ceil(chunks[i].to / 60);
      done[i] = { text: `[⚠ الجزء من الدقيقة ${from} لـ ${to} ما اتفرّغش]` };
      stats.failedParts.push({ from: chunks[i].from, to: chunks[i].to });
    }
    if (missed.length) {
      const have = n - missed.length;
      throw Object.assign(new Error(`${missed[0].message}${have ? ` اتفرّغ ${have} من ${n} أجزاء ومحفوظين: ارفع نفس الملف تاني بعدها يكمّل الباقي بس.` : ""}`), { status: 429, quotaExhausted: true });
    }
    /* v3.91 · no second audio pass here any more: an Arabized English term is restored afterwards, in TEXT, by ONE Flash request for the whole lecture (audioger.js) */
    const texts = done.map((r) => r.text), overlaps = chunks.slice(1).map((c) => c.overlapBefore || 0), fixes = done.flatMap((r) => r.fixes || []);
    return { raw: stitchChunks(texts, overlaps), ...(fixes.length ? { fixed: stitchChunks(done.map((r) => (r.fixed === undefined ? r.text : r.fixed)), overlaps), fixes } : {}), via: "packed-chunks", pieces: chunks.map((c, i) => ({ from: c.from, to: c.to, blob: c.blob, text: texts[i] || "" })) };
  };

  /* v3.42 · the upload is the slow part: shrink to 16 kHz mono Opus first (null = send the original as before). v3.84.8: the outcome (sizes or the reason for the fallback) goes to the debug log */
  let res, packed = null;
  const onReport = (r) => d.log("audio-pack", r.ok
    ? { before: r.before, after: r.after, ratio: Math.round((r.after / r.before) * 100) / 100, secs: r.secs, kbps: Math.round((r.bitrate || 0) / 1000), ms: r.ms, ...(r.dsp ? { dsp: r.dsp } : {}) }
    : { fallback: r.reason, before: r.before, ...(r.error ? { error: r.error } : {}), ...(r.piece !== undefined ? { piece: r.piece, of: r.of } : {}) });
  const tPack0 = Date.now();
  try { packed = await d.pack(file, { signal, onReport, onStatus: () => {}, onProgress: (p) => prog.packing(p.frac) }); } catch (e) { if (e && e.name === "AbortError") throw e; packed = null; d.log("audio-pack", { fallback: "pack-threw", error: String((e && e.message) || e).slice(0, 120) }); }
  const packMs = Date.now() - tPack0, tText0 = Date.now();
  aborted();
  if (packed && packed.secs > 0) realSecs = packed.secs;
  if (packed && packed.blob) {
    try { prog.packed(packed.before, packed.after); res = packed.chunks && packed.chunks.length > 1 ? await attemptChunks(packed.chunks) : await attempt(packed.blob, "audio/ogg", "packed"); }
    catch (e) { if (!(e && e.name !== "AbortError" && looksLikeFormatError(e))) throw e; res = null; d.log("audio-pack", { fallback: "google-refused-packed-format" }); }    // Google refused the packed file's format → the original goes as before
  } else prog.skipPacking();

  const native = mimeFor(file);
  if (res) { /* done */ }
  else if (native) {
    try { res = await attempt(file, native, "native"); }
    catch (e) {
      if (!(e && e.name !== "AbortError" && looksLikeFormatError(e))) throw e;
      onStatus("بيجهّز الصوت بصيغة تانية…");
      res = await attempt(await d.toWav(file), "audio/wav", "wav");
    }
  } else {
    onStatus("بيجهّز الصوت…");
    res = await attempt(await d.toWav(file), "audio/wav", "wav");
  }

  const transcribeMs = Date.now() - tText0;                                         // the hearing alone (upload · Google · Lite): the correction below is timed apart
  const heard = cleanTranscript(res.raw);
  if (!hasSpeech(heard)) throw new Error("مفيش كلام مسموع في الملف الصوتي ده (أو الصوت مش واضح). التطبيق بيفرّغ الكلام بس، مش الأصوات زي نبض القلب أو الموسيقى.");

  /* v3.91 · GER: ONE text request on Flash restores the English medical terms the Lite model wrote in Arabic letters. Any problem (quota, error, refusal, timeout) → the Lite text goes on, silently. */
  /* v3.96 · `heard` stays as the model wrote it; `text` gets the spelling pass (and then GER) with every change listed */
  const base = res.fixed ? cleanTranscript(res.fixed) : heard;                // v4.02: with the English of the second hearing
  let text = base, ger = null, edits = [...(res.fixes || [])];
  try { const s = normalizeSpelling(base, { terms }); if (hasSpeech(s.text)) { text = s.text; edits = edits.concat(s.edits); } } catch (e) { d.log("audio-norm", { failed: String((e && e.message) || e).slice(0, 100) }); }
  aborted();
  if (typeof d.ger === "function") {
    prog.stage("transcribing", 0.99, "جاري التصحيح الطبي للمصطلحات…", "");
    try {
      const lists = d.lists(apiKey);
      ger = await d.ger(text, { apiKey, models: [...new Set([...(lists.fast || []), ...(lists.pro || [])])], terms, signal, log: d.log });
    } catch (e) { if (e && e.name === "AbortError") throw e; ger = null; d.log("audio-ger", { failed: String((e && e.message) || e).slice(0, 100) }); }
    if (ger && !ger.skipped && typeof ger.text === "string" && hasSpeech(ger.text)) { text = ger.text; edits = edits.concat(ger.edits || []); } else if (ger && !ger.skipped) ger = { ...ger, skipped: "empty-result" };
  }
  const gerRan = !!(ger && !ger.skipped);

  text = text.replace(/\b([A-Za-z][A-Za-z0-9' -]{1,60}?) \(\1\)/gi, "$1");        // v4.02: «Calcitonin (Calcitonin)» (a gloss whose Arabic half was replaced) is one word
  /* v3.96 · what text alone can tell: places to check by ear, and signs that something is missing */
  let review = [], checks = { endCut: "", thin: [], noFinish: stats.noFinish };
  try {
    review = reviewSpans(text);
    checks = { endCut: endLooksCut(text), thin: res.pieces ? thinPieces(res.pieces) : [], noFinish: stats.noFinish };
  } catch (e) { d.log("audio-review", { failed: String((e && e.message) || e).slice(0, 100) }); }
  const pieces = res.pieces || (packed && packed.blob && res.via === "packed" ? [{ from: 0, to: packed.secs, blob: packed.blob, text: heard }] : null);
  if (d.verify && pieces && (review.length || checks.endCut)) {
    prog.stage("transcribing", 0.99, "بنسمع المواضع المشكوك فيها تاني…", "");
    try {
      const v = await verifyByEar({ pieces, review, textLength: text.length, endCut: !!checks.endCut, signal, readB64, hear: (a) => {
        const t = sched.tryReserve(apiKey, TRANSCRIBE_MODEL, sched.estimate(TRANSCRIBE_MODEL, VERIFY.maxWindowSecs));
        if (!t) throw new Error("no room for a second hearing");
        return d.viaModel({ apiKey, model: TRANSCRIBE_MODEL, languageCodes: AUDIO_LANGS, ...a });
      } });
      review = v.review; checks = { ...checks, tail: v.tail };
      d.log("audio-verify", { requests: v.requests, failed: v.failed });
    } catch (e) { if (e && e.name === "AbortError") throw e; d.log("audio-verify", { failed: String((e && e.message) || e).slice(0, 100) }); }
  }

  if (enMode !== "off") {
    const addedWords = (res.fixes || []).filter((x) => x.why === "english-added").map((x) => x.to);
    checks = { ...checks, ...(en.missed ? { englishMissed: en.missed } : {}), ...(addedWords.length ? { englishAdded: addedWords.slice(0, 40) } : {}) };
  }
  if (stats.failedParts.length) checks = { ...checks, failedParts: stats.failedParts };
  const lone = loneArticles(text);
  if (lone) checks = { ...checks, loneArticles: lone };
  const extra = { ...(text !== heard ? { heard } : {}), edits, review, checks };
  const rec = { text, ...extra, via: res.via, at: Date.now() };
  const incomplete = stats.incomplete > 0 || stats.failedParts.length > 0;
  if (!incomplete) { if (reuse && !en.missed) await d.cache.set(cacheKey, rec); await d.parts.del(fp); }                                      // the corrected text is what is remembered; a cut-off one is not, so adding the file again hears it again
  const usedModels = [...stats.used], lite = usedModels.length > 0 && usedModels.every((m) => tierOf(m) === "weak");
  const times = { pack: packed ? packMs : 0, transcribe: transcribeMs, retries: stats.retries, lite, ...(gerRan ? { ger: ger.ms, gerN: ger.n } : {}) };
  d.log("audio-timing", { route: stats.route, ...times, via: res.via, packMs: times.pack, transcribeMs, models: usedModels, terms: terms.length, ...(ger ? { gerMs: ger.ms, gerTerms: ger.n, gerReplaced: ger.replaced || 0, gerModel: ger.model || null, ...(ger.skipped ? { gerSkipped: ger.skipped } : {}) } : {}) });
  prog.ready(incomplete ? `التفريغ ناقص: ${stats.incomplete + stats.failedParts.length} جزء ما كملش` : `الصوت جاهز ✓ · ${timingLine({ ...times, neutral: true })}`);
  return { text, ...extra, report: trail.join("\n"), ...(enMode !== "off" ? { english: { ...en } } : {}), route: stats.route, ...(incomplete ? { incomplete: true } : {}), cached: false, via: res.via, timing: times, ger: ger ? { ran: gerRan, n: ger.n || 0, ms: ger.ms || 0, skipped: ger.skipped || null } : null };
}
