import test from "node:test";
import assert from "node:assert/strict";
import { needsCalculation } from "../src/lib/calc-gate.js";
import { assessSolve } from "../src/lib/solvecheck.js";
import { mergeReason, cleanField } from "../src/lib/one-call-check.js";
import { repairArabic, stripLeaks } from "../src/lib/guard.js";
import { auditClinicalCalculations } from "../src/lib/clinical-calculations.js";
import { ARABIC_RULE } from "../src/lib/text.js";

test("calc gate: a quoted standard dose is not a calculation; real calculations still are", () => {
  assert.equal(needsCalculation({ question: "Give amiodarone 150 mg over 10 minutes. Which action is correct?", reply: "150 mg over 10 minutes as ordered" }), false);
  assert.equal(needsCalculation({ question: "Order 1000 mg, available 250 mg/5 mL. How many mL?" }), true);
  assert.equal(needsCalculation({ reply: "15 mg/kg × 70 kg = 1050 mg" }), true);
  assert.equal(needsCalculation({ calc: "AG = 129 mmol/L" }), true);
});
test("calc gate: the audit is skipped (no conflicts, not triggered) when no calculation is involved", () => {
  const a = auditClinicalCalculations({ requiresCalculation: false, narrative: "AG = 129 mmol/L" });
  assert.equal(a.triggered, false); assert.equal(a.conflicts.length, 0);
});
test("calc gate: a dose item raises no banner", () => {
  const raw = "PREMISE: standard dose\nANSWER: B\nTYPE: pharmacology\nKEYWORD: first\nOPTIONS:\nA) ❌ no\nB) ✅ give 150 mg over 10 minutes\nCONFIDENCE: high";
  const a = assessSolve({ raw, stem: "Amiodarone 150 mg over 10 minutes is ordered. Which is correct?\nA) x\nB) give 150 mg over 10 minutes" });
  assert.ok(!a.flags.some((f) => /calc/.test(f.code)));
});
test("answer section: the English sentence appears once", () => {
  const en = "Amiodarone is given over 10 minutes.";
  assert.equal((mergeReason(en, `${en} بيتدي على 10 دقايق — ${en}`).match(/Amiodarone is given/g) || []).length, 1);
  assert.equal(mergeReason(en, en), en);
});
test("template labels never reach the student", () => {
  const t = cleanField("- **Question type and goal:** priority — أولوية\n- Exam topic category: Cardiology (القلب)");
  assert.ok(!/question type|exam topic/i.test(t)); assert.match(t, /priority/); assert.match(t, /Cardiology/);
  const g = stripLeaks("- Question type and goal: priority — أولوية", null).text;
  assert.ok(!/question type/i.test(g));
});
test("guard: general hamzat-wasl and final-hamza rules fix errors and leave real words", () => {
  const fix = { "أزرقاق": "ازرقاق", "أحمرار": "احمرار", "أنسداد": "انسداد", "أرتفاع": "ارتفاع", "أنخفاض": "انخفاض", "أستخدام": "استخدام", "أضطراب": "اضطراب", "بداء العلاج": "بدء العلاج", "بطئ": "بطء" };
  for (const [i, o] of Object.entries(fix)) assert.equal(repairArabic(i).text, o);
  for (const w of ["أنفاس", "أستاذ", "أستراليا", "أسطوانة", "إنذار", "إمبراطور", "شاطئ", "قارئ", "سيئ", "بداء السكري"]) assert.equal(repairArabic(w).text, w);
});
test("prompt: the compound-term rule is present", () => {
  assert.match(ARABIC_RULE, /COMPOUND TERMS/);
});
