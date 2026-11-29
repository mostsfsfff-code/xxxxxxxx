/* v3.84.6 · three root causes found by the live break test on v3.84.5 (TCA / amitriptyline overdose)
   1  the antidote auto-corrector read three correct TRAPS («Procainamide trap», «Physostigmine trap», «Dialysis trap») as a wrong antidote and replaced the whole tricks section
      by «The antidote for tricyclic antidepressant is sodium bicarbonate.»   → a warning sentence is never rewritten; a correction is clause-level; the section is never wiped
   2  parseBlocks glued «1. … 2. … 3. …» (one line) into item 1, left « - » separators and a dangling «-» after option reasoning   → inline steps split, dashes cleaned
   3  «narrows the wide QRS» (English) above «ويوسع QRS» (Arabic): opposite meaning, nothing compared the two sides   → bilingual direction check */
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/lib/trust.js";
import { checkItems } from "../src/lib/kb/check.js";
import { hasWarningContext, clauses, conflictClause, replaceClause, isBlock } from "../src/lib/kb/warning-context.js";
import { parseBlocks, splitInlineSteps, cleanDashes } from "../src/lib/blocks.js";
import { checkDirections, compareUnit } from "../src/lib/direction-check.js";
import * as P from "../src/lib/one-call-polish.js";

const GEN = { discipline: "general", exam: "", region: "" };
await T.ensureKb(GEN);

/* the tricks section of the TCA case, as the model wrote it: three correct warnings, each with explicit negation words */
const TCA_TRAPS = [
  "- **Procainamide trap:** ممنوع تدي Procainamide في TCA overdose لأنه بيوسّع QRS زيادة وبيموت المريض (Na channel blocker زي الـ TCA نفسه).",
  "- **Physostigmine trap:** غلط تدي Physostigmine كترياق لـ amitriptyline، ده بيسبب seizures و asystole وكمان بيموت المريض.",
  "- **Dialysis trap:** الـ Dialysis غلط ومش هتفيد في amitriptyline overdose لأن الدواء protein-bound وحجم توزيعه كبير، فـ تجنّب الاعتماد عليها (dialysis ترياق للـ salicylate مش للـ TCA overdose).",
].join("\n");
const WIPED = "The antidote for tricyclic antidepressant is sodium bicarbonate.";

/* ═════════ 1 · the antidote guard ═════════ */
test("1a · the real TCA tricks text: all three traps survive, no paragraph is replaced", () => {
  const r = T.verifyText({ text: TCA_TRAPS, source: "", profile: GEN, part: "B", tricks: true });
  assert.equal(r.patches.length, 0, "nothing patched");
  assert.ok(!r.text.includes(WIPED), "the antidote sentence did not replace the section");
  for (const k of ["Procainamide trap", "Physostigmine trap", "Dialysis trap"]) assert.ok(r.text.includes(k), `${k} kept`);
  assert.equal(r.text.trim(), TCA_TRAPS.trim(), "text unchanged, byte for byte");
});
test("1b · same text through the lesson path (part A, tricks off): still untouched", () => {
  const r = T.verifyText({ text: TCA_TRAPS, source: "", profile: GEN, part: "A" });
  assert.ok(!r.text.includes(WIPED)); assert.equal(r.patches.length, 0);
  assert.ok(r.text.includes("Procainamide trap") && r.text.includes("Physostigmine trap") && r.text.includes("Dialysis trap"));
});
test("1c · every warning word of the brief blocks the rewrite (Arabic + English)", () => {
  for (const w of ["ممنوع", "غلط", "خطأ", "لا يُستخدم", "تجنّب", "فخ", "trap", "avoid", "contraindicated", "wrong"]) {
    const s = `Physostigmine ${w} for tricyclic antidepressant overdose`;
    assert.ok(hasWarningContext(s), `«${w}» is a warning context`);
    const r = T.verifyText({ text: `- ${s}`, source: "", profile: GEN, part: "A" });
    assert.ok(!r.text.includes(WIPED), `«${w}»: not replaced`);
  }
  assert.ok(!hasWarningContext("الفخذ فيه عظمة واحدة"), "«فخذ» (thigh) is not «فخ» (trap)");
});
test("1d · a plain wrong claim (no warning) is STILL corrected: the guard is not a blanket off-switch", () => {
  const r = T.verifyText({ text: "- Naloxone is the antidote for tricyclic antidepressant overdose.", source: "", profile: GEN, part: "A" });
  assert.equal(r.patches.length, 1);
  assert.ok(/sodium bicarbonate/i.test(r.text));
});
test("1e · the correction is clause-level: one bad clause inside a long paragraph is fixed, the rest stays", () => {
  const good1 = "التقييم الأول لازم يكون ABC مع مونيتور ECG مستمر وخط وريدي واضح قبل أي تدخل دوائي تاني للمريض وبعد تأكيد إن المريض مش بيعاني من أي نزيف أو إصابة تانية محتاجة تدخل عاجل";
  const good2 = "المراقبة بتفضل لحد ما QRS يرجع طبيعي وتثبت الحالة الهيموديناميكية لمدة كافية مع إعادة قياس الـ ABG والـ electrolytes كل ساعة تقريبا لحد الاستقرار الكامل";
  const bad = "Naloxone is the antidote for tricyclic antidepressant overdose";
  const para = `- ${good1}، ${bad}، ${good2}.`;
  assert.ok(isBlock(para.slice(2)), "the paragraph counts as a block");
  const r = T.verifyText({ text: para, source: "", profile: GEN, part: "A" });
  assert.ok(r.text.includes(good1) && r.text.includes(good2), "the healthy clauses survive");
  assert.ok(!r.text.includes("Naloxone is the antidote") && r.text.includes(WIPED), "only the faulty clause was rewritten");
});
test("1f · a conflict that no single clause carries is flagged, never rewritten", () => {
  const filler = "المريض محتاج مراقبة مستمرة وتقييم متكرر للـ airway والـ circulation مع متابعة الـ ECG وقياس الـ ABG كل فترة وتسجيل كل التغيرات";
  const para = `- ${filler} وبعدين ${"Naloxone is the antidote for tricyclic antidepressant overdose"} ${filler}.`;
  const items = [{ id: "s0", sentence: para.slice(2), kind: "dose", origin: "added" }];
  const out = checkItems(items, { profile: GEN });
  assert.ok(!items[0].text || items[0].text.includes(filler), "the block is never replaced by a bare sentence");
  assert.ok(out.patches.every((p) => p.after.includes(filler)));
});
test("1g · safety net: if patches would shrink the tricks section, none is applied", () => {
  const long = "- Naloxone is the antidote for tricyclic antidepressant overdose.\n- " + "ملحوظة مهمة جدا عن المتابعة المستمرة للمريض ".repeat(6) + "\n- Heparin is reversed with protamine sulfate.";
  const r = T.verifyText({ text: long, source: "", profile: GEN, part: "B", tricks: true });
  const lines = (t) => t.split("\n").filter((l) => l.trim()).length;
  assert.ok(lines(r.text) >= lines(long), "no paragraph disappears");
  assert.ok(r.text.length >= long.length * 0.7);
});
test("1h · warning-context helpers", () => {
  const cs = clauses("a، b؛ c - d");
  assert.deepEqual(cs, ["a،", "b؛", "c", "d"]);
  const found = conflictClause("alpha one، bad two، omega three", (c) => c.includes("bad"));
  assert.equal(replaceClause(found, "FIX"), "alpha one، FIX omega three".replace("FIX omega", "FIX omega"));
  assert.equal(conflictClause("only one clause", () => true), null);
});

/* ═════════ 2 · lib/blocks.js ═════════ */
test("2a · «1. … 2. … 3. …» on one line → three separate numbered items", () => {
  const b = parseBlocks("1. Sodium bicarbonate 50 mEq IV bolus. 2. Airway management with intubation if needed. 3. Vasopressor support for refractory hypotension.");
  assert.deepEqual(b.map((x) => x.t), ["num", "num", "num"]);
  assert.deepEqual(b.map((x) => x.n), ["1", "2", "3"]);
  assert.ok(b[0].s.startsWith("Sodium bicarbonate") && !/Airway|Vasopressor/.test(b[0].s));
});
test("2b · decimals / doses / non-sequential numbers are never cut", () => {
  assert.equal(splitInlineSteps("1. Give 2.5 mg then 3 mL and 12 leads ECG").length, 1);
  assert.equal(splitInlineSteps("1. Start 3. Skip").length, 1, "3 after 1 is not the next step");
  assert.equal(splitInlineSteps("plain text 1. not a list").length, 1);
});
test("2c · a numbered / bullet line is never merged into the previous item", () => {
  const b = parseBlocks("1. first step\n2. second step\n- bullet one\n- bullet two\n3) third");
  assert.deepEqual(b.map((x) => x.t), ["num", "num", "li", "li", "num"]);
  const wrapped = parseBlocks("1. first step\nwrapped tail\n2. next");
  assert.equal(wrapped.length, 2); assert.ok(wrapped[0].s.includes("wrapped tail"));
});
test("2d · orphan dashes: lone «-», dangling « -», option reasoning, spaced separators", () => {
  assert.equal(parseBlocks("-\n•\nنص عادي").length, 1, "a lone marker line is dropped");
  assert.equal(cleanDashes("لأنه بيضيّق QRS -"), "لأنه بيضيّق QRS");
  assert.equal(cleanDashes("reason —"), "reason");
  assert.equal(cleanDashes("A غلط - لأنه كذا"), "A غلط — لأنه كذا");
  assert.equal(cleanDashes("الجرعة 5 - 10 mg"), "الجرعة 5 - 10 mg", "a numeric range keeps its hyphen");
  for (const line of ["A) Procainamide — غلط، بيوسّع QRS -", "B) Physostigmine - seizures -", "C) Dialysis -"]) {
    const b = parseBlocks(line);
    assert.ok(!/[-–—]\s*$/.test(b[0].s), `no dangling dash: ${b[0].s}`);
  }
  assert.ok(!/\s-\s/.test(parseBlocks("خطوة أولى - خطوة تانية").map((x) => x.s).join(" ")));
});

/* ═════════ 3 · bilingual direction consistency ═════════ */
test("3a · the real case: «narrows the wide QRS» over «ويوسع QRS complex» is corrected", () => {
  const t = "Sodium bicarbonate narrows the wide QRS complex\nويوسع QRS complex";
  const r = checkDirections(t);
  assert.equal(r.fixes, 1);
  assert.ok(/ويضيّق QRS complex/.test(r.text) && !/يوسع/.test(r.text));
  assert.equal(r.warnings[0].en, "narrow"); assert.equal(r.warnings[0].ar, "widen");
  assert.equal(r.text.split("\n")[0], t.split("\n")[0], "the English line is untouched");
});
test("3b · every critical pair, both directions", () => {
  const cases = [
    ["It narrows QRS", "بيوسع QRS", /بيضيّق/], ["It widens QRS", "بيضيق QRS", /بيوسّع/],
    ["It lowers potassium", "بيرفع البوتاسيوم", /بيخفض/], ["It decreases heart rate", "بتزود ضربات القلب", /بتخفض/],
    ["It raises potassium", "بيخفض البوتاسيوم", /بيرفع/], ["It increases the heart rate", "بيقلل ضربات القلب", /بيرفع/],
  ];
  for (const [en, ar, want] of cases) { const r = checkDirections(`${en}\n${ar}`); assert.equal(r.fixes, 1, en); assert.match(r.text.split("\n")[1], want, en); }
});
test("3c · consistent pairs, negations, unrelated verbs and unequal counts are left alone", () => {
  for (const t of [
    "Sodium bicarbonate narrows the wide QRS\nبيضيّق الـ QRS complex",
    "It lowers BP\nبيخفض الضغط",
    "It does not widen QRS\nلا يوسع QRS",
    "It narrows QRS and lowers BP\nبيضيّق QRS",
    "The patient has dyspnea\nعنده ضيق في التنفس",
  ]) { const r = checkDirections(t); assert.equal(r.fixes, 0, t); assert.equal(r.text, t); }
});
test("3d · one line holding both languages; warning-only mode does not rewrite", () => {
  const line = "Bicarbonate narrows QRS يوسّع QRS";
  assert.equal(checkDirections(line).fixes, 1);
  const w = compareUnit("It raises K", "بيخفض K", { fix: false });
  assert.equal(w.warnings.length, 1); assert.equal(w.warnings[0].fixed, null); assert.equal(w.text, "بيخفض K");
});
test("3e · wired into the one-call polish pass and idempotent", () => {
  const f = P.polishField("Sodium bicarbonate narrows the wide QRS complex\nويوسع QRS complex");
  assert.equal(f.dirFixes, 1); assert.ok(/ويضيّق/.test(f.text));
  assert.equal(P.polishField(f.text).dirFixes, 0, "second pass changes nothing");
  const rep = P.polishReply({ basics: "Sodium bicarbonate narrows the wide QRS complex\nويوسع QRS complex" }, { system: "s", userText: "u" });
  assert.equal(rep.stats.dirFixes, 1);
});
