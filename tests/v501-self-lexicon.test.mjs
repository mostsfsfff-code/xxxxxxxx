import test from "node:test";
import assert from "node:assert/strict";
import { restoreFromSelf } from "../src/lib/audioself.js";

test("a term written in English anywhere restores its Arabic spelling", () => {
  const r = restoreFromSelf("remission chronic disease. ريميشن يعني هدوء. الكرونيك ديزيز");
  assert.equal(r.text, "remission chronic disease. remission يعني هدوء. الـ chronic disease");
});
test("nothing is invented, loanwords and ordinary Arabic stay", () => {
  for (const t of ["إكسسيربايشن يعني تفاقم", "calcium الكالسيوم", "disease المريض دخل المستشفى في بلد بعيد"]) assert.equal(restoreFromSelf(t).text, t);
});
