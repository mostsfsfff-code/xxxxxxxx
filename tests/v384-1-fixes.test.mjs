/* v3.84.1 · the five problems found by running v3.84.0 on a phone with a double-trap question (methemoglobinemia + G6PD, answer B).
   1  the template «✅ or ❌» leaked onto every option → a false contradiction → a paid escalation (2.4 s → 27 s) → «not sure»
   2  the automatic correction DELETED option D (a distractor that is wrong on purpose) and put a sentence of the reference in its place
   3  why 27 s: one request + one needless escalation (now proven in the telemetry: `escalated` / `firstIssues`)
   4  explanation sections in English only, an English line with no Arabic meaning, «2Check» glued numbering
   5  real translation errors → fixed in code + glossary entries that keep G6PD / Co-oximetry … in English */
import test from "node:test";
import assert from "node:assert/strict";
import * as R from "../src/lib/router.js";
import * as Q from "../src/lib/quota.js";
import * as Ring from "../src/lib/keyring.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import * as C from "../src/lib/config.js";
import * as CK from "../src/lib/one-call-check.js";
import * as P from "../src/lib/one-call-polish.js";
import * as D from "../src/lib/nursing-dict.js";
import * as OC from "../src/lib/one-call.js";
import { buildOneCallPrompt, headingsFor } from "../src/lib/prompts.js";
import { __resetGuard } from "../src/lib/guard.js";
import { loadKb } from "../src/lib/kb/index.js";
import { verifyText, OPTION_LINE, optionLetters } from "../src/lib/trust.js";
import { createAnalysis } from "../src/lib/analysis.js";

const enc = new TextEncoder(); const log = []; let behaviour = {};
const fresh = () => { log.length = 0; behaviour = {}; R.__resetRouter(); Q.__resetQuota(); Q.__setClock(null); window.localStorage.clear(); Ring.__resetKeyring(); Ring.__setClock(); setExtKeys({}); setEnginePrefs({ mode: "auto" }); __resetGuard(); return "AIzaFX" + String(Math.random()).slice(2, 14).padEnd(12, "0"); };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url); if (!/streamGenerateContent/.test(u)) return new Response(JSON.stringify({ models: [] }), { status: 200 });
  const model = (u.match(/models\/([^:?]+)/) || [])[1], body = JSON.parse(init.body); log.push({ model, body, at: Date.now() });
  const b = (behaviour[model] || (() => ({ reply: "{}" })))(body, log.filter((l) => l.model === model).length);
  const text = typeof b.reply === "string" ? b.reply : JSON.stringify(b.reply);
  return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, thoughtsTokenCount: 1, candidatesTokenCount: 1 } })}\r\n\r\n`)); c.close(); } }), { status: 200 });
};

/* ── the question of the phone test ── */
const STEM = "A client with G6PD deficiency develops severe cyanosis after receiving a local anesthetic. Pulse oximetry reads 85% and does not improve with oxygen. Which intervention should the nurse anticipate FIRST?\nA. Intubate the client immediately\nB. Administer methylene blue\nC. Give naloxone\nD. Administer flumazenil to reverse local anesthetic toxicity";
const reply = (over = {}) => ({
  answer_letter: "B", short_rationale: "Methemoglobinemia is treated with methylene blue.", why_ar: "الـ Methemoglobinemia بتتعالج بالـ methylene blue، بس مع نقص G6PD لازم ننتبه.",
  ask: "- Priority — أولويات", decode: "- **A client with G6PD deficiency** — مريض عنده نقص G6PD\n- **Which intervention should the nurse anticipate FIRST?** — أنهي تدخل الممرضة تتوقعه الأول؟",
  basics: "**Methemoglobinemia** — حالة الحديد في الهيموغلوبين بيتأكسد فيفقد قدرته على نقل الأكسجين.\n- تشبيه: زي عربية بتتحرك بس مفيش حد يركبها.",
  steps: "1. افهم إن الازرقاق ما بيتحسنش بالأكسجين.\n2. فكّر في Methemoglobinemia وأكّدها بـ Co-oximetry.\n3. اختار الترياق المناسب.",
  options: "- **A) Intubate the client immediately** ✅ or ❌ — مش أول خطوة\n- **B) Administer methylene blue** ✅ or ❌ — ده العلاج\n- **C) Give naloxone** ✅ or ❌ — للأفيون\n- **D) Administer flumazenil to reverse local anesthetic toxicity** ✅ or ❌ — flumazenil للبنزوديازبين",
  vary: "", memo: "", tricks: "- **Pulse oximetry trap:** القراءة بتفضل حوالي 85% في الـ Methemoglobinemia.", type: "MCQ", keyword: "FIRST", concepts: "methemoglobinemia; G6PD", data: "SpO2=85%", calc: "", conf: "high", ...over,
});
/* the lines of the «every option on its own» section only (the answer section also starts with «- **B)**») */
const optionBlock = (text) => { const H = headingsFor([]); const a = text.indexOf(H.options), b = text.indexOf(H.answer); return text.slice(a, b > a ? b : undefined).split("\n").filter((l) => OPTION_LINE.test(l)); };
const isReason = (l) => l.body.generationConfig?.responseSchema?.propertyOrdering?.[0] === "answer_letter";
const reasonCalls = () => log.filter(isReason);
const PROFILE = { discipline: "nursing", country: "US" };
function analyse({ key, stem = STEM, modeId = "balanced" }) {
  return new Promise((resolve, reject) => {
    const out = { reason: null, tricks: null, done: {}, trusts: [], drafts: [] }; const t = setTimeout(() => reject(new Error("timed out")), 8000);
    createAnalysis({ kind: "question", history: [], doc: { kind: "text", name: "q.txt", text: stem }, extra: "", chips: [], apiKey: key, modeId, profile: PROFILE,
      onUpdate: (n, d) => { if (n === "reason" && d && d.explanation) { out.reason = d.explanation; out.tricks = d.tricks; } },
      onTrust: (x) => { out.trusts.push(x); if (x.phase === "draft" && x.draft) out.drafts.push(x.draft); },
      onDone: (n, m) => { out.done[n] = m; if (out.done.reason && out.done.words) { clearTimeout(t); resolve(out); } }, onError: (n, e) => { clearTimeout(t); reject(new Error(`${n}: ${e && e.message}`)); } }).start();
  });
}

/* ═════════ 1 · the «✅ or ❌» leak ═════════ */
test("1a · the prompt names no check or cross mark and no «✅ or ❌» template, for every tier, anywhere", () => {
  for (const tier of ["easy", "medium", "hard"]) {
    const s = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier, words: 400 }).system;
    assert.ok(!/✅|❌|✔|✗|✓|✘/.test(s), `${tier}: no mark character at all`);
    assert.ok(!/✅ or ❌|✅\/❌|or ❌/.test(s));
    assert.match(s, /Write NO check or cross symbol anywhere in this part: the app marks the options itself/);
  }
  const body = OC.buildBody({ model: "gemini-3.5-flash-lite", level: "low", system: "s", parts: [{ text: "q" }] });
  assert.ok(!/✅|❌/.test(JSON.stringify(body.generationConfig.responseSchema)), "nor does the schema");
});

test("1b · the marks are put by CODE from answer_letter; every kind of template leftover is removed", () => {
  const leaked = "- **A) Intubate** ✅ or ❌ — x\n- **B) Methylene blue** ✅ or ❌ — y\n- C) Give naloxone ✅/❌ — z\n* D) Flumazenil ❌ ✅ — w\n- **E) q** ✔ or ✗ — v";
  const out = CK.markOptions(leaked, ["B"]);
  assert.deepEqual(out.split("\n").map((l) => /✅|❌/.exec(l)[0]), ["❌", "✅", "❌", "❌", "❌"]);
  assert.ok(!/ or |✅\/❌|✔|✗/.test(out)); assert.equal((out.match(/✅/g) || []).length, 1);
  assert.deepEqual(CK.markOptions("- **A) a** — r1\n- **B) b** — r2\n- **C) c** — r3", ["A", "C"]).split("\n").map((l) => /✅|❌/.exec(l)[0]), ["✅", "❌", "✅"], "select-all");
  assert.equal(CK.markOptions("- **A) a** ✅ — r", []), "- **A) a** — r", "no lettered answer → no marks invented");
  assert.equal(CK.stripTemplateMarks("tip ✅ or ❌ tip ❌ or ✅ end"), "tip tip end");
  assert.ok(!/✅ or ❌/.test(CK.cleanField("- text ✅ or ❌ — more")));
});

test("1c · THROUGH createAnalysis: the leaked template costs NOTHING: one request, no escalation, no «not sure», ✅ only on B, no template in the text", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply() } : { reply: "{}" });
    behaviour["gemini-3.6-flash"] = () => ({ reply: reply({ short_rationale: "ESCALATED" }) });
    const t0 = Date.now();
    const out = await analyse({ key });
    assert.equal(reasonCalls().length, 1, "ONE request");
    assert.equal(reasonCalls()[0].model, "gemini-3.5-flash-lite"); assert.equal(out.done.reason.requests, 1);
    assert.equal(out.done.reason.escalated, false); assert.deepEqual(out.done.reason.firstIssues, []);
    assert.ok(!/✅ or ❌/.test(out.reason) && !JSON.stringify(out.trusts).includes("one-call-review") && !out.reason.includes("ESCALATED"));
    const optionLines = optionBlock(out.reason);
    assert.equal(optionLines.length, 4, "all four options");
    assert.deepEqual(optionLines.map((l) => /✅|❌/.exec(l)[0]), ["❌", "✅", "❌", "❌"], "✅ only on B");
    assert.ok(Date.now() - t0 < 3000, "no second request, so no extra wait");
  } finally { C.FLAGS.oneCall = false; }
});

test("1d · a normal question is ONE request end to end (the single-call path), and the telemetry says why a second one would ever be needed", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply({ steps: "1. قارن بالمستهدف.\n2. The correct answer is C." }) } : { reply: "{}" });
    behaviour["gemini-3.6-flash"] = () => ({ reply: reply() });
    const out = await analyse({ key });
    assert.deepEqual(out.done.reason.firstIssues, ["letter-conflict"], "the only thing that can cost a second request is a real contradiction");
    assert.equal(out.done.reason.escalated, true); assert.equal(reasonCalls().length, 2);
  } finally { C.FLAGS.oneCall = false; }
});

/* ═════════ 2 · option D must never disappear ═════════ */
const EXPL = `## 🧩 كل اختيار لوحده
- **A) Intubate the client immediately** ❌ — مش أول خطوة
- **B) Administer methylene blue** ✅ — ده علاج الـ Methemoglobinemia
- **C) Give naloxone** ❌ — ده للأفيون
- **D) Administer flumazenil to reverse local anesthetic toxicity** ❌ — flumazenil للبنزوديازبين مش للمخدر الموضعي`;
const LAST = "A client develops seizures after a bupivacaine nerve block. Which intervention should the nurse anticipate FIRST?";

test("2a · the real KB flags «flumazenil … local anesthetic toxicity»: option D keeps its own text, no patch, no replacement sentence", async () => {
  await loadKb(PROFILE);
  const text = EXPL.replace("**B) Administer methylene blue** ✅ — ده علاج الـ Methemoglobinemia", "**B) Administer intravenous lipid emulsion** ✅ — الترياق في سمية المخدر الموضعي");
  const r = verifyText({ text, source: LAST + " A. Intubate B. lipid emulsion C. naloxone D. flumazenil to reverse local anesthetic toxicity", profile: PROFILE, part: "B" });
  assert.ok(r.text.includes("**D) Administer flumazenil to reverse local anesthetic toxicity** ❌"), "option D is still there, word for word");
  assert.ok(!r.text.includes("The antidote for bupivacaine toxicity is lipid emulsion."), "and no reference sentence took its place");
  assert.deepEqual(r.patches, []); assert.equal(r.optionsPreserved, true);
  assert.deepEqual([...optionLetters(r.text)].sort(), ["A", "B", "C", "D"], "all four options after the check");
});

test("2b · a CORRECT option that contradicts the reference is flagged as a conflict, never rewritten", async () => {
  await loadKb(PROFILE);
  const text = "- **A) Intubate immediately** ❌ — x\n- **B) Administer flumazenil to reverse local anesthetic toxicity** ✅ — wrong on purpose here\n- **C) Give naloxone** ❌ — y";
  const r = verifyText({ text, source: LAST, profile: PROFILE, part: "B" });
  assert.ok(r.text.includes("**B) Administer flumazenil to reverse local anesthetic toxicity** ✅"), "the option text is untouched");
  assert.deepEqual(r.patches, []);
  const it = r.items.find((x) => /flumazenil/.test(x.sentence)); assert.equal(it.label, "conflict"); assert.match(it.note, /the reference says otherwise/);
  assert.ok(r.gaps.some((g) => g.why === "option-contradicts-reference"));
  assert.deepEqual([...optionLetters(r.text)].sort(), ["A", "B", "C"]);
});

test("2c · an ordinary sentence (not an option, not marked wrong) is still corrected in place, as before", async () => {
  await loadKb(PROFILE);
  const r = verifyText({ text: "- The antidote for heparin is naloxone.", source: "heparin reversal", profile: PROFILE, part: "B" });
  assert.ok(r.patches.length >= 1 && /protamine/i.test(r.text), "the KB still corrects a plain wrong statement: " + r.text);
});

test("2d · THROUGH createAnalysis (real KB): the final lesson still has every option, with the distractor intact", async () => {
  C.FLAGS.oneCall = true;
  try {
    await loadKb(PROFILE);
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply({
      answer_letter: "B", short_rationale: "Lipid emulsion is the rescue therapy for local anesthetic systemic toxicity.", why_ar: "الـ lipid emulsion هو علاج سمية المخدر الموضعي.",
      options: "- **A) Intubate the client immediately** — مش أول خطوة\n- **B) Administer intravenous lipid emulsion** — الترياق\n- **C) Give naloxone** — للأفيون\n- **D) Administer flumazenil to reverse local anesthetic toxicity** — flumazenil للبنزوديازبين مش للمخدر الموضعي" }) } : { reply: "{}" });
    const out = await analyse({ key, stem: LAST + "\nA. Intubate the client immediately\nB. Administer intravenous lipid emulsion\nC. Give naloxone\nD. Administer flumazenil to reverse local anesthetic toxicity" });
    const lines = optionBlock(out.reason);
    assert.deepEqual(lines.map((l) => OPTION_LINE.exec(l)[1]), ["A", "B", "C", "D"], "A B C D all present");
    assert.ok(lines[3].includes("Administer flumazenil to reverse local anesthetic toxicity") && lines[3].includes("❌"));
    assert.ok(!out.reason.includes("The antidote for bupivacaine toxicity is lipid emulsion."));
  } finally { C.FLAGS.oneCall = false; }
});

test("2e · organism names («C. difficile», «E. coli», «H. pylori») are not answer options, so the KB still corrects the sentences that contain them", () => {
  for (const t of ["C. difficile is managed with alcohol-based hand rub.", "E. coli causes UTI", "H. pylori is Gram-negative"]) assert.equal(OPTION_LINE.test(t), false, t);
  for (const t of ["A) Intubate", "- **D) flumazenil** x", "B. Administer methylene blue", "* C: Give naloxone", "**A) a**"]) assert.equal(OPTION_LINE.test(t), true, t);
});

/* ═════════ 4 · Arabic explanation, an Arabic meaning for every English line, clean numbering ═════════ */
test("4a · the prompt: the explanation is Arabic, English stays for terms; every English line carries its Arabic meaning; the numbering format is stated", () => {
  const s = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier: "hard", words: 800 }).system;
  assert.match(s, /THE EXPLANATION IS IN ARABIC/); assert.match(s, /G6PD, Methemoglobinemia, Co-oximetry/); assert.match(s, /never spelled in Arabic letters and never translated/);
  assert.match(s, /No English line is left without its Arabic meaning/); assert.match(s, /"1\. text", "2\. text"/);
  assert.match(s, /basics: [^\n]*simple Arabic definition[^\n]*No analogy/); assert.doesNotMatch(s, /تشبيه:|everyday analogy/);   // v5.09: the app no longer invents comparisons assert.match(s, /steps: [^\n]*in Arabic/); assert.match(s, /tricks: [^\n]*the Arabic explanation/);
  assert.match(s, /why_ar: the same reason in clear Arabic/);
  assert.ok(OC.FIELDS.indexOf("why_ar") === 2 && OC.FIELDS[0] === "answer_letter" && OC.FIELDS[1] === "short_rationale", "the Arabic reason is the third field, right after the first two");
});

test("4b · numbered lines are always «N. text»", () => {
  assert.equal(CK.numberLines("1. Assess\n2Check the patient's airway\n3.Give oxygen\n4) المراقبة\n٥"), "1. Assess\n2. Check the patient's airway\n3. Give oxygen\n4. المراقبة\n٥");
  assert.equal(P.polishField("1. قارن\n2Check the airway ABC").text, "1. قارن\n2. Check the airway ABC");
});

test("4c · English-only lines in the parts that must explain are counted (the contract), labels and mnemonics are not", () => {
  assert.equal(P.englishOnlyLines("**Methemoglobin** — Hemoglobin with iron in the ferric state cannot carry oxygen.\n- تشبيه: زي عربية\n- **Which intervention should the nurse anticipate FIRST?**"), 2);
  assert.equal(P.englishOnlyLines("- **A) 20 mL/hr** — x\n> **ABCDE** — Airway, Breathing, Circulation\n- **aPTT 96 seconds** — القيمة عالية"), 0);
  const stats = P.polishReply({ basics: "Hemoglobin with iron in the ferric state cannot carry oxygen", steps: "1. Check the patient airway first\n2. Give high flow oxygen now", decode: "- **Which intervention should the nurse anticipate FIRST?**", tricks: "- **Trap:** choosing flumazenil is wrong here" }, { system: "s", userText: "u" }).stats;
  assert.equal(stats.englishOnly, 5); assert.ok(stats.badness >= 2, "an all-English reply is a language failure");
});

test("4d · THROUGH createAnalysis: an all-English reply earns ONE rewrite and the Arabic one is what the student gets", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    const english = reply({ options: reply().options, basics: "**Methemoglobin** — hemoglobin with iron in the ferric state cannot carry oxygen at all.", steps: "1. Check the patient airway first\n2Give high flow oxygen now", tricks: "- **Trap:** choosing flumazenil for toxicity is wrong here", decode: "- **A client with G6PD deficiency**\n- **Which intervention should the nurse anticipate FIRST?**" });
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: english } : { reply: "{}" });
    behaviour["gemini-3.6-flash"] = () => ({ reply: reply() });
    const out = await analyse({ key });
    assert.deepEqual(reasonCalls().map((l) => l.model), ["gemini-3.5-flash-lite", "gemini-3.6-flash"], "one rewrite, no more");
    assert.deepEqual(out.done.reason.firstIssues, ["language-quality"]);
    assert.ok(out.reason.includes("أنهي تدخل الممرضة تتوقعه الأول؟"));
    /* v3.84.8: a line the writer TAGGED «تشبيه:» is now moved to the analogies box (before, the colon hid it from the extractor): it is in the lesson OR in the box, never lost */
    assert.ok(out.reason.includes("تشبيه:") || out.trusts.some((x) => JSON.stringify(x).includes("زي عربية")), "the tagged analogy is kept somewhere");
    assert.ok(!/(^|\n)\d[A-Za-z]/.test(out.reason), "no glued numbering");
  } finally { C.FLAGS.oneCall = false; }
});

test("4e · the answer section: the English reason on one line, the Arabic reason on the next (v3.84.7: no « — » join); the preliminary card gets the Arabic too", async () => {
  const H = headingsFor([]);
  const ex = CK.composeLesson(reply(), H).explanation;
  assert.ok(ex.includes(`${H.answer}\n- **B)** Methemoglobinemia is treated with methylene blue.\nالـ Methemoglobinemia بتتعالج بالـ methylene blue`));
  C.FLAGS.oneCall = true;
  try {
    const key = fresh(); behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply({ options: "- **A) a** — x\n- **B) b** — y" }) } : { reply: "{}" });
    const out = await analyse({ key });
    assert.ok(out.drafts.some((d) => d.letter === "B" && d.ar && d.ar.includes("methylene blue")), "the Arabic reason reached the preliminary card");
  } finally { C.FLAGS.oneCall = false; }
});

/* ═════════ 5 · the real translation errors ═════════ */
const REAL = [
  ["الانبوب التداخلي", "التنبيب الرغامي (Endotracheal intubation)"], ["الأنبوب التداخلي", "التنبيب الرغامي (Endotracheal intubation)"],
  ["التداخل التمريضى", "التدخل التمريضي"], ["التداخل التمريضي", "التدخل التمريضي"], ["التداخل البديل", "التدخل البديل"],
  ["جى 6 بي دي", "G6PD"], ["جي 6 بي دي", "G6PD"], ["جي ٦ بي دي", "G6PD"],
  ["يعتمد على نقص", "يعاني من نقص"], ["بزرقاء شديدة", "بازرقاق شديد (Cyanosis)"],
  ["التأكسد النبضي", "التأكسج النبضي (Pulse oximetry)"], ["التأكسد المشترك", "Co-oximetry"],
];
test("5a · every real translation error is replaced by the right rendering (loose letters, prefixes, inside a sentence)", () => {
  for (const [bad, fix] of REAL) {
    assert.equal(D.fixBadForms(bad).text, fix, bad);
    assert.equal(D.fixBadForms(`المريض عنده ${bad} واضحة.`).text, `المريض عنده ${fix} واضحة.`, "inside a sentence");
    assert.equal(D.fixBadForms(`و${bad}`).text, `و${fix}`, "with a one-letter prefix");
    assert.deepEqual(D.hasBadForm(bad).length, 1);
    assert.equal(D.hasBadForm(fix).length, 0, "the right form is never flagged: " + fix);
  }
  for (const ok of ["التدخل التمريضي سليم", "التدخل البديل مناسب", "G6PD", "Co-oximetry", "التنبيب الرغامي", "يعاني من نقص الإنزيم", "بازرقاق شديد", "التأكسج النبضي"]) assert.equal(D.fixBadForms(ok).fixes, 0, "no false positive on " + ok);
});

test("5b · the repair runs in the post-check on every text part, and the glossary keeps G6PD / Methemoglobinemia / Co-oximetry in English", () => {
  const pc = CK.postCheck(reply({ basics: "**G6PD** — جي 6 بي دي بيسبب التأكسد المشترك.", steps: "1. نعمل الانبوب التداخلي.\n2. نتابع التأكسد النبضي.", decode: "- **Which intervention?** — يعتمد على نقص الإنزيم", tricks: "- **Trap:** التداخل التمريضى غلط وبزرقاء شديدة" }), { stem: STEM });
  assert.ok(pc.fixes >= 6);
  const all = ["basics", "steps", "decode", "tricks"].map((k) => pc.out[k]).join("\n");
  assert.ok(all.includes("G6PD") && all.includes("Co-oximetry") && all.includes("التنبيب الرغامي (Endotracheal intubation)") && all.includes("التأكسج النبضي (Pulse oximetry)") && all.includes("يعاني من نقص") && all.includes("التدخل التمريضي") && all.includes("بازرقاق شديد (Cyanosis)"));
  assert.equal(D.hasBadForm(all).length, 0);
  const block = D.glossaryBlock(D.matchTerms("G6PD deficiency with Methemoglobinemia: Co-oximetry, pulse oximetry, endotracheal intubation, cyanosis"));
  assert.match(block, /G6PD: keep in English exactly as written, never in Arabic letters/);
  assert.ok(D.NURSING_DICT.filter((e) => e.keep).map((e) => e.abbr).sort().join() === "Co-oximetry,G6PD,Methemoglobinemia");
});

test("5c · THROUGH createAnalysis: the real errors never reach the screen", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: reply({ options: "- **A) a** — x\n- **B) b** — y", basics: "**G6PD** — جى 6 بي دي نقص إنزيم، يعتمد على نقص الجلوكوز.", steps: "1. بنراقب بالتأكسد النبضي.\n2. نتأكد بالتأكسد المشترك.", tricks: "- **Trap:** بزرقاء شديدة مش معناها الانبوب التداخلي." }) } : { reply: "{}" });
    const out = await analyse({ key });
    const all = out.reason + "\n" + out.tricks;
    for (const [bad] of REAL) assert.ok(!all.includes(bad), "still on screen: " + bad);
    assert.ok(all.includes("G6PD") && all.includes("Co-oximetry") && all.includes("بازرقاق شديد (Cyanosis)"));
    assert.equal(reasonCalls().length, 1, "repaired in code: no extra request");
  } finally { C.FLAGS.oneCall = false; }
});
