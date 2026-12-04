/* ───────────── v3.84 · the ONE place that names the Gemini models ─────────────
   Fixed official names only. No "-latest" alias is ever requested: a moving alias changes behaviour (and quota) under our feet.
   Free keys (BYOK) get their quota per project and per model, so the daily work is done by the Flash-Lite family and the standard
   Flash model is kept for the rare, student-requested «أقوى تحليل» (or one verified escalation). */

export const MODELS = Object.freeze({
  primary: "gemini-3.5-flash-lite",       // every ordinary analysis
  fallback: "gemini-3.1-flash-lite",      // instant fail-over (another model = another quota)
  escalation: "gemini-3.6-flash",         // «أقوى تحليل» + the one escalation after a failed deterministic check
  escalationAlt: "gemini-3.8-flash",      // same role
  audio: "gemini-3.1-flash-lite",         // v3.91 · the speech-to-text job starts here (the Lite model that keeps the English medical terms best); see audioModelOrder
});

/* names that must never be requested: a moving alias, a retired model, a model that is switched off or redirected */
const BANNED = [/latest/i, /^gemini-3\.5-flash$/i, /^gemini-2\.0-flash-lite/i];
export const isBannedModel = (m) => BANNED.some((re) => re.test(String(m || "")));
/* `gemini-3.5-transcribe` is the PRIMARY speech engine (v3.97), reached only through transcribe-model.js.
   v3.89: the audio job no longer forces temperature 0 — Gemini 3 keeps Google's default like every other task. */
/* v3.91 · the order for the speech-to-text job (ONE Lite request per lecture, the medical correction is a separate text step: audioger.js):
     1. MODELS.audio (gemini-3.1-flash-lite) — first, before ANY other Lite model: the newer Lite model loses accuracy on mixed Arabic / medical English audio;
     2. the standard Flash models, then Pro — only the fail-over for a 429 / 503 or a loop the first model could not get out of;
     3. every other Flash-Lite model LAST.
   The order inside a rank is kept. (`lists.fast` holds the Lite models and `lists.pro` the Flash and Pro ones, so the plain concatenation of the two lists is not an order.) */
const isAudioFirst = (m) => m === MODELS.audio || String(m || "").startsWith(MODELS.audio + "-");
const AUDIO_RANK = (m) => (isAudioFirst(m) ? 0 : /lite/.test(m) ? 3 : /pro/.test(m) ? 2 : 1);
export const audioModelOrder = (models) => [...new Set(models || [])].map((m, i) => ({ m, i })).sort((a, b) => AUDIO_RANK(a.m) - AUDIO_RANK(b.m) || a.i - b.i).map((x) => x.m);
export const TRANSCRIBE_MODEL = "gemini-3.5-transcribe";
/* v4.00 · the two Lite engines of a lecture transcription, most accurate first.  3.1 Flash-Lite is asked first when the student's key lists it;
   3.5 Flash-Lite takes over when 3.1 is not listed, retired, or out of quota (and has its own quota, so the Lite capacity adds up).
   The evidence is thin (one published French medical dictation test, not Arabic): measure on a real lecture with `npm run asr:eval -- --engines lite-3.1,lite-3.5`.
   To put 3.5 first again, reverse this list. */
export const LITE_AUDIO_ORDER = Object.freeze([MODELS.audio, MODELS.primary]);
export const liteAudioModels = (listed) => {
  const have = new Set(listed || []), out = LITE_AUDIO_ORDER.filter((m) => m === MODELS.primary || have.has(m));
  return out.length ? out : [MODELS.primary];
};
export const ALLOWED_MODELS = Object.freeze([...new Set([MODELS.primary, MODELS.fallback, MODELS.escalation, MODELS.escalationAlt, MODELS.audio])]);

export function assertModel(m) {
  if (isBannedModel(m)) throw Object.assign(new Error(`model "${m}" is not allowed (no -latest alias, no retired model)`), { fatal: true, banned: true });
  return m;
}

/* thinking levels (Gemini 3+): the only knob. Never a token budget.
   v3.84.2 · HARD RULE: "minimal" and "low" are NEVER sent, in any mode, for any question. A phone test of a double-trap item (methemoglobinemia + G6PD) answered in 0.9 s at "low":
   the model rushed to methylene blue (contraindicated in G6PD deficiency) and then invented a justification. "medium" costs about 3 s and 500–1100 thinking tokens and stops that.
   The floor is enforced in ONE place (clampLevel) that every request path goes through, and again by the request linter and by tests/v384-2-thinking-floor.test.mjs. */
export const MIN_LEVEL = "medium";
export const BANNED_LEVELS = Object.freeze(["minimal", "low"]);
export const LEVELS = Object.freeze(["medium", "high"]);                 // the only levels a request body may carry
export const MIN_BUDGET = 1024;                                           // Gemini 2.x only (a token budget): the "medium" equivalent; never 0 / 128 / 512
export const supportsMinimal = () => false;                              // kept for old imports: "minimal" is not accepted anywhere any more
/* any value → "medium" or "high": minimal / low / unknown / missing are raised to medium */
export const clampLevel = (m, l) => (String(l || "").toLowerCase() === "high" ? "high" : "medium"); // eslint-disable-line no-unused-vars
export const clampBudget = (b) => Math.max(MIN_BUDGET, Number.isFinite(Number(b)) ? Number(b) : 0);

/* how long a request may stay silent before it is given up and the fallback model is asked INSTEAD (no sleep, no waiting).
   Measured on a real free key: the slowest first byte was 11.9 s (medium) · 15.7 s (high);
   these are the measured limits with room to spare (they are written for a thinking model that sends nothing until it has thought). */
export const FIRST_BYTE_MS = { medium: 20800, high: 32500 };
export const firstByteMs = (level) => FIRST_BYTE_MS[clampLevel(null, level)];
/* v3.84.8 · FIRST-BYTE vs TOTAL, for every lesson / study request (lessonA · M · T · H · S · B · C and the silent solve).
   The SILENCE limit before the first sign of life (a streamed token OR a thought summary: every study request asks for them) is a short, thinking-level-aware number.
   The TOTAL duration of the stream has NO limit of its own: a one-hour lecture streams for minutes, and as long as tokens keep arriving the idle timer is re-armed.
   Before this, the study stages carried the generous numbers written for the whole request (90 / 100 / 120 / 140 / 240 s) as their silence limit, so a model that had
   already said 503 (or never started) cost 120 s before the healthy sibling was even asked. */
export const LESSON_FIRST_BYTE_MS = { medium: 30000, high: 35000 };
export const lessonFirstByteMs = (level) => LESSON_FIRST_BYTE_MS[clampLevel(null, level)];
/* the tasks that belong to the lesson path (task names are `<stage>:<mode>` — see analysis.js / lessonflow.js). Tutor chat, topics, diagrams and the audio transcript keep their own timing. */
export const isLessonTask = (task) => /^(lesson[A-Z][A-Za-z]*|solve|contract)(:|$)/.test(String(task || ""));
/* the silence limit a request really gets: for a lesson task never more than the level's first-byte limit, and `strictFirst` keeps it running until the first token / thought summary */
export function lessonSilence({ task, spec, firstMs }) {
  if (!isLessonTask(task)) return { firstMs, strictFirst: false, level: null };
  const level = ((spec && spec.levels) || []).includes("high") ? "high" : "medium", lim = lessonFirstByteMs(level);
  return { firstMs: !(firstMs > 0) || firstMs > lim ? lim : firstMs, strictFirst: true, level };
}
export const IDLE_MS = 45000;           // silence AFTER the first byte
export const TOTAL_MS = 240000;         // one attempt, start to end
export const MAX_OUT = 16384;           // enough room for the hidden thinking AND the whole answer
