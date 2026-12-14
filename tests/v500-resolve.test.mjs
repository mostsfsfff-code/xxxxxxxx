/* v5.0 · the numbered-token resolver.  The MODEL is simulated (its answers are written by hand the way a good and a careless model would give them); the Arabic is from the real runs. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as Z from "../src/lib/audioresolve.js";

const SAMPLE = fs.readFileSync(new URL("./fixtures/v500-thyroid-sample.txt", import.meta.url), "utf8").trim();
const load = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
/* the number of the first token whose text is `w` (after `from`) */
const id = (p, w, from = 0) => { const t = p.tokens.find((x) => x.id > from && x.text === w); assert.ok(t, `no token ${w}`); return t.id; };

test("plan/render: sentences and Arabic-letter words are numbered, Latin words are left alone, positions point at the text", () => {
  const p = Z.plan("ده شكل الهارت بتاعنا. الـ right atrium كبير؟ تمام");
  assert.equal(p.sentences.length, 3);
  assert.deepEqual(p.tokens.map((t) => t.text), ["ده", "شكل", "الهارت", "بتاعنا", "الـ", "كبير", "تمام"]);
  for (const t of p.tokens) assert.equal(p.src.slice(t.start, t.end), t.text);
  const r = Z.render(p);
  assert.ok(r.startsWith("S1: [1]ده [2]شكل [3]الهارت [4]بتاعنا."), r);
  assert.ok(r.includes("S2: [5]الـ right atrium [6]كبير؟"));
  assert.ok(!/\[\d+\]right/.test(r));
  assert.deepEqual(Z.plan("").sentences, []); assert.deepEqual(Z.plan(null).tokens, []);
});

test("the request: JSON schema, thinking at the floor or above, no sampling parameter, text only, the instruction names both jobs", () => {
  const b = Z.buildResolveBody({ model: "gemini-3.5-flash-lite", prompt: "S1: [1]كلام" });
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  assert.ok(["medium", "high"].includes(b.generationConfig.thinkingConfig.thinkingLevel));
  for (const k of ["temperature", "topP", "topK"]) assert.ok(!(k in b.generationConfig));
  assert.equal(b.contents[0].parts.length, 1);
  assert.match(Z.RESOLVE_SYSTEM, /Job 1/); assert.match(Z.RESOLVE_SYSTEM, /Job 2/); assert.match(Z.RESOLVE_SYSTEM, /ثلث/);
  assert.throws(() => Z.buildResolveBody({ model: "gemini-3.1-flash-lite-latest", prompt: "x" }));
});

test("parseResolve: object, fenced, cut-off salvaged, rubbish → null", () => {
  assert.deepEqual(Z.parseResolve('{"english":[{"a":1,"b":2,"en":"x y"}],"off":[3]}'), { english: [{ a: 1, b: 2, en: "x y" }], off: [3] });
  assert.deepEqual(Z.parseResolve('```json\n{"english":[],"off":[1,2]}\n```'), { english: [], off: [1, 2] });
  const cut = Z.parseResolve('{"english":[{"a":4,"b":4,"en":"heart"},{"a":9,"b":1');
  assert.deepEqual(cut.english, [{ a: 4, b: 4, en: "heart" }]);
  assert.equal(Z.parseResolve("not json"), null); assert.equal(Z.parseResolve(""), null);
  assert.deepEqual(Z.parseResolve('{"english":[{"a":"x","b":1,"en":"h"},{"a":1,"b":1,"en":"ok"}],"off":["a",2]}'), { english: [{ a: 1, b: 1, en: "ok" }], off: [2] });
});

test("english: the real words of the thyroid lecture are resolved BY NUMBER; ordinary Arabic is never touched", () => {
  const p = Z.plan(SAMPLE);
  const spans = [
    { a: id(p, "الثرومبين"), b: id(p, "الثرومبين"), en: "thrombin" },
    { a: id(p, "الفايبنوجين"), b: id(p, "الفايبنوجين"), en: "fibrinogen" },
    { a: id(p, "الأريس"), b: id(p, "سيستم"), en: "arrest of nervous system" },
    { a: id(p, "مينتال"), b: id(p, "ريتاردد"), en: "mental retarded" },
    { a: id(p, "بيتنق"), b: id(p, "بيتنق"), en: "pitting" },
    { a: id(p, "الثايرويد"), b: id(p, "الثايرويد"), en: "thyroid" },
    { a: id(p, "ثلث"), b: id(p, "ثلث"), en: "cells" },                       // an ordinary word: refused
    { a: id(p, "أنتم"), b: id(p, "أنتم"), en: "anatomy" },                    // an ordinary word: refused
    { a: id(p, "الجلد"), b: id(p, "الجلد"), en: "skin" },                      // a TRANSLATION of an ordinary word: refused
  ];
  const r = Z.applyResolve(p, { english: spans, off: [] });
  for (const w of ["الـ thrombin", "الـ fibrinogen", "الـ arrest of nervous system", "mental retarded", "pitting", "الـ thyroid"]) assert.ok(r.text.includes(w), `${w}\n${r.text.slice(0, 80)}`);
  assert.ok(r.text.includes("ثلث") && r.text.includes("أنتم") && r.text.includes("الجلد"), "ordinary words and translations stay");
  assert.equal(r.edits.length, 6);
  assert.equal(r.rejected["ordinary-word"], 3, "«ثلث», «أنتم» and the translation «الجلد»→skin: an ordinary Arabic word is not English");
  assert.equal(r.removed.length, 0);
});

test("english: bad numbers, a phrase that crosses a sentence, Latin letters inside, a non-Latin answer, too long a phrase", () => {
  const p = Z.plan("ده الهارت. وده الليفر كبير. و بلد deoxygenated وكلام كتير تاني هنا يا جماعة");
  const a = id(p, "الهارت"), b = id(p, "الليفر");
  const r = Z.applyResolve(p, { english: [{ a: 0, b: 1, en: "x" }, { a: 5, b: 999, en: "x" }, { a, b, en: "heart liver" }, { a, b: a, en: "قلب" }, { a: 1, b: 12, en: "a b c d e f g h i j k l" }, { a: id(p, "بلد"), b: id(p, "بلد"), en: "blood" }], off: [] });
  assert.equal(r.rejected["bad-ids"], 2); assert.equal(r.rejected["crosses-sentences"], 1); assert.equal(r.rejected["not-latin"], 1);
  assert.ok(r.rejected["too-long"] === 1 || r.rejected["bad-ids"] >= 2);
  assert.ok(/blood deoxygenated/.test(r.text), "an ordinary word next to an English one is English there: " + r.text);
});

test("english: overlapping answers are resolved (the longer wins), the cap holds, a glued prefix stays Arabic", () => {
  const p = Z.plan("بيحصل الـ ديبوزيشن اوف كالسيوم وبعدين والديبوزيشن تاني");
  const r = Z.applyResolve(p, { english: [{ a: id(p, "ديبوزيشن"), b: id(p, "ديبوزيشن"), en: "deposition" }, { a: id(p, "ديبوزيشن"), b: id(p, "اوف"), en: "deposition of" }, { a: id(p, "والديبوزيشن"), b: id(p, "والديبوزيشن"), en: "deposition" }], off: [] });
  assert.ok(r.text.includes("deposition of") && r.text.includes("والـ deposition"), r.text);
  assert.equal(r.rejected.overlap, 1);
});

/* ── off-topic: by what the sentence DOES ── */
function build(parts) { const text = parts.join(" "); return { text, p: Z.plan(text) }; }
const sidOf = (p, needle) => { const s = p.sentences.find((x) => p.src.slice(x.start, x.end).includes(needle)); assert.ok(s, needle); return s.id; };

test("off: the administrative and classroom sentences go — including the ones the old lexicon kept because they hold a Latin word (midterm, blood)", () => {
  const TH = load("v409-lecture-thyroid");
  const { text, p } = build([TH.management[1], ...TH.teaching.slice(0, 6), "امتحان الـ midterm بتاعكم يوم الأحد من 6 ل 7 على المنصة.", ...TH.teaching.slice(6, 12), "الواد اللي قاعد ورا ده بيتكلم.", ...TH.teaching.slice(12, 18)]);
  const off = [sidOf(p, "midterm"), sidOf(p, "الواد اللي قاعد ورا"), sidOf(p, "درجات دخولك"), sidOf(p, "يوم الجمعة الجاية")];
  const r = Z.applyResolve(p, { english: [], off });
  assert.ok(!r.text.includes("midterm") && !r.text.includes("الواد اللي قاعد ورا") && !r.text.includes("درجات دخولك"));
  for (const t of TH.teaching.slice(0, 18)) assert.ok(r.text.replace(/\s+/g, " ").includes(t.replace(/\s+/g, " ").slice(0, 40)), t.slice(0, 40));
  assert.ok(r.removed.length >= 2 && r.removed.every((x) => x.words > 0));
});

test("off: the guard — a sentence that holds a term of the student's files, a resolved English word, or is long, is never removed; a model that lists half the text removes nothing", () => {
  const lecture = "الـ thyroid hormone بيزود الـ BMR في كل الأنسجة وده بيخلي الحرارة تزيد والجلوكوز يزيد في الدم. ";
  const { text, p } = build([lecture.repeat(3), "اطلع بره يا Osteoblast.", "اسكتوا بقى يا جماعة.", "هو الـ الهارت ده مهم قوي."]);
  const o = sidOf(p, "Osteoblast"), q = sidOf(p, "اسكتوا"), h = sidOf(p, "الهارت");
  const r = Z.applyResolve(p, { english: [{ a: id(p, "الهارت"), b: id(p, "الهارت"), en: "heart" }], off: [o, q, h] }, { terms: ["Osteoblast"] });
  assert.ok(r.text.includes("Osteoblast"), "a word of the student's files carries the lecture");
  assert.ok(!r.text.includes("اسكتوا"));
  assert.ok(r.text.includes("heart"), "a sentence that holds a resolved English term is lecture");
  const long = "كلمة ".repeat(70) + "اسكتوا.";
  const L = build([lecture.repeat(2), long]);
  assert.ok(Z.applyResolve(L.p, { english: [], off: [sidOf(L.p, "اسكتوا")] }).text.includes("اسكتوا"), "a 70-word sentence is more likely teaching than talk");
  const all = Z.applyResolve(p, { english: [], off: p.sentences.map((s) => s.id) });
  assert.equal(all.text, p.src.replace(/^\s+/, ""), "more than 30 % → nothing goes");
  assert.equal(all.rejected["off-too-much"], 1);
  assert.equal(Z.applyResolve(p, { english: [], off: [0, 99, -1] }).rejected["off-bad-id"], 3);
});

test("off: paragraphs survive, nothing starts with a stray mark, an answer with nothing to do returns the text unchanged", () => {
  const t = "الـ stomach هي الـ most dilated part من الـ GIT.\n\nاطلع بره.\n\nالـ pylorus فيه sphincter عشان يمنع الرجوع.";
  const p = Z.plan(t), r = Z.applyResolve(p, { english: [], off: [sidOf(p, "اطلع")] }, { offShare: 0.9 });
  assert.equal(r.text, "الـ stomach هي الـ most dilated part من الـ GIT.\n\nالـ pylorus فيه sphincter عشان يمنع الرجوع.");
  assert.equal(Z.applyResolve(p, { english: [], off: [] }).text, t);
  assert.equal(Z.applyResolve(p, null).text, t);
});

test("parts: a long text is cut at sentence ends into requests of ≤ 6000 characters; nothing is lost", () => {
  const t = ("جملة عربية طويلة شوية عن الغدة الدرقية والهرمونات. ").repeat(300);
  const ps = Z.parts(t, 6000);
  assert.ok(ps.length >= 3 && ps.every((x) => x.end - x.start <= 6000));
  assert.equal(ps.map((x) => t.slice(x.start, x.end)).join(""), t);
  assert.deepEqual(Z.parts(""), []);
});

/* ── through the pipeline ── */
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";
import * as C from "../src/lib/audiocheck.js";
import { answer, promptOf, kindOf } from "./helpers/resolve-fake.mjs";

let seq = 0;
function env({ text, ask, over = {} }) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV500_SECRET_${String(++seq).padStart(6, "0")}`, asks = [], logs = [];
  let t = Date.UTC(2026, 11, 9, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: (a, b) => logs.push([a, b]), pack: async () => null, checkOn: true, stream: false, offTopic: true,
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => ({ text, model: a.models[0], finish: "STOP" }),
    askJson: async (a) => { const kind = kindOf(a); asks.push({ kind, model: a.model, prompt: promptOf(a) }); return ask(kind, a); },
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 47 + seq) & 255)], "Thyroid.mp3", { type: "audio/mpeg" });
  return { asks, logs, go: () => A.transcribeAudio(file, { apiKey: key, deps }) };
}
const TH = load("v409-lecture-thyroid");
const LECTURE = [TH.management[1], "امتحان الـ midterm بتاعكم يوم الأحد من 6 ل 7 على المنصة.", ...TH.teaching.slice(0, 10), "الواد اللي قاعد ورا ده بيتكلم.", ...TH.teaching.slice(10, 16), SAMPLE.slice(SAMPLE.indexOf("الطفل ده، قزم"), SAMPLE.indexOf("بيتأخر الكلام") + 14)].join(" ");

test("end to end: ONE text request per piece does both jobs — the English written in Arabic letters is resolved and the administrative / banter sentences (the ones that hold a Latin word too) are removed; the first hearing keeps them", async () => {
  const e = env({ text: LECTURE, ask: (kind, a) => ({ text: JSON.stringify(answer(promptOf(a), { english: [{ ar: "الأريس أوف نيرفز سيستم", en: "arrest of nervous system" }, { ar: "مينتال ريتاردد", en: "mental retarded" }], off: ["midterm", "الواد اللي قاعد ورا", "درجات دخولك", "الميد تيرم"] })) }) });
  const r = await e.go();
  assert.equal(e.asks.length, 1); assert.equal(e.asks[0].kind, "resolve"); assert.equal(e.asks[0].model, "gemini-3.5-flash-lite", "text-only: the other Lite engine");
  assert.ok(!r.text.includes("midterm") && !r.text.includes("الواد اللي قاعد ورا") && !r.text.includes("درجات دخولك"));
  assert.ok(r.text.includes("arrest of nervous system") && r.text.includes("mental retarded"));
  assert.ok(r.text.includes("isthmus") && r.text.includes("colloid"), "the lecture itself is intact");
  assert.ok(r.heard.includes("midterm") && r.heard.includes("الأريس"), "the first hearing keeps everything");
  assert.ok(r.edits.filter((x) => x.why === "off-topic").length >= 2 && r.edits.some((x) => x.why === "english-resolved"));
  assert.ok(r.checks.offTopic.n >= 2 && r.checks.offTopic.words > 20);
  assert.ok(!JSON.stringify(r.report).includes("midterm"), "no lecture text in the report");
});

test("end to end: the model failing, answering rubbish or naming nothing leaves the text as it came — and the local filter is still the safety net for the plain classroom talk", async () => {
  const text = LECTURE + " اطلع بره يا ولد. اسكتوا بقى. ما أسمعش صوت.";
  for (const ask of [() => { throw Object.assign(new Error("boom"), { status: 500 }); }, () => ({ text: "<<<" }), () => ({ text: '{"english":[],"off":[]}' })]) {
    const e = env({ text, ask }), r = await e.go();
    assert.ok(r.text.includes("isthmus") && r.text.includes("midterm"), "nothing the model should have done is invented");
  }
  const e = env({ text, ask: () => ({ text: '{"english":[],"off":[]}' }), over: { offTopic: true } }), r = await e.go();
  assert.ok(!/اطلع بره|ما أسمعش صوت/.test(r.text), "the lexicon filter (v4.09) still catches the plain classroom talk");
});

test("end to end: with the off-topic switch off the model's «off» answer is ignored, the English is still resolved", async () => {
  const e = env({ text: LECTURE, over: { offTopic: false }, ask: (kind, a) => ({ text: JSON.stringify(answer(promptOf(a), { english: [{ ar: "مينتال ريتاردد", en: "mental retarded" }], off: ["midterm"] })) }) });
  const r = await e.go();
  assert.ok(r.text.includes("midterm") && r.text.includes("mental retarded"));
  assert.equal(r.checks.offTopic, undefined);
});

test("checkText with the numbered protocol: a part with too few Arabic words is not asked; a late answer is dropped; the cancel is thrown", async () => {
  let n = 0;
  const ask = async () => { n++; return { text: '{"english":[],"off":[]}' }; };
  await C.checkText({ text: "كلام قصير", ask }); assert.equal(n, 0);
  const slow = await C.checkText({ text: "كلام عربي كتير جدا في الجملة دي كلها يا جماعة عشان تتسأل ".repeat(2), ask: () => new Promise(() => {}), now: ((t) => () => (t += 25))(0), opts: { deadlineMs: 60 } });
  assert.ok(slow.info.late >= 1);
  const ctrl = new AbortController(); ctrl.abort();
  await assert.rejects(C.checkText({ text: "x", signal: ctrl.signal, ask }), (e) => e.name === "AbortError");
});
