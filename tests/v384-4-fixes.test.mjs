/* v3.84.4 · the DKA item that blocked the whole reply and cost 53 s (v3.84.3):
   1  the lab extractor read the ANSWER OPTIONS: «3% hypertonic sodium chloride 100 mL» became «chloride = 100 mmol/L» and contradicted the patient's «chloride 93 mEq/L»
   2  in direct text the solver channel not re-finding every input in the Arabic explanation switched the calculation off («solver na, hco3»)
   3  every unconfirmed input / ambiguous reading BLOCKED the reply and bought an escalation (53 s) — instead of a calm review note
   4  raw English diagnostics («ag: source complete; solver na, hco3», «The same source contains multiple non-equivalent readings …») reached the student's screen */
import test from "node:test";
import assert from "node:assert/strict";
import * as R from "../src/lib/router.js";
import * as Q from "../src/lib/quota.js";
import * as Ring from "../src/lib/keyring.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import * as C from "../src/lib/config.js";
import { __resetGuard } from "../src/lib/guard.js";
import { createAnalysis } from "../src/lib/analysis.js";
import { splitStemAndOptions, stemOf } from "../src/lib/stem-split.js";
import { extractMeasurements, compoundNameSpans, isDoseTail } from "../src/lib/clinical-measurements.js";
import { extractLabelledClinicalData, parseClinicalData, auditClinicalCalculations, isBlockingConflict, blocksClinicalSynthesisForCalculationConflict, renderClinicalCalculationConflictForStudent, renderClinicalAuditForStudent, groundedInSource } from "../src/lib/clinical-calculations.js";
import { assessSolve, banner } from "../src/lib/solvecheck.js";
import { postCheck } from "../src/lib/one-call-check.js";
import { studentSafeLine, isRawDiagnostic, debugEntries, clearDebug } from "../src/lib/debuglog.js";
import fs from "node:fs";

/* ── the DKA item of the failed test ── */
const STEM = "A 24-year-old with type 1 diabetes presents with vomiting and abdominal pain. Glucose 540 mg/dL, sodium 129 mEq/L, potassium 5.9 mEq/L, chloride 93 mEq/L, bicarbonate 8 mEq/L, pH 7.12, PaCO2 22 mmHg, albumin 4 g/dL, BP 92/58 mmHg, HR 118/min.\nCalculate the anion gap first. Which is the most appropriate next step?";
const OPTIONS = "A) 3% hypertonic sodium chloride 100 mL bolus\nB) sodium bicarbonate 100 mEq IV push\nC) Normal saline 1 L/hr, then insulin 0.1 units/kg/hr once potassium is confirmed\nD) potassium chloride 40 mEq in 1 L; calcium gluconate 1 g; magnesium sulfate 2 g";
const FULL = `${STEM}\n${OPTIONS}`;
const EN_DEBUG = /source complete|solver\s+(?:na|hco3|chloride)|non-equivalent|independently confirmed|single extraction|re-?read the source/i;
const LATIN_ONLY = (line) => !/[\u0600-\u06FF]/.test(line);

/* ═════════ 1 · stem ≠ options ═════════ */
test("1a · the options are cut from the stem; the stem keeps its own question line", () => {
  const sp = splitStemAndOptions(FULL);
  assert.equal(sp.hasOptions, true);
  assert.equal(sp.stem, STEM.trim());
  assert.ok(/sodium chloride 100 mL/.test(sp.options) && !/chloride 93/.test(sp.options));
  assert.equal(stemOf(FULL), STEM.trim());
});
test("1b · what is NOT an option block stays in the stem (a lone «A.» line, a text without options, a lab list)", () => {
  assert.equal(splitStemAndOptions("A. The patient was admitted with sodium 129 mEq/L.").hasOptions, false);
  assert.equal(stemOf(STEM), STEM.trim());
  assert.equal(stemOf("Labs: K: 5.1, Na: 129, Cl: 93"), "Labs: K: 5.1, Na: 129, Cl: 93");
});
test("1c · a one-line option list, wrapped options, blank lines between options, bold / parenthesised letters", () => {
  assert.equal(stemOf("Sodium 129 mEq/L. Next step? A) sodium chloride 100 mL B) insulin 0.1 units/kg/hr C) bicarbonate 100 mEq"), "Sodium 129 mEq/L. Next step?");
  assert.equal(stemOf("Chloride 93 mEq/L.\nA) give 3% sodium\n   chloride 100 mL over 1 hour\nB) insulin"), "Chloride 93 mEq/L.");
  assert.equal(stemOf("Chloride 93 mEq/L.\nA) one\n\nB) two\n\nC) three"), "Chloride 93 mEq/L.");
  assert.equal(stemOf("Chloride 93 mEq/L.\n**A.** one\n**B.** two\n(C) three"), "Chloride 93 mEq/L.");
  assert.equal(stemOf("Chloride 93 mEq/L.\nOptions:\nA) x\nB) y"), "Chloride 93 mEq/L.");
});
test("1d · a document with several questions keeps EVERY stem (only the option blocks are removed)", () => {
  const doc = "1. Sodium 129 mEq/L and chloride 93 mEq/L. Next?\nA) sodium chloride 100 mL\nB) insulin\n\n2. Potassium 5.9 mEq/L. Next?\nA) potassium chloride 20 mEq\nB) calcium gluconate 1 g\n\nأسئلة أخرى: الصوديوم 140";
  const stem = stemOf(doc);
  assert.ok(/chloride 93/.test(stem) && /Potassium 5\.9/.test(stem) && /الصوديوم 140/.test(stem));
  assert.ok(!/sodium chloride 100 mL|potassium chloride 20 mEq|calcium gluconate/.test(stem));
});
test("1e · readings and vital signs are taken from the stem ONLY: the option text changes nothing", () => {
  const full = extractLabelledClinicalData(FULL), stemOnly = extractLabelledClinicalData(STEM);
  assert.equal(full, stemOnly, "identical extraction with and without the options");
  assert.ok(/chloride=93 mEq\/L/.test(full) && !/chloride=100/.test(full));
  assert.ok(/sbp=92/.test(full) && /dbp=58/.test(full) && /hr=118/.test(full), "vital signs from the stem");
  assert.ok(/na=129/.test(full) && /hco3=8/.test(full) && /potassium=5\.9/.test(full));
  const optionsOnly = extractLabelledClinicalData(`A) 3% hypertonic sodium chloride 100 mL\nB) sodium bicarbonate 100 mEq\nC) potassium 20 mEq/L in 1 L`);
  assert.equal(optionsOnly, "", "nothing at all is read from options");
});
test("1f · a number that sits only in an option is never «grounded» as a patient value", () => {
  assert.equal(groundedInSource(FULL, "chloride", 100), false);
  assert.equal(groundedInSource(FULL, "chloride", 93), true);
});

/* ═════════ 2 · NAME guard ═════════ */
test("2a · salt / fluid / drug names are never analyte labels (the extractor itself, with NO stem split)", () => {
  for (const t of ["sodium chloride 100 mL", "3% hypertonic sodium chloride 100 mL", "potassium chloride 40 mEq", "calcium chloride 1 g", "calcium gluconate 1 g", "sodium bicarbonate 100 mEq", "magnesium sulfate 2 g", "sodium-chloride 0.9% 250 mL", "Sodium Bicarbonate 50 mEq/50 mL", "potassium chloride 20 mEq/L in 1 L", "sodium chloride 120", "potassium chloride 4.0"]) {
    assert.deepEqual(extractMeasurements(t).measurements, [], `no reading from «${t}»`);
  }
  assert.ok(compoundNameSpans("sodium chloride and potassium chloride").length === 2);
});
test("2b · the real reading next to a fluid name survives (name guard removes only the name)", () => {
  const m = extractMeasurements("Chloride 93 mEq/L after sodium chloride 0.9% 100 mL; sodium 129 mEq/L; potassium 5.9 mEq/L (potassium chloride was held).").measurements;
  assert.deepEqual(m.map((x) => [x.key, x.value]), [["chloride", 93], ["na", 129], ["potassium", 5.9]]);
});

/* ═════════ 3 · UNIT guard ═════════ */
test("3a · a number followed by a volume / dose / rate / route is never a blood electrolyte reading", () => {
  for (const t of ["chloride 100 mL", "sodium 100 mL", "bicarbonate 100 mEq", "bicarbonate 50 mL", "potassium 20 mEq", "potassium 20 mEq IV", "sodium 3%", "sodium 154 mEq in 1 L", "chloride 100 mg", "potassium 10 mmol", "sodium 1 g", "bicarbonate 150 units", "potassium 20 mL/hr", "sodium 100 mL/hr", "chloride 100 IV", "sodium 150 over 30 minutes", "bicarbonate 100 bolus", "potassium 40 infusion", "Na 154 mEq/L in D5W"]) {
    assert.deepEqual(extractMeasurements(t).measurements, [], `«${t}» is not a reading`);
  }
  assert.equal(isDoseTail(" mL"), true); assert.equal(isDoseTail(" mEq/L"), false); assert.equal(isDoseTail(" mmol/L"), false);
});
test("3b · real readings in either spelling of the unit are still read", () => {
  const m = extractMeasurements("Sodium 129 mmol/L, chloride 93 mEq/L, bicarbonate 8 meq/L, K 5.9 mmol/L; Na 140, Cl 100, HCO3 24, K 4.2").measurements;
  assert.deepEqual(m.map((x) => `${x.key}=${x.value}`), ["na=129", "chloride=93", "hco3=8", "potassium=5.9", "na=140", "chloride=100", "hco3=24", "potassium=4.2"]);
});
test("3c · the structured key=value path has the same unit guard", () => {
  assert.equal(parseClinicalData("chloride=100 mL; sodium=129 mmol/L").chloride, undefined);
  assert.equal(parseClinicalData("chloride=100 mL; sodium=129 mmol/L").na.value, 129);
  assert.equal(parseClinicalData("potassium=20 mEq").potassium, undefined);
});

/* ═════════ 4 · the catastrophe itself: no phantom conflict, no block ═════════ */
const auditOf = (over = {}) => {
  const ext = extractLabelledClinicalData(over.source ?? FULL);
  return auditClinicalCalculations({
    dataText: "sodium=129 mEq/L; chloride=93 mEq/L", secondaryDataText: [ext], authorityDataText: ext, sourceText: over.source ?? FULL, modelDataText: "sodium=129 mEq/L; chloride=93 mEq/L", requireAuthorityInputs: true,
    narrative: "AG = 129 − (93 + 8) = 28", answerText: "C) saline then insulin", calcText: "AG = 129 − (93 + 8) = 28", contextText: `${over.source ?? FULL} anion gap`, requiresCalculation: true, ...over.audit,
  });
};
test("4a · «chloride 93 mEq/L» in the stem + «3% hypertonic sodium chloride 100 mL», «sodium bicarbonate 100 mEq», «0.1 units/kg/hr» in the options → NO conflict, AG computed, nothing blocked", () => {
  const a = auditOf({ audit: { sourceIsDirectText: true } });
  assert.deepEqual(a.conflicts, [], JSON.stringify(a.conflicts));
  assert.equal(a.results.find((r) => r.id === "ag").value, 28);
  assert.equal(a.conflicts.some(isBlockingConflict), false);
  assert.equal(blocksClinicalSynthesisForCalculationConflict(a, true), false);
});
test("4b · the SAME item in the v3.84.3 shape (no direct-text flag, solver channel incomplete) no longer produces a phantom chloride conflict", () => {
  const a = auditOf();
  assert.ok(!a.conflicts.some((c) => /chloride/.test(c.code) && /ambiguous|mismatch/.test(c.code)), "no within-source / extraction conflict for chloride");
  assert.equal(a.conflicts.some(isBlockingConflict), false);
  assert.equal(blocksClinicalSynthesisForCalculationConflict(a, true), false);
});
test("4c · assessSolve: tier is not LOW, no flag, no banner for the DKA item", () => {
  const brief = "PREMISE: DKA, anion gap 28.\nANSWER: C\nTYPE: calculation\nKEYWORD: first\nCONCEPTS: anion gap\nDATA: sodium=129 mEq/L; chloride=93 mEq/L\nOPTIONS:\nA) ❌ no\nB) ❌ no\nC) ✅ fluids, then insulin\nD) ❌ no\nCALC: AG = 129 − (93 + 8) = 28\nCONFIDENCE: high";
  const a = assessSolve({ raw: brief, stem: FULL, sourceDataText: extractLabelledClinicalData(FULL), sourceIsDirectText: true });
  assert.notEqual(a.tier, "LOW"); assert.deepEqual(a.flags, []); assert.equal(banner(a, "ar"), null);
  assert.equal(a.clinicalCalculationAudit.conflicts.length, 0);
});

/* ═════════ 5 · direct text: the stem is enough ═════════ */
test("5a · direct text: the solver DATA channel is missing HCO₃ and albumin → AG / corrected AG are still confirmed and shown (the stem is the source of truth)", () => {
  const a = auditOf({ audit: { dataText: "sodium=129 mEq/L", modelDataText: "sodium=129 mEq/L", secondaryDataText: [], sourceIsDirectText: true } });
  assert.deepEqual(a.conflicts, [], JSON.stringify(a.conflicts));
  assert.ok(a.results.some((r) => r.id === "ag" && r.value === 28));
  assert.ok(renderClinicalAuditForStudent(a, "ar").includes("28"), "the calculation section is rendered");
});
test("5b · direct text: a solver copy that DIFFERS from the stem does not override it (the stem value is used; only a quiet log note)", () => {
  const a = auditOf({ audit: { dataText: "sodium=140 mEq/L; chloride=93 mEq/L; hco3=8 mEq/L", modelDataText: "sodium=140 mEq/L; chloride=93 mEq/L; hco3=8 mEq/L", sourceIsDirectText: true, calcText: "AG = 129 − (93 + 8) = 28", narrative: "AG = 28" } });
  assert.equal(a.results.find((r) => r.id === "ag").value, 28, "computed from the stem's sodium 129");
  assert.ok(a.conflicts.some((c) => c.code === "solver-reading-differs-na" && c.impact === "advisory" && c.severity === "low"));
  assert.equal(a.conflicts.some(isBlockingConflict), false);
});
test("5c · a mmol/L vs mEq/L spelling of the same sodium is not a disagreement at all", () => {
  const a = auditOf({ audit: { sourceIsDirectText: true, dataText: "sodium=129 mmol/L; chloride=93 mmol/L; hco3=8 mmol/L", modelDataText: "sodium=129 mmol/L; chloride=93 mmol/L; hco3=8 mmol/L" } });
  assert.deepEqual(a.conflicts, [], JSON.stringify(a.conflicts));
  const b = auditOf({ dataText: "sodium=129 mmol/L; chloride=93 mmol/L; hco3=8 mmol/L", modelDataText: "sodium=129 mmol/L; chloride=93 mmol/L; hco3=8 mmol/L" });
  assert.ok(!b.conflicts.some((c) => /^(?:extraction|within-source|solver-reading)/.test(c.code)), "same reading, two unit spellings: no cross-channel disagreement even in image mode");
});
test("5d · direct text, but the STEM really lacks an input: that formula is withheld, nothing is blocked", () => {
  const src = "Sodium 129 mEq/L and chloride 93 mEq/L in DKA. Calculate the anion gap.\nA) x\nB) y";
  const a = auditOf({ source: src, audit: { sourceIsDirectText: true, calcText: "AG = 129 − 93 − 8 = 28", narrative: "AG = 28" } });
  assert.equal(a.results.some((r) => r.id === "ag"), false);
  assert.equal(a.conflicts.some(isBlockingConflict), false);
  assert.equal(blocksClinicalSynthesisForCalculationConflict(a, true), false);
});

/* ═════════ 6 · graceful degradation: advisory ≠ block; a PROVEN math conflict still blocks ═════════ */
test("6a · an ambiguous reading IN THE STEM (two different chlorides, no time cue) withholds that key's formulas but never blocks", () => {
  const src = "DKA: sodium 129 mEq/L, chloride 93 mEq/L, bicarbonate 8 mEq/L. Later the chloride 101 mEq/L was reported. Calculate the anion gap.\nA) x\nB) y";
  const a = auditOf({ source: src, audit: { sourceIsDirectText: true } });
  const amb = a.conflicts.filter((c) => /^within-source-/.test(c.code));
  for (const c of amb) { assert.equal(c.impact, "advisory"); assert.equal(isBlockingConflict(c), false); }
  assert.equal(blocksClinicalSynthesisForCalculationConflict(a, true), false);
  assert.equal(a.results.some((r) => r.id === "ag"), false, "no AG is shown from an ambiguous chloride");
});
test("6b · image source, solver channel incomplete: the AG is withheld, the answer is NOT cleared, tier is not LOW, and the student sees ONE calm Arabic line", () => {
  const brief = "PREMISE: DKA.\nANSWER: C\nTYPE: calculation\nKEYWORD: first\nCONCEPTS: anion gap\nDATA: sodium=129 mEq/L\nOPTIONS:\nA) ❌ no\nB) ❌ no\nC) ✅ fluids, then insulin\nD) ❌ no\nCALC: AG = 129 − (93 + 8) = 28\nCONFIDENCE: high";
  clearDebug();
  const a = assessSolve({ raw: brief, stem: FULL, sourceDataText: extractLabelledClinicalData(FULL), sourceIsDirectText: false });
  assert.equal(a.clinicalCalculationAudit.conflicts.some(isBlockingConflict), false);
  assert.notEqual(a.tier, "LOW"); assert.deepEqual(a.flags, []);
  const b = banner(a, "ar");
  assert.ok(b, "a calm review note is shown");
  assert.equal(b.why.length, 1); assert.ok(/[\u0600-\u06FF]/.test(b.why[0]));
  for (const line of [b.head, b.likely, ...b.why]) assert.ok(!EN_DEBUG.test(line), line);
  assert.ok(debugEntries().some((e) => /calc-advisory/.test(e.tag) && EN_DEBUG.test(e.detail)), "the English detail went to the debug log");
});
test("6c · a PROVEN contradiction in the model's own result still blocks: AG reported 20, recomputed 28", () => {
  const a = auditOf({ audit: { sourceIsDirectText: true, calcText: "AG = 129 − (93 + 8) = 20", narrative: "The anion gap = 20 mmol/L", answerText: "C) anion gap = 20" } });
  const hard = a.conflicts.filter(isBlockingConflict);
  assert.ok(hard.some((c) => /^reported-ag-/.test(c.code)), JSON.stringify(a.conflicts.map((c) => c.code)));
  assert.equal(blocksClinicalSynthesisForCalculationConflict(a, true), true);
  const ar = renderClinicalCalculationConflictForStudent(a, "ar");
  assert.ok(/28/.test(ar) && /20/.test(ar), "the Arabic text carries the real numbers");
  assert.ok(ar.split("\n").every((l) => !l.trim() || !LATIN_ONLY(l) || /^\s*(?:-\s*)?\*\*[^*]+\*\*/.test(l) || /^##/.test(l)), ar);
  assert.ok(!EN_DEBUG.test(ar));
  const brief = "PREMISE: DKA.\nANSWER: C\nTYPE: calculation\nKEYWORD: first\nCONCEPTS: anion gap\nDATA: sodium=129 mEq/L; chloride=93 mEq/L\nOPTIONS:\nA) ❌ no\nB) ❌ no\nC) ✅ anion gap = 20\nD) ❌ no\nCALC: AG = 129 − (93 + 8) = 20\nCONFIDENCE: high";
  const as = assessSolve({ raw: brief, stem: FULL, sourceDataText: extractLabelledClinicalData(FULL), sourceIsDirectText: true });
  assert.equal(as.tier, "LOW");
  const b = banner(as, "ar");
  for (const line of [b.head, b.likely, ...b.why]) assert.ok(!EN_DEBUG.test(line) && !LATIN_ONLY(line), line);
});

/* ═════════ 7 · no raw English diagnostic on the student's screen ═════════ */
test("7a · the debug filter: raw diagnostics and English-only lines are refused on an Arabic screen, Arabic lines pass", () => {
  assert.equal(isRawDiagnostic("ag: source complete; solver na, hco3"), true);
  assert.equal(isRawDiagnostic("The same source contains multiple non-equivalent readings for chloride"), true);
  clearDebug();
  assert.equal(studentSafeLine("ag: source complete; solver na, hco3", true), "");
  assert.equal(studentSafeLine("Some English only sentence", true), "");
  assert.equal(studentSafeLine("راجع الأرقام بنفسك", true), "راجع الأرقام بنفسك");
  assert.equal(studentSafeLine("Double-check the numbers", false), "Double-check the numbers", "an English screen may show English");
  assert.equal(debugEntries().length, 2);
});
test("7b · the banner of a v3.84.3-style conflict set (raw flags + English concerns) shows Arabic lines only", () => {
  const a = { tier: "LOW", answer: "", letters: [], runnerUp: null, perOption: [], perOptionAdvice: false, format: "mcq", reasons: [], issues: [], concerns: [{ code: "x", en: "Inputs required … not independently confirmed: ag: source complete; solver na, hco3.", ar: "Inputs required … not independently confirmed: ag: source complete; solver na, hco3." }, { code: "formula-inputs-unconfirmed", en: "x", ar: "بعض أرقام الحساب ما اتأكدتش" }],
    flags: [{ code: "clinical-calculation", msg: "The same source contains multiple non-equivalent readings for chloride" }, { code: "other", msg: "ag: source complete; solver na, hco3" }] };
  const b = banner(a, "ar");
  assert.deepEqual(b.why, ["بعض أرقام الحساب ما اتأكدتش"]);
});
test("7c · clinical-safety conflicts written in English still reach the student as ONE Arabic line", () => {
  const a = { tier: "LOW", answer: "", letters: [], runnerUp: null, perOption: [], perOptionAdvice: false, format: "mcq", reasons: [], issues: [], concerns: [{ code: "s", en: "x", ar: "A high-impact safety conflict was detected." }], flags: [{ code: "s", msg: "A high-impact safety conflict was detected." }], clinicalSafetyAudit: { triggered: true, status: "blocked", conflicts: [{ code: "s", severity: "critical", message: "A high-impact safety conflict was detected." }], advisories: [] } };
  const b = banner(a, "ar");
  assert.equal(b.why.length, 1); assert.ok(/[\u0600-\u06FF]/.test(b.why[0]));
});
test("7d · the Arabic student renderer never prints the English message of a conflict (only a generic Arabic sentence, or the real numbers)", () => {
  const audit = { triggered: true, results: [], conflicts: [{ code: "reported-ag-mismatch", severity: "high", message: "ENGLISH-DEBUG-DETAIL ag: source complete; solver na" }] };
  const ar = renderClinicalCalculationConflictForStudent(audit, "ar");
  assert.ok(!/ENGLISH-DEBUG-DETAIL|source complete/.test(ar), ar);
  assert.ok(ar.includes("الحساب المستقل كشف تعارضًا"), "the generic Arabic sentence");
  assert.equal(renderClinicalCalculationConflictForStudent({ triggered: true, results: [], conflicts: [{ code: "x", impact: "advisory", message: "ENGLISH" }] }, "ar"), "", "an advisory finding is never rendered as a blocking audit");
  assert.ok(debugEntries().some((e) => /calc-conflict/.test(e.tag) && /ENGLISH-DEBUG-DETAIL/.test(e.detail)), "the detail is in the debug log");
});

/* ═════════ 8 · no needless escalation ═════════ */
test("8a · a value the model COMPUTED (anion gap, Winter's, osmolality …) in DATA is not a «number the source never gave»", () => {
  const reply = { answer_letter: "C", short_rationale: "Treat DKA.", why_ar: "علاج DKA", ask: "", decode: "", basics: "", steps: "", options: "- **C) Saline** — x\n- **A) x** — y", vary: "", memo: "", tricks: "", type: "calculation", keyword: "first", concepts: "", conf: "high", calc: "AG = 129 − 93 − 8 = 28" };
  for (const data of ["sodium=129 mEq/L; chloride=93 mEq/L; anion gap=28 mEq/L", "AG=28", "Winter expected PaCO2=20 mmHg", "calculated osmolality=300 mOsm/kg", "corrected sodium=135 mEq/L"]) {
    const r = postCheck({ ...reply, data }, { stem: FULL });
    assert.ok(!r.issues.some((i) => i.code === "data-not-in-source"), data);
    assert.equal(r.escalate, false, data);
  }
});
test("8b · an invented PATIENT value in DATA still escalates (the safety net is unchanged)", () => {
  const r = postCheck({ answer_letter: "C", short_rationale: "x", why_ar: "x", options: "- **C) Saline** — x", type: "MCQ", data: "sodium=111 mEq/L", calc: "", conf: "high" }, { stem: FULL });
  assert.ok(r.issues.some((i) => i.code === "data-not-in-source") && r.escalate);
});

/* ═════════ 9 · end to end through createAnalysis (the real one-request path) ═════════ */
const enc = new TextEncoder(); const log = []; let behaviour = {};
const fresh = () => { log.length = 0; behaviour = {}; R.__resetRouter(); Q.__resetQuota(); Q.__setClock(null); window.localStorage.clear(); Ring.__resetKeyring(); Ring.__setClock(); setExtKeys({}); setEnginePrefs({ mode: "auto" }); __resetGuard(); return "AIzaFX" + String(Math.random()).slice(2, 14); };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url); if (!/streamGenerateContent/.test(u)) return new Response(JSON.stringify({ models: [] }), { status: 200 });
  const model = (u.match(/models\/([^:?]+)/) || [])[1], body = JSON.parse(init.body); log.push({ model, body, at: Date.now() });
  const b = (behaviour[model] || (() => ({ reply: "{}" })))(body, log.filter((l) => l.model === model).length);
  const text = typeof b.reply === "string" ? b.reply : JSON.stringify(b.reply);
  return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, thoughtsTokenCount: 1, candidatesTokenCount: 1 } })}\r\n\r\n`)); c.close(); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
};
const dkaReply = (over = {}) => ({
  answer_letter: "C", short_rationale: "In DKA start isotonic fluids, then insulin once potassium is known.", why_ar: "في الـ DKA بنبدأ بالمحاليل المتعادلة وبعدين الأنسولين بعد ما نتأكد من البوتاسيوم.",
  ask: "- Priority — أولويات", decode: "- **Calculate the anion gap first** — احسب الفجوة الأنيونية الأول",
  basics: "**Anion gap** — الفرق بين الكاتيونات والأنيونات اللي مش بنقيسها.\n- تشبيه: زي ميزانية فيها بند مش مكتوب.",
  steps: "1. احسب الفجوة: 129 − (93 + 8) = 28.\n2. الفجوة عالية يعني حموضة أيضية بفجوة عالية.\n3. ابدأ المحاليل وبعدها الأنسولين.",
  options: "- **A) 3% hypertonic sodium chloride 100 mL bolus** — مش مناسب\n- **B) sodium bicarbonate 100 mEq IV push** — مش مناسب لأن الـ pH فوق 6.9\n- **C) Normal saline 1 L/hr, then insulin 0.1 units/kg/hr once potassium is confirmed** — ده المطلوب\n- **D) potassium chloride 40 mEq in 1 L; calcium gluconate 1 g; magnesium sulfate 2 g** — مش المطلوب دلوقتي",
  vary: "", memo: "", tricks: "- **Insulin trap:** الأنسولين بعد ما البوتاسيوم يتأكد.", type: "calculation", keyword: "first", concepts: "DKA; anion gap",
  data: "sodium=129 mEq/L; chloride=93 mEq/L", calc: "AG = 129 − (93 + 8) = 28", conf: "high", ...over,
});
const PROFILE = { discipline: "nursing", country: "US" };
const isReason = (l) => l.body.generationConfig?.responseSchema?.propertyOrdering?.[0] === "answer_letter";
function analyse({ key, stem = FULL, onlyOnce = true }) {
  return new Promise((resolve, reject) => {
    const out = { reason: null, tricks: null, done: {}, trusts: [] }; const t = setTimeout(() => reject(new Error("timed out")), 8000);
    createAnalysis({ kind: "question", history: [], doc: { kind: "text", name: "q.txt", text: stem }, extra: "", chips: [], apiKey: key, modeId: "balanced", profile: PROFILE,
      onUpdate: (n, d) => { if (n === "reason" && d && d.explanation) { out.reason = d.explanation; out.tricks = d.tricks; } },
      onTrust: (x) => { out.trusts.push(x); },
      onDone: (n, m) => { out.done[n] = m; if (out.done.reason && out.done.words) { clearTimeout(t); resolve(out); } }, onError: (n, e) => { clearTimeout(t); reject(new Error(`${n}: ${e && e.message}`)); } }).start();
  });
}
test("9a · THROUGH createAnalysis: the DKA item with fluids / bicarbonate / insulin in the options → one request, no escalation, the explanation is shown, the AG is confirmed", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: dkaReply() } : { reply: "{}" });
    behaviour["gemini-3.6-flash"] = () => ({ reply: dkaReply({ short_rationale: "ESCALATED" }) });
    const t0 = Date.now();
    const out = await analyse({ key });
    assert.equal(log.filter(isReason).length, 1, "ONE reasoning request");
    assert.equal(out.done.reason.escalated, false); assert.deepEqual(out.done.reason.firstIssues, []);
    assert.ok(out.reason && out.reason.length > 300, "the explanation is on screen");
    assert.ok(!/تم إيقاف الشرح|لم يتم اعتماد الإجابة|withheld|not cleared/.test(out.reason), "nothing is withheld");
    assert.ok(/28/.test(out.reason), "the anion gap is there");
    assert.ok(out.tricks && /Insulin trap/.test(out.tricks), "the tricks are not wiped");
    assert.ok(!out.reason.includes("ESCALATED"));
    assert.ok(!EN_DEBUG.test(out.reason));
    const fin = out.trusts.find((x) => x.phase === "final");
    assert.ok(fin && !fin.clinicalSynthesisBlocked, "the clinical synthesis is not blocked");
    if (fin && fin.banner) for (const line of [fin.banner.head, fin.banner.likely, ...(fin.banner.why || [])]) assert.ok(!EN_DEBUG.test(line) && !LATIN_ONLY(line), line);
    assert.ok(Date.now() - t0 < 3000, "no second request, so no extra wait");
  } finally { C.FLAGS.oneCall = false; }
});
test("9b · THROUGH createAnalysis: the solver DATA channel lists only some inputs (no HCO₃, no albumin) → still shown, still one request", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: dkaReply({ data: "sodium=129 mEq/L" }) } : { reply: "{}" });
    const out = await analyse({ key });
    assert.equal(log.filter(isReason).length, 1); assert.equal(out.done.reason.escalated, false);
    assert.ok(out.reason && !/تم إيقاف الشرح|لم يتم اعتماد الإجابة/.test(out.reason));
    const fin = out.trusts.find((x) => x.phase === "final");
    assert.ok(fin && !fin.clinicalSynthesisBlocked);
    if (fin && fin.banner) for (const line of [fin.banner.head, fin.banner.likely, ...(fin.banner.why || [])]) assert.ok(!EN_DEBUG.test(line) && !LATIN_ONLY(line), line);
  } finally { C.FLAGS.oneCall = false; }
});
test("9c · THROUGH createAnalysis: a model that reports a WRONG anion gap (20) is still stopped, in Arabic, with the real numbers", async () => {
  C.FLAGS.oneCall = true;
  try {
    const key = fresh();
    const wrong = dkaReply({ steps: "1. احسب الفجوة: 129 − (93 + 8) = 20.\n2. الفجوة 20 يعني حموضة أيضية.\n3. ابدأ المحاليل.", calc: "AG = 129 − (93 + 8) = 20", short_rationale: "The anion gap = 20 mmol/L, so DKA with fluids first." });
    behaviour["gemini-3.5-flash-lite"] = (b) => (b.generationConfig.responseSchema ? { reply: wrong } : { reply: "{}" });
    behaviour["gemini-3.6-flash"] = () => ({ reply: wrong });
    const out = await analyse({ key });
    const fin = out.trusts.find((x) => x.phase === "final");
    assert.ok(fin && fin.banner, "a banner is shown for a proven math conflict");
    for (const line of [fin.banner.head, fin.banner.likely, ...(fin.banner.why || [])]) assert.ok(!EN_DEBUG.test(line) && !LATIN_ONLY(line), line);
  } finally { C.FLAGS.oneCall = false; }
});

/* ═════════ 10 · version ═════════ */
test("10 · the package is v3.84.4 or later (package.json and the lock file agree; the newest release pins its own number)", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(fs.readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const patch = (v) => Number(String(v).split(".")[2]);
  assert.ok(pkg.version.startsWith("3.84.") && patch(pkg.version) >= 4); assert.equal(lock.version, pkg.version); assert.equal(lock.packages[""].version, pkg.version);
  assert.ok(/v384-4-fixes\.test\.mjs/.test(pkg.scripts.test), "the new test file is part of npm test");
});
