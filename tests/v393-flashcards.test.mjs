/* v3.93 · «حوّل المحاضرة لفلاش كاردز»: atomic, lecture-grounded cards from ONE cheap request, a saved deck, spaced repetition, a round button in the lower corner.
   No network. Paths are built with fileURLToPath / path.join. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as F from "../src/lib/flashcards.js";
import * as Q from "../src/lib/quota.js";
import { estimateTokens } from "../src/lib/router.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(HERE, "..", ...p), "utf8");
let seq = 0;
const freshKey = () => { window.localStorage.clear(); Q.__resetQuota(); Q.__setClock(null); return `AIzaV393${String(++seq).padStart(6, "0")}`; };

const LECTURE = ("## مضادات التجلط\nالـ Heparin بيتراقب بالـ aPTT ويتعالج التسمم بيه بالـ Protamine sulfate. الـ Warfarin بيتراقب بالـ INR والمدى المستهدف من 2 إلى 3 والترياق بتاعه Vitamin K. " +
  "الـ Heparin بيشتغل بسرعة بينما الـ Warfarin محتاج من 3 إلى 5 أيام قبل ما يظهر مفعوله. الجرعة بتتعدّل بحسب النتيجة المعملية. ").repeat(3);
const LISTS = () => ({ fast: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], pro: ["gemini-3.6-flash", "gemini-3.8-pro"] });

/* ── sizing and request ── */
test("targetCount: about 1 card per 70 words, never fewer than 6 nor more than 40; prepSource cuts a long text at a paragraph", () => {
  assert.equal(F.targetCount("كلمة ".repeat(10)), 6); assert.equal(F.targetCount("كلمة ".repeat(700)), 10); assert.equal(F.targetCount("كلمة ".repeat(20000)), 40);
  const long = Array.from({ length: 400 }, (_, i) => `فقرة رقم ${i} ` + "نص ".repeat(40)).join("\n\n");
  const p = F.prepSource(long); assert.ok(p.length <= F.CARDS.maxChars && !p.endsWith(" ") && p.length > F.CARDS.maxChars * 0.6);
});
test("buildCardsBody: structured output with a FLAT schema, text only (no audio / image), lint-clean, the target in the prompt, no model name hard-coded", () => {
  const b = F.buildCardsBody({ model: "gemini-3.1-flash-lite", text: LECTURE, count: 12 });
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  const it = b.generationConfig.responseSchema.properties.cards.items;
  assert.deepEqual(Object.keys(it.properties), ["k", "q", "a"]); assert.deepEqual(it.properties.k.enum, ["cloze", "qa"]);
  assert.ok(b.contents[0].parts.every((p) => typeof p.text === "string" && !p.inlineData));
  assert.match(b.contents[0].parts[0].text, /^N = 12\nLECTURE:/);
  assert.ok(!("temperature" in b.generationConfig));
  assert.throws(() => F.buildCardsBody({ model: "gemini-flash-latest", text: "x", count: 5 }));
  assert.ok(!/gemini-\d/.test(read("src", "lib", "flashcards.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), "models come from the key's own list");
});
test("the instruction carries the research rules and stays short", () => {
  for (const re of [/ONLY the text given/, /One fact per card/, /more than 4 items/, /1 or 2 hidden parts/, /at most 15 words/, /No duplicates/, /Do not pad/]) assert.match(F.CARDS_SYSTEM, re);
  assert.ok(estimateTokens(F.CARDS_SYSTEM, [{ text: "" }], 0) <= 330, "a short instruction: the cost is the lecture text, not the rules");
});
test("parseCards: JSON, fenced, cut-off (salvaged), garbage → null", () => {
  assert.equal(F.parseCards('{"cards":[{"k":"qa","q":"س؟","a":"ج"}]}').length, 1);
  assert.equal(F.parseCards('```json\n{"cards":[]}\n```').length, 0);
  assert.equal(F.parseCards('{"cards":[{"k":"qa","q":"س؟","a":"ج"},{"k":"cloze","q":"x {{y}}","a":""},{"k":"qa","q":"ناقص"').length, 2);
  assert.equal(F.parseCards("nope"), null);
});

/* ── the checks ── */
test("vetCards: good cards stay; a number / term that is NOT in the lecture, a bad cloze, an empty answer and duplicates go", () => {
  const raw = [
    { k: "cloze", q: "الـ Heparin بيتراقب بالـ {{aPTT}} في المستشفى", a: "" },
    { k: "cloze", q: "المدى المستهدف للـ INR هو {{2 إلى 3}} للـ Warfarin", a: "" },
    { k: "qa", q: "إيه ترياق الـ Warfarin؟", a: "Vitamin K" },
    { k: "qa", q: "إيه ترياق الـ Warfarin؟ ", a: "Vitamin K" },
    { k: "cloze", q: "المدى المستهدف للـ INR هو {{4.5}} في كل الحالات", a: "" },
    { k: "cloze", q: "الترياق بتاع الهيبارين اسمه {{Zorbex}} في الحالات دي", a: "" },
    { k: "qa", q: "إيه ترياق الـ Heparin؟", a: "Zorbexamine" },
    { k: "qa", q: "سؤال بدون إجابة هنا؟", a: "" },
    { k: "cloze", q: "{{كل الجملة هنا مخفية}}", a: "" },
    { k: "cloze", q: "جملة من غير إخفاء خالص هنا", a: "" },
    { k: "cloze", q: "{{أ}} و{{ب}} و{{ج}} كلهم مخفيين في جملة طويلة", a: "" },
    { k: "qa", q: "x", a: "y" }, null, { q: 1, a: 2 },
  ];
  const { cards, dropped } = F.vetCards(raw, LECTURE);
  assert.deepEqual(cards.map((c) => c.k), ["cloze", "cloze", "qa"]);
  assert.deepEqual(dropped.map((d) => d.why).sort(), ["answer-not-in-lecture", "cloze-no-context", "cloze-shape", "cloze-shape", "duplicate", "number-not-in-lecture", "qa-no-answer", "shape", "shape", "size", "term-not-in-lecture"].sort());
  assert.ok(cards.every((c) => c.id && c.id.length > 3));
});
test("vetCards: Arabic-Indic digits and decimal commas still ground; a card cap is honoured", () => {
  const src = "المدى الطبيعي ٠٫٧٧ مللي و١٤٠ ملي مكافئ. ".repeat(5) + "النبض الطبيعي للبالغ من 60 إلى 100.";
  const ok = F.vetCards([{ k: "cloze", q: "المدى الطبيعي هو {{0.77}} مللي كما في المحاضرة", a: "" }, { k: "cloze", q: "النبض الطبيعي للبالغ من {{60}} إلى 100 كما في المحاضرة", a: "" }], src);
  assert.equal(ok.cards.length, 2, JSON.stringify(ok.dropped));
  const many = Array.from({ length: 60 }, (_, i) => ({ k: "qa", q: `سؤال ${"ب".repeat(i + 1)} مختلف عن المحاضرة؟`, a: "Vitamin K" }));
  assert.equal(F.vetCards(many, LECTURE).cards.length, F.CARDS.maxCards);
});

/* ── the request, with a fake network ── */
const ANSWER = JSON.stringify({ cards: [
  { k: "cloze", q: "الـ Heparin بيتراقب بالـ {{aPTT}} في المستشفى", a: "" },
  { k: "cloze", q: "المدى المستهدف للـ INR هو {{2 إلى 3}} للـ Warfarin", a: "" },
  { k: "qa", q: "إيه ترياق الـ Warfarin؟", a: "Vitamin K" },
  { k: "qa", q: "إيه ترياق الـ Heparin؟", a: "Protamine sulfate" } ] });
test("generateCards: ONE request, Lite first, the cards are vetted, nothing is invented", async () => {
  const key = freshKey(), calls = [];
  const r = await F.generateCards(LECTURE, { apiKey: key, deps: { lists: LISTS, request: async (a) => { calls.push(a); return { text: ANSWER.replace("Protamine sulfate", "Protamine sulfate") }; } } });
  assert.equal(calls.length, 1); assert.equal(calls[0].model, "gemini-3.5-flash-lite", "the first Lite model of the key's own list");
  assert.equal(r.cards.length, 4); assert.equal(r.model, "gemini-3.5-flash-lite");
});
test("generateCards: a 429 (no work done) moves to the next model; an empty / ungrounded answer tries one more; at most 3 models; the student's cancel is the only AbortError", async () => {
  const key = freshKey(); let n = 0;
  const r = await F.generateCards(LECTURE, { apiKey: key, deps: { lists: LISTS, request: async () => { n++; if (n === 1) throw Object.assign(new Error("busy"), { status: 429 }); return { text: ANSWER }; } } });
  assert.equal(n, 2); assert.equal(r.cards.length, 4);
  n = 0;
  await assert.rejects(F.generateCards(LECTURE, { apiKey: freshKey(), deps: { lists: LISTS, request: async () => { n++; return { text: '{"cards":[]}' }; } } }), /كروت سليمة/);
  assert.equal(n, 3, "never more than maxAttempts requests");
  const ac = new AbortController(); ac.abort();
  await assert.rejects(F.generateCards(LECTURE, { apiKey: freshKey(), signal: ac.signal, deps: { lists: LISTS, request: async () => ({ text: ANSWER }) } }), { name: "AbortError" });
  await assert.rejects(F.generateCards("قصير", { apiKey: freshKey(), deps: { lists: LISTS } }), /قصيرة/);
  const dead = freshKey();
  for (const m of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-pro"]) Q.noteQuotaError(dead, m, { kind: "day", limit: 20, model: m, retryMs: 0, ids: [] });
  await assert.rejects(F.generateCards(LECTURE, { apiKey: dead, deps: { lists: LISTS, request: async () => ({ text: ANSWER }) } }), /الحد اليومي/);
});
test("cardsModels: Lite first, then Flash, then Pro, finished models skipped", () => {
  const key = freshKey();
  assert.deepEqual(F.cardsModels(key, LISTS()), ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-pro"]);
  Q.noteQuotaError(key, "gemini-3.5-flash-lite", { kind: "day", limit: 20, model: "gemini-3.5-flash-lite", retryMs: 0, ids: [] });
  assert.ok(!F.cardsModels(key, LISTS()).includes("gemini-3.5-flash-lite"));
});

/* ── the deck and the spaced repetition ── */
test("grade: «عرفتها» climbs a Leitner box (1 · 3 · 7 · 14 · 30 days), «لسه» drops to box 0 and is due now", () => {
  const t0 = 1_000_000_000_000, DAY = 864e5;
  let c = F.newDeck([{ id: "a", k: "qa", q: "q", a: "a" }]).cards[0];
  const days = [];
  for (let i = 0; i < 6; i++) { c = F.grade(c, true, t0); days.push(Math.round((c.due - t0) / DAY)); }
  assert.deepEqual(days, [1, 3, 7, 14, 30, 30], "the last box stays");
  const w = F.grade(c, false, t0); assert.deepEqual([w.box, w.due, w.lapses], [0, t0, 1]);
});
test("buildQueue / deckStats: due reviews first (≤ 60), then NEW cards in lecture order (≤ 25); a card seen today is not due", () => {
  const now = 5e12, cards = Array.from({ length: 100 }, (_, i) => ({ id: "c" + i, k: "qa", q: "q" + i, a: "a" }));
  const d = F.newDeck(cards);
  assert.equal(F.buildQueue(d, now).length, 25); assert.deepEqual(F.buildQueue(d, now).slice(0, 2), ["c0", "c1"]);
  d.cards[50] = { ...d.cards[50], reps: 2, box: 2, due: now - 1000 }; d.cards[51] = { ...d.cards[51], reps: 1, box: 1, due: now + 5e8 };
  const q = F.buildQueue(d, now); assert.equal(q[0], "c50"); assert.ok(!q.includes("c51"), "not yet due"); assert.equal(q.length, 26);
  const s = F.deckStats(d, now); assert.deepEqual([s.total, s.due, s.fresh, s.nextDue], [100, 1, 98, now + 5e8]);
  assert.deepEqual(F.buildQueue({ cards: [] }, now), []); assert.deepEqual(F.buildQueue(null, now), []);
});
test("cardFaces: a cloze shows blanks in front and the hidden part in back; a qa card shows question / answer", () => {
  const f = F.cardFaces({ k: "cloze", q: "الـ {{aPTT}} بيراقب الـ Heparin", a: "مختبر" });
  assert.deepEqual(f.front.map((p) => p.hide ?? p.t), ["الـ ", "aPTT", " بيراقب الـ Heparin"]); assert.equal(f.hint, "مختبر");
  assert.deepEqual(F.cardFaces({ k: "qa", q: "س", a: "ج" }).back, [{ t: "ج" }]);
});
test("deckKey: stable for the same lecture, different for another; the deck survives a save → load", async () => {
  assert.equal(F.deckKey(LECTURE), F.deckKey(LECTURE)); assert.notEqual(F.deckKey(LECTURE), F.deckKey(LECTURE + " زيادة"));
  window.localStorage.clear();
  const d = F.newDeck([{ id: "a", k: "qa", q: "سؤال طويل كفاية؟", a: "ج" }], { title: "t" });
  await F.saveDeck(F.deckKey(LECTURE), d);
  assert.equal((await F.loadDeck(F.deckKey(LECTURE))).cards[0].q, "سؤال طويل كفاية؟");
  await F.deleteDeck(F.deckKey(LECTURE)); assert.equal(await F.loadDeck(F.deckKey(LECTURE)), null);
});

/* ── the button and the window (source level, paths via fileURLToPath) ── */
test("the round button: lecture screens only, lower corner opposite to the chat button, safe-area aware, reduced motion covered, no HTML injection", () => {
  const ed = read("src", "screens", "Editor.jsx"), fab = read("src", "components", "CardsFab.jsx"), css = read("src", "motion-plus.css");
  assert.match(ed, /import CardsFab from/); assert.match(ed, /isLesson && !running && String\(\(result && result\.explanation\) \|\| ""\)\.trim\(\)\.length >= 300 && \(\s*<CardsFab/);
  assert.match(fab, /className="fc-fab"/); assert.match(fab, /حوّل المحاضرة لفلاش كاردز/); assert.match(fab, /aria-label=/);
  assert.ok(!/dangerouslySetInnerHTML|localStorage/.test(fab));
  const rule = /\.fc-fab \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /position: fixed/); assert.match(rule, /inset-inline-start: 18px/); assert.match(rule, /border-radius: 50%/); assert.match(rule, /width: 58px; height: 58px/); assert.match(rule, /env\(safe-area-inset-bottom\)/);
  assert.match(read("src", "styles.css"), /\.chat-fab \{[^}]*inset-inline-end: 18px/, "the chat button is on the other side");
  const off = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  for (const sel of [".fc-fab", ".fc-toast", ".fc-card", ".fc-spin"]) assert.ok(off.includes(sel), sel);
  assert.match(css, /\.fc-card\[data-flip\] \{ transform: rotateY\(180deg\)/); assert.match(css, /backface-visibility: hidden/);
});
test("motion-plus.css stays valid: balanced braces (a stray one broke the build once)", () => {
  const css = read("src", "motion-plus.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
});
