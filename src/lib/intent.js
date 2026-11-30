/* ───────────── What does this material need? (v3.86) ─────────────
   Not every video (or PDF, or pasted text) is a lecture. A quiz video needs its questions SOLVED, a riddle needs careful reasoning, a chapter / paper needs a critical
   REVIEW, an interview or a vlog only needs a short SUMMARY, and a lecture needs the full explanation from zero. The student gets what the material needs, and can
   always change the choice.

   Two steps, cheapest first:
     1 · localIntent  — instant, free, no network: grammar-of-the-genre signals (how a quiz, a riddle, a paper, a lecture, a vlog are WRITTEN or SPOKEN), never a subject word
     2 · aiIntent     — one tiny request over a sample of the text, only when step 1 is not sure
   The result is a suggestion shown to the student with the alternatives next to it. Pure and injectable: tested without a network. */
import { runTask, getModelLists } from "./gemini.js";
import { orderForTask } from "./quota.js";
import { debugLog } from "./debuglog.js";

export const INTENTS = {
  explain: { id: "explain", label: "شرح من الصفر", verb: "اشرحلي المادة", icon: "📚", hint: "شرح كامل بالتفصيل وتقسيم المواضيع ونقاط الحفظ والفخاخ" },
  solve: { id: "solve", label: "حل أسئلة / مسائل", verb: "حُلّ الأسئلة", icon: "✅", hint: "حل كل سؤال أو مسألة خطوة بخطوة مع التأكد من الإجابة" },
  puzzle: { id: "puzzle", label: "حل لغز / تفكير منطقي", verb: "حُلّ اللغز", icon: "🧩", hint: "فهم اللغز، التفكير خطوة خطوة، الحل، واختباره" },
  review: { id: "review", label: "مراجعة كتاب / بحث علمي", verb: "راجع الكتاب أو البحث", icon: "🔬", hint: "الفكرة والادعاءات والأدلة والمنهج وتقييم نقدي" },
  summary: { id: "summary", label: "ملخص سريع", verb: "لخّصلي المحتوى", icon: "📝", hint: "الفكرة وأهم النقاط من غير شرح طويل" },
};
export const INTENT_IDS = Object.keys(INTENTS);
export const isIntent = (x) => INTENT_IDS.includes(x);

/* the text the signals are read from: every text item (typed, transcript, a PDF's text layer) */
export function textOfItems(items) {
  return (items || []).map((it) => (it && it.t === "text" ? it.text : it && it.ptext) || "").filter(Boolean).join("\n\n");
}

const count = (t, re) => (t.match(re) || []).length;
const per1k = (n, len) => (len ? (n * 1000) / len : 0);

/* ── step 1: free and instant ── */
export function localIntent(text, { name = "" } = {}) {
  const t = String(text || "").slice(0, 60000), len = t.length;
  if (len < 80) return { id: "explain", confidence: 0.2, scores: {}, reason: "short", by: "local" };
  const low = t.toLowerCase();
  /* solve: the material IS questions / problems (written or read aloud) */
  const mcq = count(t, /(?:^|\n)\s*[A-Ea-e][).]\s+\S/g), numbered = count(t, /(?:^|\n)\s*(?:Q(?:uestion)?\s*)?\d{1,3}\s*[.):]\s+\S[^\n]{12,}[?؟]/gi);
  const askCue = count(low, /which of the following|what is the (?:best|correct|next|most)|the correct answer|calculate|solve for|find the value|أي مما يلي|الإجابة الصحيحة|الاجابة الصحيحة|احسب|السؤال (?:الأول|الثاني|الثالث|الرابع|الخامس|رقم)|question (?:number )?(?:one|two|three|four|five|\d+)|answer is/g);
  const qmarks = count(t, /[?؟]/g);
  const solve = Math.min(10, mcq * 0.6 + numbered * 1.2 + askCue * 0.9 + per1k(qmarks, len) * 0.35);
  /* puzzle: riddle / logic-puzzle genre */
  const puzzleCue = count(low, /riddle|puzzle|brain ?teaser|logic problem|knights? and knaves|truth[- ]?teller|\bliar\b|who is the (?:killer|thief|culprit)|what am i\b|can you (?:figure|solve|guess)|لغز|ألغاز|الغاز|أحجية|احجية|فزورة|فوازير|مين القاتل|مين السارق|خمّن|خمن/g);
  const puzzle = Math.min(10, puzzleCue * 1.6);
  /* review: a book chapter / paper / long-form argument */
  const paperCue = count(low, /\babstract\b|\bmethods?\b|\bresults?\b|\bconclusions?\b|\breferences\b|\bdoi\b|et al\b|randomi[sz]ed|meta-?analysis|p\s?[<=]\s?0?\.\d|confidence interval|\bcohort\b|\bsample size\b|الدراسة|العينة|المؤلف|الباحث|الفصل (?:الأول|الثاني|الثالث|الرابع|الخامس|\d)|في هذا الكتاب|مراجعة كتاب|ملخص كتاب|book review|in this (?:book|paper|study|chapter)|the author (?:argues|claims|writes|says)|chapter \d+|الاستنتاج|النتائج|المنهجية/g);
  const review = Math.min(10, paperCue * 0.7 + (/book|paper|study|chapter|كتاب|بحث|دراسة|فصل/i.test(name) ? 1.5 : 0));
  /* explain: teaching voice */
  const teachCue = count(low, /today we(?:'ll| will)|let(?:'s| us) (?:talk|learn|start|see|understand)|is defined as|definition|means that|for example|mechanism|in other words|the reason|because|اليوم هنتكلم|هنتكلم عن|هنتعلم|تعريف|يعني|عشان كده|السبب|مثال|الآلية|بمعنى|ينقسم|أنواع|مراحل/g);
  const explain = Math.min(10, per1k(teachCue, len) * 1.4 + (len > 6000 ? 1.5 : 0));
  /* summary: conversational / vlog / news / interview, little teaching */
  const chatCue = count(low, /subscribe|like and|welcome back|in this video|hit the bell|sponsor|my channel|interview|thanks for watching|اشتركوا|اشترك|لايك|قناتي|قناتنا|في الفيديو ده|حلقة النهارده|ضيفنا|شكرا لمشاهدتكم|الأخبار|news/g);
  const summary = Math.min(10, chatCue * 1.1 + (explain < 1.5 ? 1 : 0));
  const scores = { solve, puzzle, review, explain, summary };
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [top, topS] = ranked[0], secondS = ranked[1][1];
  const confidence = topS < 2 ? 0.25 : Math.max(0.3, Math.min(0.95, (topS - secondS) / (topS + 1) + 0.35));
  return { id: topS < 2 ? "explain" : top, confidence: Math.round(confidence * 100) / 100, scores: Object.fromEntries(ranked.map(([k, v]) => [k, Math.round(v * 10) / 10])), reason: topS < 2 ? "no-strong-signal" : "signals", by: "local" };
}

/* ── step 2: one tiny request, only when step 1 is unsure ── */
export const INTENT_SYSTEM = `You decide what a student's study material needs. Reply with ONE JSON object and nothing else:
{"intent":"explain"|"solve"|"puzzle"|"review"|"summary","confidence":0..1,"reason_ar":"one short sentence in Egyptian Arabic"}
explain = teaching content (lecture, lesson, tutorial) that should be taught from zero.
solve = the material is questions, exercises, cases or calculations that must be answered or solved.
puzzle = a riddle, brain teaser or logic puzzle.
review = a book chapter, scientific paper, report or long argument that deserves a critical review (claims, evidence, method, limits).
summary = conversation, interview, news, vlog, talk or anything that only needs a short summary, not teaching.
Judge by the KIND of material, never by its subject. If it mixes kinds, choose what the student most likely wants done with it.`;

export const sampleForIntent = (text, max = 5200) => {
  const t = String(text || "");
  if (t.length <= max) return t;
  const a = Math.floor(max * 0.45), m = Math.floor(max * 0.25), z = max - a - m, mid = Math.floor(t.length / 2 - m / 2);
  return `${t.slice(0, a)}\n[…]\n${t.slice(mid, mid + m)}\n[…]\n${t.slice(t.length - z)}`;
};
export function parseIntentJson(raw) {
  const m = /\{[\s\S]*\}/.exec(String(raw || "").replace(/```[a-z]*/gi, ""));
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    if (!isIntent(o.intent)) return null;
    const c = Number(o.confidence);
    return { id: o.intent, confidence: Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0.6, reason: String(o.reason_ar || "").slice(0, 160), by: "ai" };
  } catch (e) { return null; }
}
export async function aiIntent(text, { apiKey, signal, deps = {} } = {}) {
  const d = { run: runTask, lists: getModelLists, log: debugLog, ...deps };
  if (!apiKey) return null;
  try {
    const lists = d.lists(apiKey);
    const models = orderForTask(apiKey, "topics:intent", [...new Set([...(lists.fast || []), ...(lists.pro || [])])]);
    const r = await d.run({ apiKey, task: "topics:intent", models, system: INTENT_SYSTEM, parts: [{ text: sampleForIntent(text) }], spec: { levels: ["medium"], budget: 1024 }, maxOut: 400, firstMs: 20000, idleMs: 20000, signal });
    return parseIntentJson(r && typeof r === "object" ? r.text : r);
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    d.log("intent", { failed: String((e && e.message) || e).slice(0, 120) });
    return null;
  }
}

/* the whole decision: free first; the AI only when the free step is unsure; whatever happens there is always an answer */
export const SURE = 0.62;
export async function detectIntent(items, { apiKey, signal, name = "", deps = {} } = {}) {
  const text = textOfItems(items);
  if (!text.trim()) return null;
  const local = localIntent(text, { name });
  if (local.confidence >= SURE) return local;
  const ai = await aiIntent(text, { apiKey, signal, deps });
  return ai && ai.confidence >= 0.4 ? ai : local;
}
