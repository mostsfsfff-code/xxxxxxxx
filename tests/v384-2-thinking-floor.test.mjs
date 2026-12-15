/* v3.84.2 · the fixes found by running v3.84.1 on the same double-trap question (methemoglobinemia + a documented G6PD deficiency, answer B).
   1  thinkingLevel "low" (0.9 s, no inner thinking) → the model rushed to methylene blue and invented a justification.
      HARD RULE: "low" and "minimal" are never sent, in any mode, on any path; "medium" is the floor; "high" for calculations, select-all, multi-condition / safety items and «أقوى تحليل».
   2  numbers written in Arabic words   3  «(English)» leaked into the trap titles   4  two memory sections + an invented acronym
   5  three Arabic wording fixes (nursing-dict.js)  */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as R from "../src/lib/router.js";
import * as Q from "../src/lib/quota.js";
import * as Ring from "../src/lib/keyring.js";
import { setExtKeys, setEnginePrefs, effortFor } from "../src/lib/providers.js";
import * as C from "../src/lib/config.js";
import * as M from "../src/lib/models.js";
import * as G from "../src/lib/gemini.js";
import * as OC from "../src/lib/one-call.js";
import * as CK from "../src/lib/one-call-check.js";
import * as P from "../src/lib/one-call-polish.js";
import * as D from "../src/lib/nursing-dict.js";
import { needsDeepThinking, levelFor } from "../src/lib/think-router.js";
import { thinkFor } from "../src/lib/chat.js";
import { stripLangTag, NUMBERS_RULE } from "../src/lib/text.js";
import { buildOneCallPrompt, headingsFor } from "../src/lib/prompts.js";
import { lessonView } from "../src/lib/studentview.js";
import { __resetGuard } from "../src/lib/guard.js";
import { createAnalysis } from "../src/lib/analysis.js";

const enc = new TextEncoder(); const log = []; let behaviour = {};
const fresh = () => { log.length = 0; behaviour = {}; R.__resetRouter(); Q.__resetQuota(); Q.__setClock(null); window.localStorage.clear(); Ring.__resetKeyring(); Ring.__setClock(); setExtKeys({}); setEnginePrefs({ mode: "auto" }); __resetGuard(); return "AIzaFL" + String(Math.random()).slice(2, 14).padEnd(12, "0"); };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url); if (!/streamGenerateContent/.test(u)) return new Response(JSON.stringify({ models: [] }), { status: 200 });
  const model = (u.match(/models\/([^:?]+)/) || [])[1], body = JSON.parse(init.body); log.push({ model, body, at: Date.now() });
  const b = (behaviour[model] || (() => ({ reply: "{}" })))(body, log.filter((l) => l.model === model).length);
  const text = typeof b.reply === "string" ? b.reply : JSON.stringify(b.reply);
  return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, thoughtsTokenCount: 1, candidatesTokenCount: 1 } })}\r\n\r\n`)); c.close(); } }), { status: 200 });
};

const AMBUSH = "A client with G6PD deficiency develops severe cyanosis after receiving a local anesthetic. Pulse oximetry reads 85% and does not improve with oxygen. Which intervention should the nurse anticipate FIRST?\nA. Intubate the client immediately\nB. Administer methylene blue\nC. Give naloxone\nD. Administer flumazenil to reverse local anesthetic toxicity";
const PLAIN = "What does NPO mean?\nA. Nothing by mouth\nB. Nothing by rectum\nC. Normal pain onset\nD. Needs post-op orders";
const SATA = "Which findings indicate hypoglycemia? Select all that apply.\nA. Diaphoresis\nB. Tremors\nC. Kussmaul respirations\nD. Confusion\nE. Fruity breath";
const CALC = "A client weighs 82 kg. Heparin is ordered at 18 units/kg/hr from a bag of 25,000 units in 500 mL. At what rate in mL/hr should the nurse set the pump?\nA. 20 mL/hr\nB. 29.5 mL/hr\nC. 41 mL/hr\nD. 59 mL/hr";
const MULTI = "A 72-year-old client with chronic kidney disease and heart failure, who also takes warfarin, reports a headache. Which action should the nurse take first?\nA. Give acetaminophen\nB. Hold the warfarin\nC. Ask about the headache\nD. Call the provider";

const reply = (over = {}) => ({
  answer_letter: "B", short_rationale: "Methemoglobinemia is treated with methylene blue.", why_ar: "الـ Methemoglobinemia بتتعالج بالـ methylene blue.",
  ask: "- Priority — أولويات", decode: "- **A client with G6PD deficiency** — مريض عنده نقص G6PD", basics: "**Methemoglobinemia** — حالة الحديد في الهيموغلوبين بيتأكسد.",
  steps: "1. افهم إن الازرقاق ما بيتحسنش بالأكسجين.", options: "- **A) Intubate** — مش أول خطوة\n- **B) Methylene blue** — ده العلاج\n- **C) Naloxone** — للأفيون\n- **D) Flumazenil** — للبنزوديازبين",
  vary: "", memo: "", tricks: "- **Oxygen fixation trap:** القراءة بتفضل حوالي 85%.", type: "MCQ", keyword: "FIRST", concepts: "methemoglobinemia; G6PD", data: "SpO2=85%", calc: "", conf: "high", ...over,
});
const isReason = (l) => l.body.generationConfig?.responseSchema?.propertyOrdering?.[0] === "answer_letter";
function analyse({ key, stem, modeId = "balanced" }) {
  return new Promise((resolve, reject) => {
    const out = { reason: null, tricks: null, done: {} }; const t = setTimeout(() => reject(new Error("timed out")), 8000);
    createAnalysis({ kind: "question", history: [], doc: { kind: "text", name: "q.txt", text: stem }, extra: "", chips: [], apiKey: key, modeId, profile: { discipline: "nursing", country: "US" },
      onUpdate: (n, d) => { if (n === "reason" && d && d.explanation) { out.reason = d.explanation; out.tricks = d.tricks; } }, onTrust: () => {},
      onDone: (n, m) => { out.done[n] = m; if (out.done.reason && out.done.words) { clearTimeout(t); resolve(out); } }, onError: (n, e) => { clearTimeout(t); reject(new Error(`${n}: ${e && e.message}`)); } }).start();
  });
}
const levelsSent = () => log.map((l) => l.body.generationConfig?.thinkingConfig?.thinkingLevel).filter(Boolean);

/* ═════════ 1 · "low" and "minimal" can never go out ═════════ */
test("1a · the SOURCE has no «low» / «minimal» thinking level anywhere (specs, defaults, literals) and no thinking budget under 1024", () => {
  const files = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|jsx|mjs|cjs)$/.test(e.name)) files.push(p); } })(fileURLToPath(new URL("../src", import.meta.url)));
  assert.ok(files.length > 30);
  const bad = [];
  for (const f of files) {
    if (path.basename(f) === "models.js") continue;                                              // the one place that NAMES the banned levels in order to refuse them
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/levels:\s*\[([^\]]*)\]/g)) if (/["'](?:low|minimal)["']/.test(m[1])) bad.push(`${path.basename(f)}: levels [${m[1]}]`);
    for (const m of src.matchAll(/levels:\s*\[[^\]]*\],\s*budget:\s*(\d+)/g)) if (+m[1] < M.MIN_BUDGET) bad.push(`${path.basename(f)}: budget ${m[1]}`);
    for (const m of src.matchAll(/(?:thinkingLevel|level)\s*[:=]\s*["'](low|minimal)["']/g)) bad.push(`${path.basename(f)}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test("1b · clampLevel: minimal / low / unknown / missing → medium; medium stays; high stays (any case)", () => {
  for (const v of ["minimal", "low", "LOW", "Minimal", "", null, undefined, "none", "off", 0, "weird"]) assert.equal(M.clampLevel("gemini-3.5-flash-lite", v), "medium", String(v));
  assert.equal(M.clampLevel("x", "medium"), "medium"); assert.equal(M.clampLevel("x", "high"), "high"); assert.equal(M.clampLevel("x", "HIGH"), "high");
  assert.deepEqual([...M.LEVELS], ["medium", "high"]); assert.equal(M.MIN_LEVEL, "medium");
  assert.equal(M.clampBudget(0), 1024); assert.equal(M.clampBudget(128), 1024); assert.equal(M.clampBudget(512), 1024); assert.equal(M.clampBudget(4096), 4096); assert.equal(M.clampBudget(undefined), 1024);
  assert.deepEqual(Object.keys(M.FIRST_BYTE_MS), ["medium", "high"]);
  assert.equal(M.firstByteMs("low"), M.FIRST_BYTE_MS.medium); assert.equal(M.firstByteMs("minimal"), M.FIRST_BYTE_MS.medium);
});

test("1c · buildBody raises a requested low / minimal to medium on every model; the linter REFUSES a body that carries one", () => {
  for (const model of Object.values(M.MODELS)) for (const level of ["low", "minimal", "medium", "high", undefined]) {
    const b = OC.buildBody({ model, level, system: "s", parts: [{ text: "q" }] });
    assert.ok(["medium", "high"].includes(b.generationConfig.thinkingConfig.thinkingLevel), `${model}/${level}`);
    assert.equal(b.generationConfig.thinkingConfig.thinkingLevel, level === "high" ? "high" : "medium");
  }
  const mk = () => OC.buildBody({ model: M.MODELS.primary, level: "medium", system: "s", parts: [{ text: "q" }] });
  for (const bad of ["low", "minimal", "LOW"]) { const b = mk(); b.generationConfig.thinkingConfig.thinkingLevel = bad; assert.throws(() => OC.lintBody(M.MODELS.primary, b), /forbidden/, bad); }
  const b = mk(); delete b.generationConfig.thinkingConfig; assert.throws(() => OC.lintBody(M.MODELS.primary, b), /lint/);
});

test("1d · planFor: every step of every plan is medium or high (default, deep, low, minimal)", () => {
  for (const args of [undefined, {}, { level: "low" }, { level: "minimal" }, { level: "medium" }, { level: "high" }, { deep: true }, { deep: true, level: "low" }, { deep: true, level: "minimal" }, { deep: true, level: "high" }]) {
    const plan = OC.planFor(args);
    for (const s of plan) assert.ok(["medium", "high"].includes(M.clampLevel(s.model, s.level)), JSON.stringify(args));
    for (const s of plan) assert.ok(!["low", "minimal"].includes(s.level), `${JSON.stringify(args)} → ${s.level}`);
  }
  assert.equal(OC.planFor({ deep: true })[0].level, "medium"); assert.equal(OC.planFor({ deep: true, level: "high" })[0].level, "high");
});

test("1e · the shared engine (gemini.js runTask): every old spec that asks for low / minimal / a 0 budget goes out as medium", async () => {
  for (const levels of [["low"], ["minimal"], ["minimal", "low"], ["low", "minimal"], ["medium", "low"], ["medium"], ["high"]]) {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = () => ({ reply: "ok" });
    await G.runTask({ apiKey: key, task: "solve:balanced", models: ["gemini-3.5-flash-lite"], system: "s", parts: [{ text: "q" }], spec: { levels, budget: 0 }, maxOut: 2000, firstMs: 2000, idleMs: 2000 });
    const t = log[0].body.generationConfig.thinkingConfig;
    assert.ok(t && ["medium", "high"].includes(t.thinkingLevel), `${levels} → ${JSON.stringify(t)}`);
    assert.ok(!JSON.stringify(log[0].body).match(/"thinkingLevel":"(?:low|minimal)"/), String(levels));
  }
  /* a Gemini 2.x model: a token budget, never 0 / tiny */
  const key = fresh(); behaviour["gemini-2.5-flash"] = () => ({ reply: "ok" });
  try { await G.runTask({ apiKey: key, task: "words", models: ["gemini-2.5-flash"], system: "s", parts: [{ text: "q" }], spec: { levels: ["low"], budget: 0 }, maxOut: 2000, firstMs: 500, idleMs: 500 }); } catch (e) { /* a 2.x model may be refused by the model gate: then nothing was sent at all */ }
  for (const l of log) assert.ok((l.body.generationConfig.thinkingConfig?.thinkingBudget ?? 1024) >= 1024);
});

test("1f · other lanes: the reasoning-effort knob is never «low» either", () => {
  for (const spec of [undefined, {}, { levels: ["low"] }, { levels: ["minimal", "low"] }, { levels: ["medium"] }]) assert.equal(effortFor(spec), "medium");
  assert.equal(effortFor({ levels: ["high"] }), "high");
});

/* ═════════ 2 · the level is raised automatically where a slip is dangerous ═════════ */
test("2a · medium for an ordinary question; high for the G6PD trap, a calculation, a select-all, a multi-condition case; deep mode is always high", () => {
  assert.equal(needsDeepThinking(PLAIN).level, "medium"); assert.equal(needsDeepThinking("").level, "medium"); assert.equal(levelFor(PLAIN).level, "medium");
  for (const [name, q] of [["G6PD trap", AMBUSH], ["calculation", CALC], ["select all", SATA], ["multi-condition", MULTI]]) assert.equal(needsDeepThinking(q).level, "high", name);
  assert.equal(needsDeepThinking(AMBUSH).deep, false, "the old `deep` flag keeps meaning «a calculation» (difficulty.js)"); assert.equal(needsDeepThinking(CALC).deep, true);
  for (const q of ["Select 3 that apply: …", "Choose all that are correct", "SATA: which are signs of shock?", "اختر كل الإجابات الصحيحة", "Which of the following is NOT a sign of hypoglycemia? The client has diabetes and takes insulin."]) assert.equal(needsDeepThinking(q).level, "high", q);
  assert.equal(levelFor(PLAIN, { deepMode: true }).level, "high"); assert.equal(levelFor(AMBUSH, { deepMode: true }).level, "high");
  for (const q of [PLAIN, AMBUSH, CALC, SATA, MULTI, "", undefined, null]) for (const d of [true, false]) assert.ok(["medium", "high"].includes(levelFor(q, { deepMode: d }).level));
  assert.equal(thinkFor("what does NPO mean?").levels[0], "medium"); assert.equal(thinkFor(AMBUSH).levels[0], "high"); assert.equal(thinkFor("why is the answer B?").levels[0], "medium");
});

test("2b · createAnalysis end to end: the G6PD trap, a select-all and a calculation go out at HIGH; an ordinary question at MEDIUM; deep mode at HIGH; nothing ever at low / minimal", async () => {
  C.FLAGS.oneCall = true;
  try {
    const run = async (stem, modeId) => { const key = fresh(); behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply() } : { reply: "{}" }); behaviour["gemini-3.6-flash"] = behaviour["gemini-3.5-flash-lite"]; await analyse({ key, stem, modeId }); return log.filter(isReason).map((l) => l.body.generationConfig.thinkingConfig.thinkingLevel); };
    assert.equal((await run(AMBUSH))[0], "high", "the ambush question");
    { const l = await run(SATA); assert.ok(l.length >= 1 && l.every((x) => x === "high"), `select all: ${l}`); }   // (the mock answers B for a select-all: a possible 2nd request is also high)
    { const l = await run(CALC); assert.ok(l.length >= 1 && l.every((x) => x === "high"), `calculation: ${l}`); }   // (the mock's reply has no worked calculation: the check may add an escalation, also at high)
    assert.equal((await run(PLAIN))[0], "medium", "ordinary: the FIRST request is medium (the fixed mock reply may trigger a check escalation after it)");
    assert.equal((await run(PLAIN, "deep"))[0], "high", "«أقوى تحليل»");
    for (const stem of [AMBUSH, SATA, CALC, PLAIN, MULTI]) { await run(stem); assert.ok(levelsSent().every((l) => l === "medium" || l === "high"), JSON.stringify(levelsSent())); }
  } finally { C.FLAGS.oneCall = false; }
});

/* ═════════ 3 · numbers stay numbers ═════════ */
test("3 · the prompt forbids numbers, percentages and doses in words, for every tier, and names the digit examples", () => {
  for (const tier of ["easy", "medium", "hard"]) {
    const s = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier, words: 400 }).system;
    assert.match(s, /NUMBERS ARE DIGITS/); assert.match(s, /28/); assert.match(s, /85%/); assert.match(s, /100%/); assert.match(s, /34%/); assert.match(s, /Never spell a number or a percentage in words/);
  }
  assert.match(NUMBERS_RULE, /digits/);
});

/* ═════════ 4 · «(English)» ═════════ */
test("4a · the prompt template no longer writes «(English)»; the trap title is a plain name", () => {
  for (const tier of ["easy", "medium", "hard"]) {
    const s = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier, words: 400 }).system;
    assert.ok(!/\(English\)/.test(s.replace(/no word «English» between brackets/, "")), "no (English) template");
    assert.match(s, /"\*\*Trap name:\*\* the Arabic explanation"/);
  }
});

test("4b · defensive cleanup: «(English)» before the colon / inside the bold title is removed everywhere, plain parentheses stay", () => {
  assert.equal(stripLangTag("- **Oxygen fixation trap (English):** القراءة"), "- **Oxygen fixation trap:** القراءة");
  assert.equal(stripLangTag("- **G6PD trap (English):** الـ G6PD"), "- **G6PD trap:** الـ G6PD");
  assert.equal(stripLangTag("**Oxygen trap (English)**: x"), "**Oxygen trap**: x");
  assert.equal(stripLangTag("Pulse oximetry trap (English) — x"), "Pulse oximetry trap — x");
  assert.equal(stripLangTag("- **Trap (إنجليزي):** x"), "- **Trap:** x");
  assert.equal(stripLangTag("Methylene blue (MB) is used"), "Methylene blue (MB) is used");
  assert.equal(stripLangTag("a (English) speaker is fine here"), "a (English) speaker is fine here");
  assert.equal(CK.cleanField("- **Oxygen fixation trap (English):** x"), "- **Oxygen fixation trap:** x");
  assert.equal(P.polishField("- **G6PD trap (English):** x").text, "- **G6PD trap:** x");
  const c = CK.composeLesson(reply({ tricks: "- **Oxygen fixation trap (English):** a\n- **G6PD trap (English):** b" }), headingsFor([]), { tier: "medium", stem: AMBUSH });
  assert.ok(!/\(English\)/.test(c.tricks), c.tricks);
});

/* ═════════ 5 · one memory section, no invented acronyms ═════════ */
test("5a · the prompt: memo only for a list / sequence / criteria with a STANDARD mnemonic; never an invented acronym; no memory line in the tricks", () => {
  for (const tier of ["easy", "medium", "hard"]) {
    const s = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier, words: 400 }).system;
    assert.match(s, /memo: leave it EMPTY unless/); assert.match(s, /LIST, a SEQUENCE or a set of CRITERIA/); assert.match(s, /NEVER invent an acronym/); assert.match(s, /ONE memory section per reply/);
    assert.ok(!/light-bulb|memory tip only when/i.test(s), "the old second memory line is gone");
  }
});

test("5b · inventedAcronyms / gateMemo: «MAB — Methylene And Benzocaine» is dropped; MONA / SBAR / an acronym written in the question survive", () => {
  assert.deepEqual(CK.inventedAcronyms("**MAB** — Methylene And Benzocaine", AMBUSH), ["MAB"]);
  assert.deepEqual(CK.inventedAcronyms("> **MONA** — Morphine, Oxygen, Nitro, Aspirin", ""), []);
  assert.deepEqual(CK.inventedAcronyms("> **SBAR** — x", ""), []);
  assert.deepEqual(CK.inventedAcronyms("NPO means nothing by mouth", "The client is NPO"), []);
  const base = { short_rationale: "x y z" };
  assert.equal(CK.gateMemo({ ...base, memo: "> **MAB** — Methylene And Benzocaine\nحيلة" }, "hard", { stem: AMBUSH }), "");
  assert.notEqual(CK.gateMemo({ ...base, memo: "> **SBAR** — Situation, Background, Assessment, Recommendation\nنقل المعلومات" }, "hard", { stem: AMBUSH }), "");
});

test("5c · ONE memory section: a shown memo removes the memory line from the tricks; with no memo an invented one is removed and a clean tip may stay", () => {
  const H = headingsFor([]);
  const tipInvented = "- **Oxygen fixation trap:** a\n🗣️ English عشان تحفظه: MAB — Methylene And Benzocaine\n💡 حيلة حفظ مقترحة: MAB";
  const c1 = CK.composeLesson(reply({ memo: "", tricks: tipInvented }), H, { tier: "hard", stem: AMBUSH });
  assert.ok(!/MAB/.test(c1.explanation + c1.tricks), "the invented acronym is shown nowhere"); assert.ok(!c1.explanation.includes(H.memo), "no memo section");
  assert.match(c1.tricks, /Oxygen fixation trap/);
  const c2 = CK.composeLesson(reply({ memo: "> **SBAR** — Situation, Background, Assessment, Recommendation\nنقل المعلومات", tricks: "- **Trap:** a\n💡 حيلة حفظ: SBAR" }), H, { tier: "hard", stem: AMBUSH });
  assert.ok(c2.explanation.includes(H.memo) && c2.explanation.includes("SBAR")); assert.ok(!/💡|حيلة حفظ/.test(c2.tricks), "the memo is the ONLY memory section"); assert.equal(c2.memoShown, true);
  const c3 = CK.composeLesson(reply({ memo: "", tricks: "- **Trap:** a\n💡 حيلة: افتكر إن الـ methylene blue محتاج G6PD طبيعي" }), H, { tier: "hard", stem: AMBUSH });
  assert.match(c3.tricks, /💡/, "a clean one-line tip with no acronym may stay when there is no memo");
});

test("5d · the student view: the «AI memory aid» box is not drawn when the lesson already shows its own memorization part", () => {
  const trust = { memoAids: ["MAB — Methylene And Benzocaine"], items: [], patches: [], conflicts: [], cards: [], analogies: [] };
  assert.equal(lessonView(trust).memoAids.length, 0);   // v5.10 assert.equal(lessonView(trust, { memoShown: true }).memoAids.length, 0);
});

test("5e · createAnalysis end to end: an invented acronym in memo + tips never reaches the student, and there is at most ONE memory heading", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh(); const H = headingsFor([]);
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply({ memo: "> **MAB** — Methylene And Benzocaine\nحيلة", tricks: "- **Oxygen fixation trap (English):** a\n💡 حيلة حفظ مقترحة: MAB" }) } : { reply: "{}" });
    const out = await analyse({ key, stem: AMBUSH });
    const all = `${out.reason}\n${out.tricks}`;
    assert.ok(!/MAB/.test(all), "no invented acronym"); assert.ok(!/\(English\)/.test(all), "no (English)");
    assert.ok((out.reason.match(new RegExp(H.memo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length <= 1);
    for (const t of ["A) ", "B) ", "C) ", "D) "]) assert.ok(out.reason.includes(t), `option ${t} kept`);
  } finally { C.FLAGS.oneCall = false; }
});

/* ═════════ 6 · the three wording fixes ═════════ */
test("6 · nursing-dict: «تاريخ مريض» → «تاريخ مرضي», «أزرقاق» → «ازرقاق», «جهاز تحليل الدم المؤكسد» → «Co-oximetry»; the correct forms are left alone (no false fix count)", () => {
  const fix = (t) => D.fixBadForms(t);
  assert.equal(fix("اسأل عن تاريخ مريض سابق").text, "اسأل عن تاريخ مرضي سابق");
  assert.equal(fix("المريض عنده أزرقاق شديد").text, "المريض عنده ازرقاق شديد");
  assert.equal(fix("المريض عنده إزرقاق شديد").text, "المريض عنده ازرقاق شديد");
  assert.equal(fix("بنأكد بـ جهاز تحليل الدم المؤكسد قبل العلاج").text, "بنأكد بـ Co-oximetry قبل العلاج");
  assert.equal(fix("بنأكد بجهاز  تحليل الدم المؤكسد").text.includes("Co-oximetry"), true, "a one-letter prefix and extra spaces");
  for (const ok of ["اسأل عن تاريخ مرضي سابق", "المريض عنده ازرقاق شديد", "بنأكد بـ Co-oximetry"]) { const r = fix(ok); assert.equal(r.text, ok); assert.equal(r.fixes, 0, ok); }
  assert.ok(D.hasBadForm("تاريخ مريض").length === 1 && D.hasBadForm("أزرقاق").length === 1 && D.hasBadForm("جهاز تحليل الدم المؤكسد").length === 1);
  assert.equal(D.hasBadForm("ازرقاق").length, 0); assert.equal(D.hasBadForm("تاريخ مرضي").length, 0);
  assert.equal(fix(fix("أزرقاق وتاريخ مريض").text).text, "ازرقاق وتاريخ مرضي", "idempotent");
});

test("6b · the post-check repairs the three forms inside a whole reply", () => {
  const out = CK.postCheck(reply({ steps: "1. اسأل عن تاريخ مريض.\n2. لاحظ أزرقاق.\n3. استخدم جهاز تحليل الدم المؤكسد." }), { stem: AMBUSH }).out;
  assert.ok(out.steps.includes("تاريخ مرضي") && out.steps.includes("ازرقاق") && out.steps.includes("Co-oximetry"), out.steps);
  assert.ok(!/تاريخ مريض|أزرقاق|الدم المؤكسد/.test(out.steps));
});
