/* v3.84.5 · the architecture clean-up of the screen layer: five recurring cosmetic faults, each fixed at its root
   1  the footer said «v3.77» for 7 releases → the version is injected from package.json at build time
   2  «كل اختيار لوحده» showed the model's retyped option (units dropped, doses changed) → the source's literal text (stem-split.js)
   3  Arabic lines with English terms / units flipped brackets and pushed words to the far left; wrapped steps split → bdi isolation + whole list items
   4  the library card was titled by the «MCQ … what the examiner wants» line, and showed «0 كلمة» → titled by the subject (exam_topic), the empty badge is hidden
   5  Arabic ECG terms drifted («كيو-آر-إس», «موجة بي») → deterministic English symbols, lesson temperature 0.2 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { layout } from "../src/lib/emphasis.js";
import { optionTexts, splitStemAndOptions } from "../src/lib/stem-split.js";
import { hydrateOptions, composeLesson, postCheck } from "../src/lib/one-call-check.js";
import { parseBlocks, closeBrackets, normalizeItem } from "../src/lib/blocks.js";
import { cardTitle, examTopicOf, stripGeneric, titleFrom } from "../src/lib/cardtitle.js";
import { normalizeEcgTerms, fixBadForms } from "../src/lib/nursing-dict.js";
import { tempFor } from "../src/lib/gemini.js";
import { APP_VERSION, versionLabel } from "../src/lib/version.js";
import { FIELDS, lintBody, makeSchema } from "../src/lib/one-call.js";
import cfg from "../vite.config.js";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pkg = JSON.parse(read("package.json"));

/* ═════════ 1 · the version is injected, never typed ═════════ */
test("1a · vite.config.js defines __APP_VERSION__ from package.json (3.84.5)", () => {
  assert.match(pkg.version, /^3\.84\.\d+$/);
  assert.equal(cfg.define.__APP_VERSION__, JSON.stringify(pkg.version));
  assert.match(read("vite.config.js"), /__APP_VERSION__:\s*JSON\.stringify\(pkg\.version\)/);
});
test("1b · the footer reads the injected version; no hand-typed «v3.77» is left", () => {
  const app = read("src/App.jsx");
  assert.ok(!/v3\.77/.test(app) && /versionLabel\(\)/.test(app));
  assert.equal(APP_VERSION, "dev");                                  // outside Vite the constant does not exist: a safe default, no ReferenceError
  assert.equal(versionLabel("3.84.5"), "v3.84.5");
  assert.equal(versionLabel("dev"), "dev");
});
test("1c · package-lock follows package.json", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, pkg.version); assert.equal(lock.packages[""].version, pkg.version);
});

/* ═════════ 2 · option hydration ═════════ */
const SOURCE = "A 24-year-old with type 1 diabetes presents with vomiting. Glucose 540 mg/dL, chloride 93 mEq/L.\nWhich is the most appropriate next step?\nA) 3% hypertonic sodium chloride 100 mL bolus\nB) sodium bicarbonate 100 mEq IV push\nC) Normal saline 1 L/hr, then insulin 0.1 units/kg/hr\n   once potassium is confirmed\nD) potassium chloride 40 mEq in 1 L";
const RETYPED = "- **A) 3% hypertonic sodium chloride** — محلول مركّز، خطأ لأنه يرفع الصوديوم بسرعة.\n- **B) sodium bicarbonate** — غير مناسب هنا.\n> a retyped English rationale\n- **C) Normal saline 1 L/hr, then insulin 0.1 unit/kg** — الصح.\n- **D) potassium chloride 40** — بعد تأكيد البوتاسيوم.";

test("2a · optionTexts returns the literal text: wrapped lines joined by one space, units kept", () => {
  const o = optionTexts(SOURCE);
  assert.deepEqual(Object.keys(o), ["A", "B", "C", "D"]);
  assert.equal(o.A, "3% hypertonic sodium chloride 100 mL bolus");
  assert.equal(o.C, "Normal saline 1 L/hr, then insulin 0.1 units/kg/hr once potassium is confirmed");
  assert.equal(o.D, "potassium chloride 40 mEq in 1 L");
  assert.deepEqual(optionTexts("Q? A) 20 mL B) 30 mL C) 5 mg"), { A: "20 mL", B: "30 mL", C: "5 mg" });   // a one-line list
  assert.deepEqual(optionTexts("A. The patient was admitted."), {});                                         // not an option block
});
test("2b · hydrateOptions puts the source's text inside the bold; the verdict, the Arabic reason and the quote stay the model's", () => {
  const h = hydrateOptions(RETYPED, SOURCE).split("\n");
  assert.equal(h[0], "- **A) 3% hypertonic sodium chloride 100 mL bolus** — محلول مركّز، خطأ لأنه يرفع الصوديوم بسرعة.");   // «mL bolus» is back
  assert.match(h[1], /^- \*\*B\) sodium bicarbonate 100 mEq IV push\*\* — غير مناسب هنا\.$/);                              // «100 mEq IV push»
  assert.equal(h[2], "> a retyped English rationale");
  assert.match(h[3], /\*\*C\) Normal saline 1 L\/hr, then insulin 0\.1 units\/kg\/hr once potassium is confirmed\*\*/);       // the dose is the printed one
  assert.match(h[4], /\*\*D\) potassium chloride 40 mEq in 1 L\*\* — بعد تأكيد البوتاسيوم/);
});
test("2c · nothing is invented: no options in the source, or a letter the source does not have, stays as written", () => {
  assert.equal(hydrateOptions(RETYPED, "Explain the role of insulin."), RETYPED);
  const two = "Q?\nA) alpha 5 mL\nB) beta 6 mL";
  assert.equal(hydrateOptions("- **E) gamma** — x", two), "- **E) gamma** — x");
  assert.equal(hydrateOptions("", SOURCE), "");
});
test("2d · composeLesson shows the literal options, with the ✅ / ❌ marks put by code", () => {
  const out = Object.fromEntries(FIELDS.map((k) => [k, ""]));
  Object.assign(out, { answer_letter: "C", short_rationale: "Fluids first, then insulin.", why_ar: "السوائل أولًا ثم الإنسولين.", options: RETYPED });
  const H = { ask: "## 🎯 ask", decode: "## 🔤 decode", basics: "## 📚 basics", steps: "## 🧠 steps", options: "## 🔍 كل اختيار لوحده", answer: "## ✅ answer", vary: "## 🔁 vary", memo: "## 🗣️ memo" };
  const { explanation } = composeLesson(out, H, { tier: "medium", stem: SOURCE });
  assert.match(explanation, /\*\*A\) 3% hypertonic sodium chloride 100 mL bolus\*\* ❌/);
  assert.match(explanation, /\*\*C\) Normal saline 1 L\/hr, then insulin 0\.1 units\/kg\/hr once potassium is confirmed\*\* ✅/);
  assert.ok(!/0\.1 unit\/kg\*\*/.test(explanation));                                                        // the model's changed dose is gone
  assert.equal(splitStemAndOptions(SOURCE).hasOptions, true);
});

/* ═════════ 3 · BiDi isolation + whole list items ═════════ */
const runs = (t) => layout(t).filter((n) => n.run).map((n) => n.parts.map((p) => p.text).join(""));
test("3a · English terms, medical terms and numbers with units are ONE ltr island each", () => {
  assert.deepEqual(runs("حالة (Autonomic dysreflexia) خطيرة"), ["Autonomic dysreflexia"]);
  assert.deepEqual(runs("الحرارة 38.5 °C مرتفعة"), ["38.5 °C"]);                          // was «38.5» + «C»
  assert.deepEqual(runs("قيمة 5 μg/kg/min للمريض"), ["5 μg/kg/min"]);                     // was «5» + «g/kg/min»
  assert.deepEqual(runs("ارتفاع ST elevation في V2–V4"), ["ST elevation", "V2–V4"]);      // the range stays together
  assert.deepEqual(runs("الـ α-blocker و β-blocker"), ["α-blocker", "β-blocker"]);
  assert.deepEqual(runs("اعطه 100 mL ثم 1 L/hr"), ["100 mL", "1 L/hr"]);
});
test("3b · the island is a <bdi dir=\"ltr\"> and the CSS isolates it", () => {
  assert.match(read("src/components/rich.jsx"), /<bdi key=\{i\} dir="ltr" className="en">/);
  const css = read("src/styles.css");
  assert.match(css, /bdi\[dir="ltr"\][^{]*\{[^}]*unicode-bidi:\s*isolate/);
  assert.match(css, /bdi\[dir="rtl"\]\s*\{[^}]*unicode-bidi:\s*isolate/);
});
test("3c · closeBrackets / normalizeItem: an opened bracket is closed, a list marker is not touched, a break becomes ONE space", () => {
  assert.equal(closeBrackets("اعطه الدواء (الجرعة 5 mg"), "اعطه الدواء (الجرعة 5 mg)");
  assert.equal(closeBrackets("a [b (c"), "a [b (c)]");
  assert.equal(closeBrackets("A) text and 1) text"), "A) text and 1) text");
  assert.equal(closeBrackets("(complete) «done»"), "(complete) «done»");
  assert.equal(normalizeItem("افحص الجلد\n   ثم  سجّل (الوقت\n"), "افحص الجلد ثم سجّل (الوقت)");
});
test("3d · a numbered step wrapped over lines stays ONE step; a blank line, a new number or a heading ends it", () => {
  const b = parseBlocks("## 🧠 نفكّر خطوة خطوة\n1. افحص المريض اولا\nثم راقب العلامات الحيوية\nوسجلها\n2. ابدأ السوائل\n\nفقرة منفصلة\n3. الخطوة الأخيرة");
  assert.deepEqual(b.map((x) => x.t), ["h", "num", "num", "p", "num"]);
  assert.equal(b[1].s, "افحص المريض اولا ثم راقب العلامات الحيوية وسجلها");
  assert.equal(b[3].s, "فقرة منفصلة");
});
test("3e · a bullet with an open bracket takes its continuation; a complete bullet does not; unclosed brackets are closed in every item", () => {
  const b = parseBlocks("- **Dysreflexia** (ارتفاع ضغط مفاجئ\nمع صداع) خطر\n- نقطة كاملة\nسطر عادي\n1. خطوة (غير مكتملة");
  assert.deepEqual(b.map((x) => x.t), ["li", "li", "p", "num"]);
  assert.equal(b[0].s, "**Dysreflexia** (ارتفاع ضغط مفاجئ مع صداع) خطر");
  assert.equal(b[3].s, "خطوة (غير مكتملة)");
  assert.equal(parseBlocks("- **A) x** ✅ — y")[0].v, "ok");
  assert.equal(parseBlocks("- **B) x** ❌ — y")[0].v, "no");
});

/* ═════════ 4 · card titles ═════════ */
const EXPL_AR = "## 🎯 السؤال بيسأل عن إيه؟\n- **MCQ** — سؤال اختيار من متعدد بيسأل عن أولى خطوة، and what the examiner wants.\n- **Diabetic ketoacidosis** — الحماض الكيتوني السكري\n\n## 🔤 فكّ السؤال بالإنجليزي\n- x";
test("4a · examTopicOf takes the subject bullet (the 2nd), never the type / goal bullet", () => {
  assert.equal(examTopicOf(EXPL_AR), "Diabetic ketoacidosis — الحماض الكيتوني السكري");
  assert.equal(examTopicOf("## 🎯 What is the question asking?\n- MCQ — what the examiner wants\n- Heparin-induced thrombocytopenia\n## x"), "Heparin-induced thrombocytopenia");
  assert.equal(examTopicOf("## 🎯 السؤال بيسأل عن إيه؟\n- نقطة واحدة فقط"), "");                       // one bullet = the goal only: no invented topic
  assert.equal(examTopicOf("بدون عناوين"), "");
});
test("4b · stripGeneric cuts «MCQ», «Multiple choice question», «and what the examiner wants» and the template labels", () => {
  assert.equal(stripGeneric("MCQ — Heparin-induced thrombocytopenia"), "Heparin-induced thrombocytopenia");
  assert.equal(stripGeneric("Multiple choice question about sepsis"), "about sepsis");
  assert.equal(stripGeneric("Pharmacology and what the examiner wants"), "Pharmacology");
  assert.equal(stripGeneric("**Exam topic category:** Cardiology"), "Cardiology");
  assert.equal(stripGeneric("Question type and goal: MCQ"), "");
  assert.equal(stripGeneric("Warfarin reversal (MCQ)"), "Warfarin reversal");
});
test("4c · cardTitle: an auto title becomes the subject; a typed title is never touched; the fallback is the cleaned old title", () => {
  const auto = { kind: "question", title: "MCQ — سؤال اختيار من متعدد بيسأل عن أولى خطوة, and what the examiner wants.", explanation: EXPL_AR, original_question_text: "" };
  assert.equal(cardTitle(auto), "Diabetic ketoacidosis — الحماض الكيتوني السكري");
  assert.equal(cardTitle({ ...auto, exam_topic: "DKA management" }), "DKA management");              // the saved field wins
  assert.equal(cardTitle({ ...auto, title: "سؤال السكر بتاعي", titleAuto: false }), "سؤال السكر بتاعي");
  assert.equal(cardTitle({ kind: "question", title: "MCQ — Heparin dosing", explanation: "" }), "Heparin dosing");
  assert.equal(cardTitle({ kind: "lesson", title: "شرح القلب" }), "شرح القلب");
  const stem = "A nurse is caring for a client with heart failure";
  assert.equal(cardTitle({ kind: "question", title: titleFrom(stem), original_question_text: stem, explanation: "" }), stem);   // a good stem title is kept
});
test("4d · the «0 كلمة» badge is hidden and the card uses cardTitle", () => {
  const home = read("src/screens/Home.jsx");
  assert.match(home, /\{n > 0 && <span className="pill pill-violet"[^>]*>\{n\} كلمة<\/span>\}/);
  assert.match(home, /<h3 dir="auto">\{cardTitle\(q\)\}<\/h3>/);
});

/* ═════════ 5 · Arabic stability ═════════ */
test("5a · the lesson call writes at temperature 0.2 (a 2.x model); Gemini 3 / the one-call request still carry no sampling parameter", () => {
  assert.equal(tempFor("lesson"), 0.2); assert.equal(tempFor("lesson-main"), 0.2); assert.equal(tempFor("solve"), 0.2);
  assert.equal(tempFor("words"), 0.1);
  const schema = makeSchema();
  assert.throws(() => lintBody("gemini-3-flash-lite", { contents: [{ role: "user", parts: [{ text: "x" }] }], systemInstruction: { parts: [{ text: "s" }] }, generationConfig: { temperature: 0.2, maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: "medium" } } }), /banned field generationConfig\.temperature/);
  assert.ok(!/temperature/.test(JSON.stringify(schema)));
});
test("5b · normalizeEcgTerms: Arabic-letter ECG symbols become the English symbol", () => {
  assert.equal(normalizeEcgTerms("مركب كيو-آر-إس واسع"), "مركب QRS واسع");
  assert.equal(normalizeEcgTerms("كيو آر إس"), "QRS");
  assert.equal(normalizeEcgTerms("ظهرت موجة بي قبل كل مركب"), "ظهرت P wave قبل كل مركب");
  assert.equal(normalizeEcgTerms("موجات تي عالية ومدببة"), "T waves عالية ومدببة");
  assert.equal(normalizeEcgTerms("وموجة تي معكوسة"), "و T wave معكوسة");
  assert.equal(normalizeEcgTerms("فترة كيو تي طويلة وارتفاع إس تي"), "فترة QT طويلة وارتفاع ST");
  assert.equal(normalizeEcgTerms("فترة بي آر قصيرة"), "فترة PR قصيرة");
});
test("5c · ordinary Arabic is not touched (no false positives) and the repair is idempotent", () => {
  for (const t of ["موجة حرارة شديدة", "موجة صدمة", "تي شيرت", "بيانات المريض", "إسهال شديد", "الإسعافات الأولية", "QRS واسع و P wave طبيعية"]) assert.equal(normalizeEcgTerms(t), t, t);
  const once = normalizeEcgTerms("موجة بي و كيو-آر-إس");
  assert.equal(normalizeEcgTerms(once), once);
});
test("5d · postCheck repairs the transliteration in every prose part", () => {
  const out = Object.fromEntries(FIELDS.map((k) => [k, ""]));
  Object.assign(out, { answer_letter: "A", type: "MCQ", why_ar: "مركب كيو-آر-إس ضيق", steps: "1. لاحظ موجة بي قبل كل مركب\n2. قِس فترة كيو تي", memo: "موجات تي" });
  const pc = postCheck(out, { stem: "Q?\nA) x\nB) y" });
  assert.equal(pc.out.why_ar, "مركب QRS ضيق");
  assert.match(pc.out.steps, /P wave/); assert.match(pc.out.steps, /QT/); assert.equal(pc.out.memo, "T waves");
  assert.ok(!pc.issues.some((i) => i.code === "bad-rendering"));
  assert.equal(fixBadForms("كيو-آر-إس").text, "QRS");
});
