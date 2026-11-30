/* v3.86 · the app decides what the material NEEDS (explain / solve / puzzle / review / summary), the student sees the choice and can change it,
   and can read (and correct) the transcript itself before anything is explained. Examples are from different genres and disciplines. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFetch, script, reset, log } from "./mockfetch.mjs";
import * as R from "../src/lib/router.js";
import { ALLOWED_MODELS } from "../src/lib/models.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import * as I from "../src/lib/intent.js";
import * as P from "../src/lib/prompts.js";
import * as SH from "../src/lib/studyhygiene.js";
import { estimateTokens } from "../src/lib/router.js";
import { createAnalysis } from "../src/lib/analysis.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const rep = (s, n) => Array.from({ length: n }, () => s).join("\n");
installFetch();

const SAMPLES = {
  explain: [
    rep("اليوم هنتكلم عن الدورة الدموية. تعريف الضغط هو القوة اللي بيضغط بيها الدم على جدار الشريان، يعني لما القلب ينقبض الضغط بيعلى. السبب إن الشريان بيضيق، مثال: الشريان التاجي. الآلية بتبدأ من البطين.", 6),
    rep("Today we will learn how the kidney filters blood. The glomerulus is defined as a tuft of capillaries. For example, when pressure rises the filtration rate rises, because the afferent arteriole dilates. In other words, the mechanism depends on pressure.", 6),
    rep("هنتعلم النهارده مراحل الشفاء من الجرح. التعريف: الالتهام هو مرحلة. أنواع الالتئام ثلاثة. السبب إن الخلايا بتتكاثر، يعني عشان كده الجرح بيقفل. مثال على كده الجرح السطحي.", 6),
  ],
  solve: [
    "1. Which of the following is the best initial action for a client with chest pain?\nA) Obtain a 12-lead ECG\nB) Give a laxative\nC) Offer a snack\nD) Ask the family to leave\n2. Which of the following medications is contraindicated in pregnancy?\nA) Warfarin\nB) Folic acid\nC) Iron\nD) Calcium\n3. What is the next step after the airway is secured?\nA) Breathing\nB) Discharge\nC) Billing\nD) Nothing\nthe correct answer is A for the first question",
    "السؤال الأول: احسب جرعة الدواء لو الطفل وزنه ١٢ كيلو والجرعة ٥ مللي لكل كيلو. السؤال الثاني: احسب سرعة التنقيط. الإجابة الصحيحة للسؤال الأول ستين مللي. السؤال الثالث: احسب كمية السوائل. السؤال الرابع: احسب النسبة.",
    "Solve for x: 3x + 5 = 20. Calculate the area of a circle with radius 4. Find the value of y when x = 2 in y = 2x + 1. Question number one is solve for x. question number two is calculate the area. The answer is 5.",
  ],
  puzzle: [
    "Here is a riddle for you. Three boxes are labelled apples, oranges and mixed, but every label is wrong. Can you figure out how to fix all labels by picking only one fruit? It is a classic logic problem and a real brain teaser.",
    "لغز النهارده: فيه ثلاثة أشخاص واحد منهم بيكذب دايماً وواحد صادق. مين السارق؟ خمن قبل ما أقولك الحل. ده لغز منطقي صعب وفزورة قديمة.",
    "This is a knights and knaves puzzle: a knight always tells the truth and a knave is a liar. Can you solve it? What am I thinking of? A puzzle to challenge you, who is the thief?",
  ],
  review: [
    "Abstract. Background: hypertension remains common. Methods: a randomized controlled trial with a sample size of 400 participants. Results: the treatment group improved (p < 0.05, 95% confidence interval 1.2 to 3.4). Conclusions: the drug works. References: Smith et al. doi 10.1000/xyz. In this paper the authors report a cohort.",
    "في هذا الكتاب يناقش المؤلف فكرة العلاقة بين النوم والذاكرة. الفصل الثالث يعرض الدراسة والعينة والمنهجية. الباحث يقول إن النتائج واضحة. ملخص كتاب مهم. المؤلف يرى أن الاستنتاج النهائي مرتبط بالنتائج والمنهجية.",
    "Book review. The author argues that sleep shapes memory. In this book, chapter 3 presents a meta-analysis; chapter 5 the methods and results. The author claims the conclusion holds. In this chapter the sample size is small and the results are mixed.",
  ],
  summary: [
    "Welcome back to my channel! In this video I show my morning routine and what I ate this week. Don't forget to subscribe and hit the bell, thanks for watching, see you next time, like and share, my channel needs your support.",
    "ضيفنا النهارده في الحلقة بيحكي عن رحلته. اشتركوا في قناتنا واعملوا لايك. في الفيديو ده هنتكلم مع ضيفنا عن حياته. شكرا لمشاهدتكم وحلقة النهارده كانت ممتعة واشتركوا في القناة.",
    "Interview with the mayor. Thanks for watching, subscribe to our channel for more news, welcome back to the show. In this video our guest talks about the city budget. Hit the bell, like and share, thanks for watching.",
  ],
};

test("1 · local intent reads the GENRE (not the subject): every genre is recognised in several languages and disciplines", () => {
  for (const [want, list] of Object.entries(SAMPLES)) for (const [i, t] of list.entries()) {
    const r = I.localIntent(t);
    assert.equal(r.id, want, `${want}#${i} → ${r.id} ${JSON.stringify(r.scores)}`);
  }
});

test("2 · when nothing is clear the local step says so (low confidence), never a confident guess", () => {
  for (const t of ["", "ok", "hello there", "نص قصير جدا"]) assert.ok(I.localIntent(t).confidence < I.SURE, t);
  const vague = "The thing is that there are many things to say about it and people have different views on how it should be done in practice over the years in many places.";
  const r = I.localIntent(vague); assert.ok(r.confidence < I.SURE, JSON.stringify(r));
  assert.equal(I.textOfItems([{ t: "text", text: "a" }, { t: "image", url: "x" }, { t: "pdf", ptext: "b" }]), "a\n\nb");
});

test("3 · detectIntent: free first; the AI only when unsure; it can never fail the student (invalid JSON, error → local answer)", async () => {
  let calls = 0, sent = null;
  const mk = (reply) => ({ lists: () => ({ fast: ["gemini-3.8-flash"], pro: [] }), log: () => {}, run: async (a) => { calls++; sent = a; if (reply instanceof Error) throw reply; return { text: reply }; } });
  const sure = await I.detectIntent([{ t: "text", text: SAMPLES.solve[0] }], { apiKey: "AIzaK", deps: mk("{}") });
  assert.equal(sure.id, "solve"); assert.equal(sure.by, "local"); assert.equal(calls, 0, "no request when the free step is sure");
  const vague = "The thing is that there are many things to say about it and people have different views on how it should be done in practice over the years in many places.";
  const ai = await I.detectIntent([{ t: "text", text: vague }], { apiKey: "AIzaK", deps: mk('```json\n{"intent":"summary","confidence":0.8,"reason_ar":"كلام عام"}\n```') });
  assert.deepEqual([ai.id, ai.by, ai.reason], ["summary", "ai", "كلام عام"]); assert.equal(calls, 1);
  assert.equal(sent.task, "topics:intent"); assert.ok(sent.parts[0].text.length <= 5300); assert.equal(sent.system, I.INTENT_SYSTEM);
  for (const bad of ['{"intent":"cook","confidence":1}', "not json", '{"intent":"solve","confidence":0.1}', new Error("503")]) {
    const r = await I.detectIntent([{ t: "text", text: vague }], { apiKey: "AIzaK", deps: mk(bad) });
    assert.equal(r.by, "local", String(bad));
  }
  assert.equal(await I.detectIntent([], { apiKey: "AIzaK", deps: mk("{}") }), null);
  const noKey = await I.detectIntent([{ t: "text", text: vague }], { deps: mk("{}") }); assert.equal(noKey.by, "local");
  await assert.rejects(I.detectIntent([{ t: "text", text: vague }], { apiKey: "AIzaK", deps: mk(Object.assign(new Error("abort"), { name: "AbortError" })) }), { name: "AbortError" });
});

test("4 · the AI only sees a bounded sample (start, middle, end) of a long transcript", () => {
  const long = Array.from({ length: 4000 }, (_, i) => `w${i}`).join(" ");
  const s = I.sampleForIntent(long);
  assert.ok(s.length <= 5300 && s.includes("w0 ") && s.includes("w3999") && s.includes("[…]"));
  assert.equal(I.sampleForIntent("short"), "short");
  assert.equal(I.parseIntentJson('{"intent":"puzzle","confidence":"x"}').confidence, 0.6);
});

test("5 · every intent has its own prompt: same closed world and format, own task and headings; riddle and summary carry no traps part", () => {
  const args = { profile: null, history: [], extra: "", chips: [], words: 700 };
  const want = { solve: ["## 🧾 المطلوب", "## ✅ الحل خطوة بخطوة", "## 🔍 تأكد من الإجابة", "**س<number>**"], puzzle: ["## 🧩 اللغز بصيغة واضحة", "## 🧠 نفكّر خطوة خطوة", "## 🔍 اختبار الحل"], review: ["## 📖 بيتكلم عن إيه؟", "## 🔬 الأدلة والمنهج", "## ⚖️ تقييم نقدي"], summary: ["## 🎯 الفكرة في جملتين", "## 🧩 أهم النقاط"] };
  for (const [id, heads] of Object.entries(want)) {
    const p = P.buildIntentPrompt(id, args).system;
    for (const h of heads) assert.ok(p.includes(h), `${id}: ${h}`);
    assert.ok(p.includes("===EXPLANATION===") && p.includes("===TRICKS==="));
    assert.match(p, /CLOSED WORLD: work ONLY from the material/); assert.match(p, /drop the speaker's asides/); assert.match(p, /No persona: begin with the content/);
    assert.ok(!p.includes("YOU WRITE THE WHOLE LESSON") && !p.includes("STUDY BAR"), `${id}: it is not the lecture prompt`);
    assert.ok(estimateTokens(p, [{ text: "" }], 0) < 2600, `${id} stays compact`);
  }
  assert.match(P.buildIntentPrompt("puzzle", args).system, /leave this part empty/); assert.match(P.buildIntentPrompt("summary", args).system, /Do not teach it/);
  assert.match(P.buildIntentPrompt("review", args).system, /ONLY what the material shows/);
  assert.throws(() => P.buildIntentPrompt("cook", args), /unknown intent/);
});

test("6 · createAnalysis with an intent sends ONE request with that prompt (never the lecture lessons), and a «✅ الحل» section is not squeezed as a cheat sheet", async () => {
  reset(); R.__resetRouter(); window.localStorage.clear(); setExtKeys({}); setEnginePrefs({ mode: "auto" });
  const bullets = Array.from({ length: 30 }, (_, i) => `- **س${i + 1}** الحل رقم ${i + 1} بخطوات مختلفة ${i * 13}`).join("\n");
  const reply = `===EXPLANATION===\n## 🧾 المطلوب\n- المطلوب حل 30 سؤال.\n## ✅ الحل خطوة بخطوة\n${bullets}\n===TRICKS===\n- **فخ:** مثال.`;
  for (const m of ALLOWED_MODELS) script(`gemini:${m}`, { ok: reply });
  const out = await new Promise((resolve, reject) => {
    const o = { reason: null, tricks: null }, t = setTimeout(() => reject(new Error("timed out")), 8000);
    createAnalysis({ kind: "lesson", intent: "solve", history: [], doc: { kind: "text", name: "quiz.txt", text: SAMPLES.solve[0] }, extra: "", chips: [], apiKey: "AIzaINTENT00000001", modeId: "balanced", withWords: false, profile: { discipline: "nursing", country: "US" },
      onUpdate: (n, d, meta) => { if (n === "reason" && d && d.explanation && meta && meta.final) { o.reason = d.explanation; o.tricks = d.tricks; } },
      onTrust: () => {}, onNotice: () => {}, onDone: (n) => { if (n === "reason") { clearTimeout(t); resolve(o); } }, onError: (n, e) => { clearTimeout(t); reject(new Error(`${n}: ${e && e.message}`)); } }).start();
  });
  const reqs = log.filter((l) => l.lane !== "list" && l.body && l.body.contents);
  const systems = reqs.map((l) => JSON.stringify(l.body.systemInstruction || l.body.system_instruction || ""));
  assert.ok(systems.some((s) => s.includes("QUESTIONS, EXERCISES, CASES OR CALCULATIONS")), "the solve prompt was sent");
  assert.ok(!systems.some((s) => s.includes("YOU WRITE THE WHOLE LESSON")), "never the lecture prompt");
  assert.equal(out.reason.split("\n").filter((l) => l.startsWith("- **س")).length, 30, "all 30 solutions kept (the cheat-sheet cap does not apply to a solution)");
  assert.equal(SH.tidyStudy("## ✅ الحل\n" + bullets, { final: true, must: false }).split("\n").filter((l) => l.startsWith("- ")).length, 30);
  assert.ok(SH.tidyStudy("## ✅ لازم تحفظ\n" + bullets, { final: true }).split("\n").filter((l) => l.startsWith("- ")).length <= SH.MUST_HARD_CAP, "the lecture cheat sheet keeps its cap");
});

test("7 · the student sees the choice, can change it, can read/copy/correct the transcript before analysing", () => {
  const ed = read("src", "screens", "Editor.jsx"), pick = read("src", "components", "IntentPicker.jsx"), sb = read("src", "components", "SourceBox.jsx");
  assert.match(ed, /import IntentPicker from "\.\.\/components\/IntentPicker\.jsx"/);
  assert.match(ed, /<IntentPicker intent=\{intent\} onPick=\{pickIntent\} \/>/);
  assert.match(ed, /createAnalysis\(\{\s*\n\s*kind, intent: isLesson && intent \? intent\.id : undefined/);
  assert.match(ed, /userIntent\.current = id/); assert.match(ed, /local\.confidence >= SURE/); assert.match(ed, /onEditItem=\{editItem\}/);
  assert.match(ed, /INTENTS\[intent\.id\]\.verb/);
  for (const id of I.INTENT_IDS) assert.ok(I.INTENTS[id].label && I.INTENTS[id].verb && I.INTENTS[id].hint, id);
  assert.match(pick, /الذكاء الاصطناعي شايف إن المحتوى ده محتاج/); assert.match(pick, /INTENT_IDS\.map/); assert.match(pick, /aria-pressed/);
  assert.match(sb, /function TranscriptView/); assert.match(sb, /اقرأ التفريغ/); assert.match(sb, /انسخ التفريغ/); assert.match(sb, /عدّل التفريغ/); assert.match(sb, /احفظ التعديل/);
  assert.match(sb, /it\.t === "text" && \(it\.audio \|\| it\.video\) && <TranscriptView/);
});
