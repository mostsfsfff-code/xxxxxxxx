/* v3.95 · the scoring of the ASR benchmark and the verification experiment (pure functions) */
import test from "node:test";
import assert from "node:assert/strict";
import { tokenize, align, score } from "../scripts/lib/asr-metrics.mjs";
import { findWindows, disagreements, judge } from "../scripts/lib/asr-verify.mjs";

test("normalisation: Arabic digits, letter variants, script boundaries, decimals", () => {
  assert.deepEqual(tokenize("الـDuodenum طوله ٢٥ سم، والضغط 120/80 mmHg!"), ["ال", "duodenum", "طوله", "25", "سم", "والضغط", "120/80", "mmhg"]);
  assert.deepEqual(tokenize("أمعاءٌ دقيقة"), tokenize("امعاء دقيقه"));
});

test("alignment counts substitutions, deletions and insertions; WER and invented runs", () => {
  assert.deepEqual(align(["a", "b", "c"], ["a", "x", "c", "d"]).map((o) => o.op), ["ok", "sub", "ok", "ins"]);
  const s = score("واحد اتنين تلاته اربعه", "واحد تلاته اربعه كلام زياده خالص");
  assert.equal(s.deletions, 1); assert.equal(s.insertions, 3); assert.equal(s.wer, 1); assert.equal(s.insertedRuns.length, 1);
  assert.equal(score("نص مطابق", "نص مطابق").wer, 0); assert.equal(score("نص مطابق", "نص مطابق").cer, 0);
  assert.equal(score("", "كلام").wer, null);
});

test("terms, numbers, units, abbreviations", () => {
  const ref = "الـ Hepatic duct والـ Duodenum، الجرعة 5 mg والـ GFR 120";
  const s = score(ref, "الـ هيباتك ضغط والـ Duodenum، الجرعة 50 mg والـ GFR 120 Cecum", { terms: ["Hepatic duct", "Duodenum", "Cecum"] });
  assert.deepEqual([s.terms.tp, s.terms.ref, s.terms.hyp], [1, 2, 2]); assert.equal(s.terms.recall, 0.5);
  assert.equal(s.numbers.recall, 0.5); assert.equal(s.units.recall, 1); assert.equal(s.abbreviations.recall, 1);
  assert.ok(s.unsupportedEnglish >= 1);
});

test("verification: windows only around suspects and within the audio budget; disagreements judged by the reference", () => {
  const filler = "وبعدين بنكمل كلامنا عادي خالص ".repeat(40);
  const { windows, share } = findWindows([{ from: 0, to: 300, text: filler + "الجرعة 5 mg " + filler }]);
  assert.equal(windows.length, 1); assert.ok(share > 0 && share <= 0.15); assert.ok(windows[0].from < 150 && windows[0].to > 150);
  assert.equal(findWindows([{ from: 0, to: 300, text: filler }]).windows.length, 0);
  const d = disagreements("بداية بعيده المريض ياخد 50 mg كل يوم ونهاية بعيده", "المريض ياخد 5 mg كل يوم");
  assert.equal(d.length, 1); assert.deepEqual([d[0].first, d[0].second], ["50", "5"]);
  assert.equal(judge("المريض ياخد 5 mg كل يوم", d[0]), "second");
  assert.equal(judge("المريض ياخد 50 mg كل يوم", d[0]), "first");
  assert.equal(judge("حاجة تانية خالص", d[0]), "unclear");
});
