/* ───────────── v3.93 · «حوّل المحاضرة لفلاش كاردز» ─────────────
   HOW A MEDICAL LECTURE BECOMES GOOD FLASHCARDS (what the research and the Anki community converge on, and what this module does about each point)
   1. MINIMUM INFORMATION: one fact per card, answerable in about two seconds → the prompt demands atomic cards and splits long lists (or hides ONE item of them).
   2. CLOZE FIRST: a sentence with the key term / value hidden beats a Q&A card for definitions, values, drugs and signs; a short Q&A card is kept for why / how / compare / what-to-do-first.
      Never more than 2 hidden parts per card (the code checks it).
   3. GROUNDED IN THE LECTURE: an LLM can invent a dose or a threshold that sounds right. The model is told to use only the text, and the CODE then checks every card against that text with no extra request:
      a number that is not in the lecture, a hidden term that is not in the lecture, an answer whose English terms are not in the lecture → the card is dropped.
   4. NOT TOO MANY: ~1 card per 70 words, 6 to 40 cards (research decks of 100+ cards per lecture burn the student out); a session shows at most 25 NEW cards.
   5. SPACED REPETITION: Leitner boxes (the same 0 · 1 · 3 · 7 · 14 · 30 day spacing the word review already uses): «عرفتها» moves a card up a box, «لسه» brings it back in this very session.
   6. ONE cheap request: the lecture text the app already wrote (no audio, no image) → one structured JSON answer on a Lite model first (this is re-formatting, not new knowledge); 0 requests to study.
   The deck is saved on the device under a key made from the lecture text, so it survives closing the app and is never paid for twice. */

import { abortError, getModelLists } from "./gemini.js";
import { noteSend, refundSend, noteQuotaError, paceMs, finishedToday } from "./quota.js";
import { trackRequest } from "./usage.js";
import { assertModel, clampLevel } from "./models.js";
import { lintBody } from "./one-call.js";
import { requestJson } from "./jsonrequest.js";
import { store } from "./storage.js";

export const CARDS = {
  minChars: 300,          // a shorter text is not a lecture
  maxChars: 24000,        // ≈ 4 000 words; a longer lecture is cut at a paragraph (the lesson text is already a digest)
  minCards: 6, maxCards: 40, wordsPerCard: 70,
  newPerSession: 25, reviewPerSession: 60,
  maxCloze: 2, maxQ: 300, maxA: 160, maxHidden: 80,
  maxAttempts: 3, maxPaceMs: 15000, timeoutMs: 90000, maxOut: 8192,
};

/* ───────────── the request ───────────── */
export const CARDS_SYSTEM = `You turn a medical lecture (Arabic with English terms) into spaced-repetition flashcards for a nursing student.
Use ONLY the text given: never add a fact, number, dose or term that is not in it; keep every qualifier (when, only if, except, range, unit).
- One fact per card, answerable in two seconds. A list of more than 4 items becomes several cards, or one cloze hiding ONE item.
- k "cloze": q is ONE sentence with the hidden part in {{ }} (1 or 2 hidden parts: a key term or value, never a whole sentence); a is "" or a hint of at most 3 words.
- k "qa": q is a short question, a the answer in at most 15 words. qa for why / how / compare / what to do first; cloze for definitions, values, drugs, signs.
- English medical terms stay English, the rest in the lecture's language. No duplicates, no trivia, no card that needs the lecture open to be understood.
- Follow the lecture's order. At most N cards; fewer is fine. Do not pad.`;

/* flat on purpose (one array of three-string objects): the shape that never gives a 400 or broken JSON */
export const CARDS_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: { cards: { type: "ARRAY", items: { type: "OBJECT", properties: { k: { type: "STRING", enum: ["cloze", "qa"] }, q: { type: "STRING" }, a: { type: "STRING" } }, required: ["k", "q", "a"], propertyOrdering: ["k", "q", "a"] } } },
  required: ["cards"],
});

/* the lecture text → what is sent (headings kept: they carry the structure; cut at a paragraph when too long) */
export function prepSource(text) {
  let t = String(text || "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (t.length > CARDS.maxChars) { const cut = t.lastIndexOf("\n\n", CARDS.maxChars); t = t.slice(0, cut > CARDS.maxChars * 0.6 ? cut : CARDS.maxChars); }
  return t;
}
export const targetCount = (text) => {
  const words = (String(text || "").match(/\S+/g) || []).length;
  return Math.max(CARDS.minCards, Math.min(CARDS.maxCards, Math.round(words / CARDS.wordsPerCard)));
};

export function buildCardsBody({ model, text, count }) {
  assertModel(model);
  const body = {
    systemInstruction: { parts: [{ text: CARDS_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: `N = ${count}\nLECTURE:\n${text}` }] }],
    generationConfig: { maxOutputTokens: CARDS.maxOut, responseMimeType: "application/json", responseSchema: CARDS_SCHEMA, thinkingConfig: { thinkingLevel: clampLevel(model, "medium"), includeThoughts: false } },
  };
  lintBody(model, body);
  return body;
}

/* the answer → raw card objects (a cut-off answer is salvaged object by object) */
export function parseCards(raw) {
  const t = String(raw || "").replace(/^```[a-z]*\n?|\n?```$/gim, "").trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t);
    const arr = Array.isArray(j) ? j : j && Array.isArray(j.cards) ? j.cards : null;
    if (arr) return arr;
  } catch (e) { /* salvage below */ }
  const out = [], re = /\{\s*"k"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"q"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"a"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;
  let m;
  while ((m = re.exec(t))) { try { out.push({ k: JSON.parse(m[1]), q: JSON.parse(m[2]), a: JSON.parse(m[3]) }); } catch (e) { /* skip one */ } }
  return out.length ? out : null;
}

/* ───────────── the checks (no request) ───────────── */
const AR_DIAC = /[\u064B-\u065F\u0670\u0640]/g;
const IND = "٠١٢٣٤٥٦٧٨٩";
export const normText = (s) => String(s == null ? "" : s).toLowerCase().replace(AR_DIAC, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[٠-٩]/g, (d) => String(IND.indexOf(d))).replace(/(\d)[,٫](\d)/g, "$1.$2").replace(/[^\p{L}\p{N}.%]+/gu, " ").replace(/\s+/g, " ").trim();
const numsOf = (s) => (normText(s).match(/\d+(?:\.\d+)?/g) || []).map((n) => n.replace(/\.$/, ""));
const wordsOf = (s, min) => normText(s).split(" ").filter((w) => w.length >= min);
const HIDE = /\{\{([^{}]+?)\}\}/g;
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

/* raw cards + the lecture text → { cards, dropped:[{ why, q }] }.  A card is dropped for a bad shape, a duplicate, or a fact that is not in the lecture. */
export function vetCards(raw, source, { max = CARDS.maxCards } = {}) {
  const srcNorm = normText(source), srcNums = new Set(numsOf(source)), seen = new Set(), cards = [], dropped = [];
  const no = (why, q) => dropped.push({ why, q: String(q == null ? "" : q).slice(0, 50) });
  const inSrc = (phrase) => {
    const h = normText(phrase); if (!h) return false;
    if (srcNorm.includes(h)) return true;
    const ws = wordsOf(phrase, 3);
    return ws.length > 0 && ws.filter((w) => srcNorm.includes(w)).length / ws.length >= 0.6;
  };
  for (const c of Array.isArray(raw) ? raw : []) {
    if (cards.length >= max) break;
    if (!c || typeof c.q !== "string" || typeof c.a !== "string") { no("shape", c && c.q); continue; }
    const k = c.k === "cloze" || c.k === "qa" ? c.k : /\{\{/.test(c.q) ? "cloze" : "qa";
    const q = c.q.replace(/\s+/g, " ").trim(), a = c.a.replace(/\s+/g, " ").trim();
    if (q.length < 8 || q.length > CARDS.maxQ || a.length > CARDS.maxA) { no("size", q); continue; }
    let hidden = [];
    if (k === "cloze") {
      hidden = [...q.matchAll(HIDE)].map((m) => m[1].trim());
      const rest = q.replace(HIDE, " ").replace(/\s+/g, " ").trim();
      if (!hidden.length || hidden.length > CARDS.maxCloze || hidden.some((h) => !h || h.length > CARDS.maxHidden)) { no("cloze-shape", q); continue; }
      if (rest.length < 10) { no("cloze-no-context", q); continue; }                       // nothing left to read: not a question
      if (/\{\{|\}\}/.test(q.replace(HIDE, ""))) { no("cloze-broken", q); continue; }
      if (a.length > 40) { no("cloze-hint", q); continue; }
    } else {
      if (!a) { no("qa-no-answer", q); continue; }
      if (/\{\{|\}\}/.test(q + a)) { no("qa-braces", q); continue; }
    }
    const nums = numsOf(`${q} ${a}`).filter((n) => n.length >= 2 || n.includes("."));
    if (nums.some((n) => !srcNums.has(n))) { no("number-not-in-lecture", q); continue; }
    if (k === "cloze" ? !hidden.every(inSrc) : false) { no("term-not-in-lecture", q); continue; }
    if (k === "qa") {
      const lat = (a.match(/[A-Za-z][A-Za-z-]{3,}/g) || []).map(normText);
      if (lat.length && lat.filter((w) => srcNorm.includes(w)).length / lat.length < 0.6) { no("answer-not-in-lecture", q); continue; }
    }
    const key = normText(q.replace(HIDE, "_")).slice(0, 70);
    if (seen.has(key)) { no("duplicate", q); continue; }
    seen.add(key);
    cards.push({ id: hash(`${k}|${q}`), k, q, a });
  }
  return { cards, dropped };
}

/* ───────────── generation ───────────── */
const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  if (signal) signal.addEventListener("abort", () => { clearTimeout(t); rej(abortError()); }, { once: true });
});
/* Lite first (re-formatting a lecture that is already written is not hard, and it keeps the day's Flash for what needs it), then Flash, then Pro; a model whose day is finished is skipped */
export function cardsModels(apiKey, lists) {
  const all = [...new Set([...(lists.fast || []), ...(lists.pro || [])])];
  const rank = (m) => (/lite/.test(m) ? 0 : /pro/.test(m) ? 2 : 1);
  return all.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m).filter((m) => !finishedToday(apiKey, m));
}

/* the lecture text → { cards, dropped, model, ms }.  Throws an Error with a message for the student when nothing could be made; the student's own cancel is an AbortError. */
export async function generateCards(text, { apiKey, signal, deps = {} } = {}) {
  const d = { request: requestJson, lists: getModelLists, sleep, now: () => Date.now(), ...deps };
  const t0 = d.now(), src = prepSource(text);
  if (src.length < CARDS.minChars) throw new Error("المحاضرة قصيرة قوي على إنها تتحول لكروت. اطلع الشرح الأول وبعدين جرّب.");
  const count = targetCount(src), models = cardsModels(apiKey, d.lists(apiKey));
  if (!models.length) throw new Error("الحد اليومي للـ AI خلص النهارده. جرّب تاني بعد ما يتجدد.");
  let last = null, tries = 0;
  for (const model of models) {
    if (tries >= CARDS.maxAttempts) break;
    if (signal && signal.aborted) throw abortError();
    const wait = paceMs(apiKey, model);
    if (wait > CARDS.maxPaceMs) continue;
    if (wait > 0) await d.sleep(wait, signal);
    tries++;
    const stamp = noteSend(apiKey, model);
    try { trackRequest(model); } catch (e) { /* a counter problem is not a request problem */ }
    try {
      const r = await d.request({ apiKey, model, body: buildCardsBody({ model, text: src, count }), signal, timeoutMs: CARDS.timeoutMs });
      const out = vetCards(parseCards(r && r.text), src);
      if (out.cards.length >= 3) return { cards: out.cards, dropped: out.dropped, model, ms: d.now() - t0, asked: count };
      last = new Error("النموذج ما طلّعش كروت سليمة المرة دي. جرّب تاني.");               // an answered but empty / ungrounded deck: one more model may do better
    } catch (e) {
      if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e;
      if (stamp && e && (e.status === 429 || e.status >= 500 || e.timeout || e.netBeforeStart)) { try { refundSend(apiKey, model, stamp); } catch (e2) { /* ignore */ } }
      if (e && e.status === 429 && e.quota) { try { noteQuotaError(apiKey, model, e.quota); } catch (e2) { /* ignore */ } }
      last = e;
      if (e && (e.fatal || e.blocked || e.lint || e.status === 400 || e.status === 401 || e.status === 403)) break;
    }
  }
  throw last || new Error("مقدرتش أطلّع الكروت دلوقتي. جرّب تاني بعد شوية.");
}

/* ───────────── the deck and its spaced repetition ───────────── */
export const DAYS = [0, 1, 3, 7, 14, 30];
const DAY = 864e5;
export const deckKey = (text) => { const t = normText(String(text || "").slice(0, 4000)); return `clinix:cards:${hash(t)}${(String(text || "").length).toString(36)}`; };
export const newDeck = (cards, meta = {}, now = Date.now()) => ({ v: 1, at: now, ...meta, cards: cards.map((c) => ({ ...c, box: 0, due: 0, reps: 0, lapses: 0 })) });

/* «عرفتها» → up one box, back after that many days; «لسه» → box 0, due now (it returns in this very session) */
export function grade(card, ok, now = Date.now()) {
  if (ok) { const box = Math.min(DAYS.length - 1, (card.box || 0) + 1); return { ...card, box, due: now + DAYS[box] * DAY, reps: (card.reps || 0) + 1 }; }
  return { ...card, box: 0, due: now, reps: (card.reps || 0) + 1, lapses: (card.lapses || 0) + 1 };
}
/* the ids of this session: due reviews first (most overdue first, ≤ 60), then NEW cards in the order of the lecture (≤ 25) */
export function buildQueue(deck, now = Date.now()) {
  const cards = (deck && deck.cards) || [];
  const reviews = cards.filter((c) => c.reps > 0 && c.due <= now).sort((a, b) => a.due - b.due).slice(0, CARDS.reviewPerSession);
  const fresh = cards.filter((c) => !(c.reps > 0)).slice(0, CARDS.newPerSession);
  return [...reviews, ...fresh].map((c) => c.id);
}
export function deckStats(deck, now = Date.now()) {
  const cards = (deck && deck.cards) || [], seen = cards.filter((c) => c.reps > 0);
  const future = seen.filter((c) => c.due > now).map((c) => c.due);
  return { total: cards.length, fresh: cards.length - seen.length, due: seen.filter((c) => c.due <= now).length, mastered: cards.filter((c) => c.box >= 4).length, nextDue: future.length ? Math.min(...future) : 0 };
}

export async function loadDeck(key) { try { const d = await store.get(key); return d && Array.isArray(d.cards) && d.cards.length ? d : null; } catch (e) { return null; } }
export async function saveDeck(key, deck) { try { return await store.set(key, deck); } catch (e) { return false; } }
export async function deleteDeck(key) { try { await store.del(key); } catch (e) { /* ignore */ } }

/* what a card shows: { front, back } as parts, so the screen draws the blank and the reveal without parsing again */
export function cardFaces(card) {
  if (card.k !== "cloze") return { front: [{ t: card.q }], back: [{ t: card.a }], hint: "" };
  const parts = [], re = new RegExp(HIDE.source, "g"); let last = 0, m;
  while ((m = re.exec(card.q))) { if (m.index > last) parts.push({ t: card.q.slice(last, m.index) }); parts.push({ hide: m[1].trim() }); last = re.lastIndex; }
  if (last < card.q.length) parts.push({ t: card.q.slice(last) });
  return { front: parts, back: parts, hint: card.a || "" };
}
