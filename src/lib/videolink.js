/* ───────────── A YouTube link as study material (v3.85) ─────────────
   The student pastes a link; the video is turned into TEXT once (what is said + what the slides / diagrams show), and from then on it is an ordinary text item:
   the lesson (explained from zero, split into topics, must-memorize, traps), the chat and the exam builder all work on it exactly as on a recording or a PDF.

   How: Gemini reads a PUBLIC YouTube video straight from its URL (`fileData.fileUri`), so nothing is downloaded or uploaded by the phone. Limits are Google's:
   a public (or unlisted-by-link) video only; the free tier accepts at most 8 hours of YouTube video per day, the paid tier has no length limit.
   A private, age-restricted or deleted video is refused by Google (400 / 403 / 404): the student gets one clear Arabic line.
   The pure parts (link parsing, cleaning) are exported and tested; everything that touches the network is injectable (`deps`). */
import { runTask, getModelLists } from "./gemini.js";
import { orderForTask } from "./quota.js";
import { audioCache, cleanTranscript, hasSpeech } from "./audio.js";
import { createAudioProgress } from "./audio-progress.js";
import { debugLog } from "./debuglog.js";

const HOST = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/i;
const ID = /^[\w-]{11}$/;
/* a pasted text that is exactly ONE YouTube link (watch · youtu.be · shorts · live · embed) → { id, url } (the canonical URL: no playlist, no time offset, no tracking), else null */
export function parseYouTube(input) {
  const t = String(input == null ? "" : input).trim();
  if (!t || t.length > 300 || /\s/.test(t)) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`); } catch (e) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  let id = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1];
  else if (HOST.test(host)) {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else { const m = /^\/(?:shorts|live|embed|v)\/([^/?#]+)/.exec(u.pathname); id = m && m[1]; }
  }
  return id && ID.test(id) ? { id, url: `https://www.youtube.com/watch?v=${id}` } : null;
}
export const isYouTubeLink = (s) => !!parseYouTube(s);

/* ── the one instruction ── */
export const VIDEO_SYSTEM = `You are the video-to-text engine of a health-professions student's study app.
Output ONLY what the video contains, in the language(s) actually used: the spoken words as a faithful transcript, and, where the screen adds content the speech does not carry (slides, diagrams, tables, lab values, drug names), that content as its own line starting with «[على الشاشة] ».
Never summarize, explain, translate, judge or add anything that is not in the video. Keep every drug name, dose, unit, number and medical term exactly as shown or said. Arabic stays Arabic; English terms inside Arabic stay in English letters.
Plain paragraphs, a blank line when the topic changes. No timestamps, no speaker labels, no markdown headings. Skip intros, ads, sponsor reads and «like and subscribe» requests.
If there is neither intelligible speech nor readable on-screen content, output exactly: [NO_SPEECH]`;
export const VIDEO_USER = "Transcribe the video.";

/* Google's refusal of the video itself → one line for the student (a busy / quota error keeps the engine's own message) */
export function videoErrorMessage(e) {
  const st = e && e.status, m = String((e && e.message) || "");
  if (st === 400 || st === 403 || st === 404 || /private|unavailable|not (?:found|accessible)|permission|age.?restrict|copyright/i.test(m) && !/quota|rate|busy|overload/i.test(m))
    return "Gemini مش قادر يفتح الفيديو ده. لازم يكون عام (مش خاص، ومش مقيّد بالعمر، ومش محذوف). جرّب فيديو تاني أو انسخ الرابط من المتصفح تاني.";
  return null;
}

export async function transcribeVideoLink(link, { apiKey, signal, onStatus = () => {}, onProgress = () => {}, deps = {} } = {}) {
  const d = { run: runTask, cache: audioCache, lists: getModelLists, log: debugLog, ...deps };
  const aborted = () => { if (signal && signal.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" }); };
  const yt = parseYouTube(link);
  if (!yt) throw new Error("الرابط ده مش رابط فيديو يوتيوب مفهوم. الصق رابط واحد بس (youtube.com/watch أو youtu.be).");
  if (!apiKey) throw new Error("الفيديو بيتحوّل لنص بـ Google Gemini، ومحتاج مفتاح. أضف مفتاح من أيقونة 🔑.");
  aborted();
  const prog = createAudioProgress({ packing: false, emit: (p) => { onStatus(p.label); onProgress(p); } });
  const key = `yt-${yt.id}`;
  const hit = await d.cache.get(key);
  if (hit) { prog.ready("الفيديو ده اتفرّغ قبل كده، بنجيبه من الذاكرة (من غير توكنز) ✓"); return { text: hit.text, cached: true, id: yt.id, url: yt.url }; }

  prog.stage("processing", 0, "جاري فتح الفيديو من يوتيوب…");
  const lists = d.lists(apiKey);
  const models = orderForTask(apiKey, "audio", [...new Set([...(lists.fast || []), ...(lists.pro || [])])]);
  let raw;
  try {
    const r = await d.run({
      apiKey, task: "audio", models, system: VIDEO_SYSTEM, parts: [{ fileData: { fileUri: yt.url } }, { text: VIDEO_USER }],
      spec: { levels: ["medium"], budget: 1024 }, maxOut: 60000, firstMs: 150000, idleMs: 90000, noHedge: true, signal,
      onText: (full) => prog.transcribing(String(full || "").length, 0),
    });
    raw = r && typeof r === "object" ? r.text : r;
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    const own = videoErrorMessage(e);
    d.log("video-link", { id: yt.id, failed: String((e && e.message) || e).slice(0, 140), status: e && e.status });
    if (own) throw new Error(own);
    throw e;
  }
  aborted();
  const text = cleanTranscript(raw);
  if (!hasSpeech(text)) throw new Error("مفيش كلام مسموع ولا نص مقروء على الشاشة في الفيديو ده. التطبيق بيفرّغ الكلام والشرائح بس.");
  await d.cache.set(key, { text, via: "youtube", at: Date.now() });
  prog.ready("الفيديو جاهز ✓");
  return { text, cached: false, id: yt.id, url: yt.url };
}
