/* ───────────── Static config ───────────── */

/* ── Which Gemini model the app uses ──
   Change it WITHOUT touching the code: put VITE_GEMINI_MODEL=gemini-3.5-flash-lite (or any other Flash model id) in `.env`
   (or in the GitHub workflow env next to VITE_GEMINI_API_KEY) and rebuild. Same for the strong "deep" model: VITE_GEMINI_MODEL_PRO.
   If Google says a model is retired / unavailable for your key, the app drops it and moves to the "-latest" aliases by itself. */
import { MODELS, isBannedModel, lessonFirstByteMs } from "./models.js";

const ENV = (typeof import.meta !== "undefined" && import.meta.env) || (typeof globalThis !== "undefined" && globalThis.__CLINIX_ENV__) || {};   // __CLINIX_ENV__: lets the Node tests choose a profile (Vite replaces import.meta.env at build time)
/* v3.84: fixed official names only (models.js). An env value that names a "-latest" alias or a retired model is ignored. */
const fixedModel = (v, d) => { const s = String(v || "").trim(); return s && !isBannedModel(s) ? s : d; };
export const MODEL_FAST = fixedModel(ENV.VITE_GEMINI_MODEL, MODELS.primary);
/* How the lesson (explanation + traps) is produced — VITE_LESSON_MODE in .env:
   "fast"   (default) silent solve → part A ∥ part B-main ∥ part B-traps: three SHORT streams at the same time. Fastest. 6 requests per analysis.
   "split"  part A ∥ part B (B solves by itself, which makes it the slow one). 4 requests per analysis.
   "single" ONE long request. 3 requests per analysis but 2+ minutes of waiting. */
export const LESSON_MODE = ["fast", "split", "single"].includes(String(ENV.VITE_LESSON_MODE)) ? String(ENV.VITE_LESSON_MODE) : "fast";
/* "Explained from zero" for LONG study material is written in parallel slices (lib/lessonflow.js): a short plan splits the material into topics, then up to
   VITE_LESSON_SLICES tutors write their topics at the same moment (same prompts, same depth). 0 = off (the old three-part flow). Default 3.
   More slices = faster on very long material, but one more request per slice (the free daily quota is counted per request). */
export const LESSON_SLICES = (() => { const n = parseInt(String(ENV.VITE_LESSON_SLICES ?? "3"), 10); return Number.isFinite(n) ? Math.min(5, Math.max(0, n)) : 3; })();
/* material smaller than this (about N pages) keeps the old flow: it is already quick, and fewer requests are kept for the quota */
export const SLICE_MIN_PAGES = (() => { const n = parseFloat(String(ENV.VITE_SLICE_MIN_PAGES ?? "5")); return Number.isFinite(n) ? Math.max(1, n) : 5; })();
export const MODEL_PRO = fixedModel(ENV.VITE_GEMINI_MODEL_PRO, MODELS.escalation);
/* v3.84 · the quota-first question path: ONE streaming request per question (lib/one-call.js). Default ON; VITE_ONE_CALL=0 is the emergency switch back to the old pipeline.
   ANSWER_FIRST shows the answer letter + its one-line reason, labelled "preliminary", as soon as they stream in, before the final checks end (VITE_ANSWER_FIRST=0 hides it). */
const on = (v, d) => (v === undefined || v === null || v === "" ? d : !["0", "false", "off", "no"].includes(String(v).toLowerCase()));
export const ONE_CALL = on(ENV.VITE_ONE_CALL, true);
export const ANSWER_FIRST = on(ENV.VITE_ANSWER_FIRST, true);
/* mutable on purpose: the tests flip them (the legacy pipeline stays reachable through the emergency switch) */
export const FLAGS = { oneCall: ONE_CALL, answerFirst: ANSWER_FIRST };

/* ── v3.32 · where the AI traffic goes, and how patient the app is ──
   FREE profile (default): the Google free tier is slow and uneven on purpose (low priority, tiny per-model quotas, requests that sit in a queue for a
   minute or more), so the app waits patiently: long first-byte timeouts, slow hedging.
   PAID profile: the traffic goes through YOUR gateway (gateway/worker.js, which holds a paid Google key) or you simply set VITE_PAID=1 for a paid key
   of your own. A healthy paid backend answers in seconds, so a request that has been silent for a short while is stuck, not slow: the app gives up
   on it early and the next lane (another model) takes over, instead of making the student stare at a spinner for minutes.
   VITE_GATEWAY_URL   = https://your-gateway.workers.dev   (no trailing slash)      VITE_GATEWAY_TOKEN = the access code you gave the app
   VITE_PAID=1        = paid Google key used directly (no gateway) → only the PAID timings below
   VITE_SERVICE_TIER  = priority   (optional, Google "Priority inference": needs Tier 2+; any refusal switches it off by itself) */
export const GATEWAY_URL = String(ENV.VITE_GATEWAY_URL || "").trim().replace(/\/+$/, "");
export const GATEWAY_TOKEN = String(ENV.VITE_GATEWAY_TOKEN || "").trim();
export const PAID = !!GATEWAY_URL || ["1", "true", "on", "yes"].includes(String(ENV.VITE_PAID || "").toLowerCase());
export const SERVICE_TIER = String(ENV.VITE_SERVICE_TIER || "").toLowerCase() === "priority" ? "priority" : "";   // never "flex": its target latency is MINUTES, wrong for a student waiting on screen
/* the one place that knows the address of the Gemini API (gemini.js, speech.js and the Files API in gfiles.js all use it) */
export const API_BASE_URL = String(ENV.VITE_API_BASE || (GATEWAY_URL ? `${GATEWAY_URL}/v1beta/models` : "https://generativelanguage.googleapis.com/v1beta/models"));
export const API_ORIGIN = API_BASE_URL.replace(/\/v1beta\/models\/?$/, "");

/* every waiting time of the engine in one table. `cap(ms, kind)` shortens a timeout in the PAID profile and leaves it alone in the FREE one */
/* v3.84 · Zero-Sleep: when every lane is asleep the engine says "busy" after at most 4 s of waiting (it used to wait up to 40 s on a free key) and a second lane is never
   raced against a silent one (HEDGING = false: a hedge is a duplicate request, and a free key pays for every request). A failed lane hands over to the next at once. */
export const HEDGING = false;
export const NET = PAID
  ? { firstCap: 60000, idleCap: 60000, hedge: 0.5, maxWait: 4000, maxHint: 4000, imageMs: 80000, imageTimeouts: 2 }
  : { firstCap: Infinity, idleCap: Infinity, hedge: 1, maxWait: 4000, maxHint: 4000, imageMs: 170000, imageTimeouts: 3 };     // free: patient everywhere, but three silent image models in a row is where the waiting stops (it used to be: ALL of them, 170 s each)
export const cap = (ms, kind) => (Number.isFinite(ms) ? Math.min(ms, kind === "idle" ? NET.idleCap : NET.firstCap) : ms);

export const CHIPS = [
  { id: "egy", label: "شرح بالبلدي 🇪🇬", icon: "chat", excludes: "en",
    rule: "Write the teaching text in casual Egyptian Arabic (عامية مصرية), like a friendly senior nurse coaching a junior. Keep every medical term and every English exam phrase in English." },
  { id: "en", label: "إنجليزي بحت 🇬🇧", icon: "languages", excludes: "egy",
    rule: "Write EVERYTHING in clear, simple English (A2–B1 words, short sentences). Do not use any Arabic at all, not even in the headings or the new-words meanings." },
  { id: "emoji", label: "إضافة إيموجي ✨", icon: "sparkles",
    rule: "Use relevant emojis generously (✅ for correct, ❌ for wrong, 🚨 for traps, 💡 for tips) to make the text lively and memorable." },
  { id: "simple", label: "شرح مبسط ⚡", icon: "zap",
    rule: "Explain with extra-simple language, very short sentences and everyday analogies, as if to someone who is overwhelmed and has never seen the topic." },
  { id: "sum", label: "لخّص", icon: "list",
    rule: "Be CONCISE: keep only what the student must know, merge related bullets, drop side examples and repetition, and aim for about 45% of the normal length. Never drop a number, a drug name, a trap or the final decision rule." },
  { id: "tr", label: "ترجم كل الإنجليزي", icon: "languages", excludes: "en",
    rule: "TRANSLATE EVERY ENGLISH LINE: whenever you write an English sentence, phrase or term (in ANY section, including the new-words notes and the quotes), put its Arabic meaning right next to it on the same line after \" — \". No English sentence may appear without its Arabic meaning beside it." },
];

/* cls = css class that sets the section accent (--acc / --acc-rgb / --acc-ink) in light + dark.
   wait = what the placeholder says while this section is still being written. */
export const SECTIONS = [
  /* v3.40.10: the "نص السؤال" card was removed. The question is already in the student's attachment, so reading it back (one more request + its output tokens) bought nothing. */
  { key: "new_words", title: "كلمات جديدة", sub: "الكلمات من مستوى B2 فما فوق + المصطلحات الطبية", icon: "library", rows: 8, cls: "sec-violet", step: "words",
    wait: "بنلمّ كل كلمة ممكن تكون غريبة عليك…" },
  { key: "explanation", title: "تفصيص السؤال", sub: "شرح من الصفر + الإنجليزي", icon: "brain", rows: 12, cls: "sec-teal", step: "explain",
    wait: "بيفكّر في السؤال علشان يشرحه من الصفر…" },
  { key: "tricks", title: "التريكات", sub: "الفخ المخفي في السؤال", icon: "lightbulb", rows: 5, cls: "sec-coral", step: "tricks",
    wait: "بيدوّر على الفخاخ اللي ممكن تقع فيها…" },
];

/* the "شرح" side: three cards filled from study material (v3.40: the "ملخص المادة" card was removed; the material is still read in the background for the title, the chat and the library) */
export const LESSON_SECTIONS = [
  { key: "new_words", title: "كلمات جديدة", sub: "أهم المصطلحات والكلمات الصعبة في المادة", icon: "library", rows: 8, cls: "sec-violet", step: "words",
    wait: "بنلمّ المصطلحات الصعبة في المادة…" },
  { key: "explanation", title: "الشرح من الصفر", sub: "كل موضوع من الأساس + الإنجليزي", icon: "brain", rows: 14, cls: "sec-teal", step: "explain",
    wait: "بيذاكر المادة علشان يشرحها لك من الصفر…" },
  { key: "tricks", title: "نقاط الحفظ والفخاخ", sub: "اللي بيجي في الامتحان", icon: "lightbulb", rows: 6, cls: "sec-coral", step: "tricks",
    wait: "بيجهّز لك نقاط الحفظ والفخاخ…" },
];
export const sectionsFor = (kind, withWords = true) => (kind === "lesson" ? LESSON_SECTIONS : SECTIONS).filter((x) => withWords || x.key !== "new_words");

/* the model stages that run for one analysis. A question has NO "ocr" stage any more (v3.40.10); a lesson keeps it (it is the background study summary). */
/* v3.70 · the new-words list is OPTIONAL (a student who does not enable it gets no words card and no word-list request). `withWords` defaults to true only so that
   callers that predate the switch behave as before; the app passes the student's setting (default OFF, wordsPref in lib/prefs.js). */
export const tasksFor = (kind, withWords = true) => (kind === "lesson" ? ["ocr", "reason", ...(withWords ? ["words"] : [])] : ["reason", ...(withWords ? ["words"] : [])]);

export const EMPTY_RESULT = { original_question_text: "", new_words: "", explanation: "", tricks: "" };

/* Analysis presets.
   OCR + new-words always use the FAST tier with (almost) no thinking.
   The lesson is built by a PIPELINE, so its wall-clock time is the longest stage, not the sum of everything:

     solve  (strong model, thinks, writes only a tiny verified brief)  ──► lessonB (fast model writes it up)
     lessonA (fast model, needs no answer: decode English + basics)    ──► runs at the same instant as `solve`

   solve : tier = which model family thinks · levels (Gemini 3) / budget (Gemini 2.5) = how hard it thinks
   write : the fast model that writes the lesson · words = length cap per part (parts run in parallel)
   maxOut counts the hidden "thinking" tokens too, so it must stay far above the visible text.
   (v3.23: `hedgeMs` was removed — a slow model is no longer duplicated onto a second one, that doubled the quota use.) */
export const MODES = {
  balanced: {
    id: "balanced", label: "متوازن", sub: "", icon: "scale",
    /* v3.36 · the solve writes a TINY brief: it never needs 120 s of silence. A request stuck in Google's queue for two minutes was the single biggest piece of the
       waiting (every other part of the lesson stood and waited for it). 30 s of silence = give up on that lane and fail over (a healthy request streams a thought
       summary within seconds); `SOLVE_BOX` below is the second safety net. */
    solve: { tier: "fast", levels: ["medium"], budget: 4096, maxOut: 10000, idleMs: 30000, firstMs: lessonFirstByteMs("medium") },
    write: { tier: "fast", levels: ["medium"], budget: 1024, maxOut: 16000, idleMs: 60000, firstMs: lessonFirstByteMs("medium"), words: { a: 680, b: 980 } },
    /* part A needs no answer, so it starts at second 0 and runs while the answer is still being solved → it can afford to THINK */
    writeA: { tier: "fast", levels: ["medium"], budget: 1024, maxOut: 20000, idleMs: 60000, firstMs: lessonFirstByteMs("medium") },
  },
  deep: {
    id: "deep", label: "أقوى تحليل", sub: "توكنز ووقت أكتر", icon: "target",
    solve: { tier: "pro", levels: ["high"], budget: 16384, maxOut: 40000, idleMs: 150000, firstMs: lessonFirstByteMs("high") },
    write: { tier: "fast", levels: ["medium"], budget: 1024, maxOut: 24000, idleMs: 90000, firstMs: lessonFirstByteMs("medium"), words: { a: 850, b: 1300 } },
    writeA: { tier: "fast", levels: ["medium"], budget: 2048, maxOut: 24000, idleMs: 90000, firstMs: lessonFirstByteMs("medium") },
  },
};

/* v3.36 · how long (ms) the writers may wait for the silent solve's verified brief before they start WITHOUT it (the writer then solves by itself, exactly like the
   no-brief path that already existed for a failed solve). The brief is a quality bonus, never a reason for the whole lesson to stand still behind a stuck request.
   Mutable on purpose: the tests shrink it. */
export const SOLVE_BOX = { balanced: 30000, deep: 120000 };

/* v3.69 · TASK-CONTRACT PATH, ONE REQUEST (lib/taskcontract.js). Used automatically when the source prescribes its own numbered tasks.
   Why one request: on a free key the strong models have NO quota and a Flash model has about 20 requests a day and 5 a minute (AI Studio, Oct 2026),
   so a plan of 6 strong requests is not "slower", it is impossible. Every step that is not language reasoning now runs in code for free:
   skeleton, headings, per-item audit, citation audit, reasoning-trap audit, anchors, references, cache. The model is asked ONCE; a second
   request happens only for items the audit proves defective (≤ 1 batched repair), and a re-run of the same case costs zero.
   tier "auto": a big/paid key starts on the strong model, a small/free key on Flash. The lightest lane (Flash-Lite) is last resort and is disclosed. */
export const CONTRACT = {
  enabled: true,
  version: "3.69.0",
  wordsBudget: 3800,        // soft total for the whole answer; split over the items by weight
  once: { tier: "auto", levels: ["medium"], budget: 8192, maxOut: 48000, idleMs: 150000, firstMs: lessonFirstByteMs("medium"), avoidWeak: true },
  onceExpertPaid: { levels: ["high", "medium"], budget: 16384 },   // only when the case scores "expert" AND the key is not small
  repair: { tier: "auto", levels: ["medium"], budget: 2048, maxOut: 24000, idleMs: 120000, firstMs: lessonFirstByteMs("medium"), avoidWeak: true },
  repairOnce: true,
  repairMaxItems: 10,       // more defective items than this = the model is not following the contract: report, do not pay for a second full answer
  cache: true,
};
export const contractEnabled = () => {
  try { if (typeof localStorage !== "undefined" && localStorage.getItem("clinix.contract") === "0") return false; } catch (e) { /* storage may be unavailable */ }
  return CONTRACT.enabled !== false;
};

export const CHEERS = [
  "كل سؤال بتحله بيقرّبك من الـ RN 💙",
  "فهم سؤال واحد صح أحسن من حفظ عشرة 🌟",
  "خطوة صغيرة النهاردة، رخصة بكرة 🩺",
  "أنت أقرب مما تتخيل. كمّل! 🚀",
  "الإنجليزي بيتبني كلمة كلمة، وإنت ماشي صح ✨",
];

export const GOALS = [3, 5, 8, 10, 15, 20];

/* v3.79 · exam items (a question with lettered options) skip live search, the generic healthcare protocol and the generic advisories (see clinical-quality.js).
   Set false to restore the old behaviour for them. */
export const EXAM_LEAN = true;
