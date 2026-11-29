/* v3.84.7 · three findings of the advanced break test on v3.84.6 (salicylate toxicity, negative polarity «CONTRAINDICATED»)
   1  the lab range matcher ignored chemical symbols: «K=2.8 mmol/L» / «Cl=114 mmol/L» got no card, «potassium=» / «chloride=» did   → symbol synonyms, boundary-safe (kb/ranges.js)
   2  «✅ الإجابة الصح» was ONE bullet with 5 sentences joined by « — » (the Arabic reason, then its English translation, twice)   → one English line + one Arabic line, duplicates dropped
   3  «بي اتش / بي إتش / البي اتش» → pH, «معمعوية» → «معوية» (nursing-dict.js)
   4  tests/v384-2-thinking-floor.test.mjs read `new URL(..).pathname` (a «/C:/…» path on Windows) → fileURLToPath */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../src/lib/trust.js";
import { rangeInfo, symbolFactIds } from "../src/lib/kb/ranges.js";
import { assessSolve } from "../src/lib/solvecheck.js";
import { makeBrief, composeLesson, splitReason, reasonPieces, mergeReason } from "../src/lib/one-call-check.js";
import { untangleLine } from "../src/lib/one-call-polish.js";
import { fixBadForms, normalizeEcgTerms, hasBadForm } from "../src/lib/nursing-dict.js";
import { layout } from "../src/lib/emphasis.js";
import { parseBlocks } from "../src/lib/blocks.js";

const GEN = { discipline: "general", exam: "", region: "" };
await T.ensureKb(GEN);
const st = (s) => { const i = rangeInfo(s, null, GEN); return i ? `${i.analyte}:${[...i.statuses].join("/")}` : null; };

/* ═════════ 1 · chemical symbols in the reference-range matcher ═════════ */
test("1a · the real DATA line: Na / Cl / K get the same cards as the long names", () => {
  assert.equal(st("Na=138 mmol/L"), "sodium:normal");
  assert.equal(st("Cl=114 mmol/L"), "chloride:high");
  assert.equal(st("K=2.8 mmol/L"), "potassium:low");
  assert.equal(st("potassium=2.8 mmol/L"), st("K=2.8 mmol/L"));
  assert.equal(st("chloride=114 mmol/L"), st("Cl=114 mmol/L"));
});
test("1b · all the standard symbols (with charges and separators), both directions of status", () => {
  const cases = [["Na+ 150 mEq/L", "sodium:high"], ["Na: 128 mmol/L", "sodium:low"], ["K+ 6.2 mmol/L", "potassium:high"], ["Cl- 90 mmol/L", "chloride:low"],
    ["Ca=1.9 mmol/L", "calcium:low"], ["Ca 2.9 mmol/L", "calcium:high"], ["Mg 0.4 mmol/L", "magnesium:low"], ["Mg2+ 1.4 mmol/L", "magnesium:high"],
    ["Glu=250 mg/dL", "fasting glucose:high"], ["Cr=2.4 mg/dL", "creatinine:high"], ["SCr: 1.0 mg/dL", "creatinine:normal"], ["Alb=2.1 g/dL", "albumin:low"]];
  for (const [s, want] of cases) assert.equal(st(s), want, s);
  assert.ok(symbolFactIds().length >= 8);
});
test("1c · word boundaries: a symbol inside a longer word, or not next to the value, never fires", () => {
  for (const s of ["Kidney function 5 mmol/L", "Cardiac output 3 L/min", "Albuterol 2.5 mg", "Crackles 3 mmol/L", "Nasal swab 4 mmol/L", "Clinic visit 5 mmol/L", "Magnesium sulfate 4 g", "Vitamin K 5 mg"]) assert.equal(st(s), null, s);
  assert.equal(st("K is mentioned in the note. The dose was 3 mmol/L of glucose"), null, "a symbol far from the value is not bound to it");
});
test("1d · «Ca2+» is the IONIZED fraction: a value on the ionized scale is not called a low TOTAL calcium", () => {
  assert.equal(st("Ca2+ 1.2 mmol/L"), null);
  assert.equal(st("Ca2+ 3.0 mmol/L"), "calcium:high");
});
test("1e · bare «K=2.8» (no unit) is read, a bare «K 5» in prose is not", () => {
  assert.equal(st("K=2.8"), "potassium:low");
  assert.equal(st("K 5"), null);
});
test("1f · the DATA card of a real assessment prints the symbol rows", () => {
  const raw = makeBrief({ short_rationale: "Bicarbonate alkalinizes the urine", answer_letter: "B", type: "MCQ", keyword: "NOT APPLICABLE", concepts: "salicylate", data: "Na=138 mmol/L; Cl=114 mmol/L; K=2.8 mmol/L; pH=7.30", options: "A) x ❌ — a\nB) y ✅ — b", conf: "high" });
  const a = assessSolve({ raw, stem: "A 30-year-old woman with aspirin overdose", profile: GEN });
  const by = Object.fromEntries(a.dataFlags.map((d) => [d.analyte, d.status]));
  assert.equal(by.potassium, "low"); assert.equal(by.chloride, "high"); assert.equal(by.sodium, "normal");
});

/* ═════════ 2 · «✅ الإجابة الصح»: one English line, one Arabic line ═════════ */
const EN = "Sodium bicarbonate alkalinizes the urine and enhances salicylate excretion.";
const AR = "بيعمل قلونة للبول وبيزود التخلص من الساليسيلات";
const H = { ask: "## ❓ ask", decode: "## decode", basics: "## basics", steps: "## steps", options: "## options", answer: "## ✅ الإجابة الصح", vary: "## vary", memo: "## memo" };
test("2a · the stacked reason (AR — EN — AR — EN) becomes exactly one English and one Arabic sentence", () => {
  const stacked = `${AR} — ${EN} — ${AR} — ${EN}`;
  assert.deepEqual(splitReason(EN, stacked), { en: EN, ar: AR });
  assert.deepEqual(splitReason(EN, AR), { en: EN, ar: AR });
  assert.deepEqual(splitReason("", stacked), { en: EN, ar: AR });
});
test("2b · composeLesson: the answer section has the English line, then the Arabic line, and no « — » stack", () => {
  const out = composeLesson({ answer_letter: "B", short_rationale: EN, why_ar: `${AR} — ${EN} — ${AR} — ${EN}`, options: "A) x\nB) y", steps: "1. a\n2. b" }, H, { stem: "" });
  const sec = out.explanation.split("\n\n").find((x) => x.startsWith(H.answer)).split("\n");
  assert.equal(sec.length, 3, sec.join("|"));
  assert.equal(sec[1], `- **B)** ${EN}`); assert.equal(sec[2], AR);
  assert.ok(!/ — /.test(sec.join("\n")));
  assert.equal((out.explanation.match(/Sodium bicarbonate alkalinizes/g) || []).length, 1);
  const b = parseBlocks(sec.join("\n")); assert.deepEqual(b.map((x) => x.t), ["h", "li", "p"]);
});
test("2c · several distinct sentences are kept, in their own language line; a short Latin fragment stays with its sentence", () => {
  const en = "Salicylate uncouples oxidative phosphorylation. It causes a mixed acid-base disorder.";
  const ar = "الساليسيلات بيفصل الـ oxidative phosphorylation — بيسبب اضطراب مختلط في الحموضة والقلوية.";
  const r = splitReason(en, ar);
  assert.equal(r.en, en); assert.equal(r.ar, ar.replace(" — ", " "));
  assert.deepEqual(reasonPieces("Narrows the QRS — QRS complex").map((p) => p.k), ["en"]);
});
test("2d · the old pair behaviours still hold (mergeReason) and a no-letter answer keeps its own bullet", () => {
  assert.equal(mergeReason(EN, EN), EN);
  const out = composeLesson({ answer_letter: "Give sodium bicarbonate", short_rationale: EN, why_ar: AR, options: "", steps: "" }, H, { stem: "" });
  assert.ok(out.explanation.includes(`- **Give sodium bicarbonate**\n- ${EN}\n${AR}`));
});
test("2e · untangle: a piece that repeats word for word is dropped", () => {
  const line = `- ${AR} — ${EN} — ${AR} — ${EN}`;
  const out = untangleLine(line).join("\n");
  assert.equal((out.match(/Sodium bicarbonate alkalinizes/g) || []).length, 1);
  assert.equal((out.match(/بيعمل قلونة/g) || []).length, 1);
});

/* ═════════ 3 · pH / معوية ═════════ */
test("3a · «بي اتش / بي إتش / البي اتش» → pH, never glued to a prefix letter, isolated as a Latin island", () => {
  for (const [bad, good] of [["درجة بي اتش الدم", "درجة pH الدم"], ["قياس البي إتش مهم", "قياس pH مهم"], ["الـ بي اتش واطي", "الـ pH واطي"], ["وبي-اتش الدم", "و pH الدم"], ["بى أتش الدم", "pH الدم"]]) {
    assert.equal(fixBadForms(bad).text, good, bad);
  }
  assert.equal(normalizeEcgTerms("البي اتش"), "pH");
  assert.ok(hasBadForm("البي اتش").length >= 1);
  const lay = layout("درجة pH الدم واطية"); assert.ok(lay.some((l) => JSON.stringify(l).includes("pH")));
});
test("3b · pH rows do not touch lookalikes", () => {
  for (const ok of ["اتش بي", "بيانات", "بيتش", "pH الدم", "ببي"]) assert.equal(fixBadForms(ok).text, ok, ok);
});
test("3c · «معمعوية» → «معوية» (and the definite / masculine forms); the correct word is untouched", () => {
  assert.equal(fixBadForms("الالتهاب المعمعوية").text, "الالتهاب المعوية");
  assert.equal(fixBadForms("الأعراض المعمعوية").text, "الأعراض المعوية");
  assert.equal(fixBadForms("الأعراض المعمعوي").text, "الأعراض المعوي");
  assert.equal(fixBadForms("أعراض معمعوية").text, "أعراض معوية");
  assert.equal(fixBadForms("الأعراض المعوية").text, "الأعراض المعوية");
});

/* ═════════ 4 · Windows-safe paths ═════════ */
test("4 · no test builds a file path from `new URL(..).pathname`; v384-2 uses fileURLToPath and a separator-free basename check", () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(dir, "v384-2-thinking-floor.test.mjs"), "utf8");
  assert.ok(/fileURLToPath\(new URL\("\.\.\/src", import\.meta\.url\)\)/.test(src));
  assert.ok(!/import\.meta\.url\)\.pathname/.test(src));
  assert.ok(!/\\\/models\\\.js\$/.test(src), "no forward-slash-only regex on a file path");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".mjs"))) {
    if (f === "v384-7-fixes.test.mjs") continue;
    assert.ok(!/import\.meta\.url\)\.pathname/.test(fs.readFileSync(path.join(dir, f), "utf8")), f);
  }
  assert.equal(fileURLToPath(new URL("file:///C:/proj/src/a.js")), process.platform === "win32" ? "C:\\proj\\src\\a.js" : "/C:/proj/src/a.js");
});
