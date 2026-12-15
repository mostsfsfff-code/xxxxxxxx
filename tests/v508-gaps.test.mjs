import test from "node:test";
import assert from "node:assert/strict";
import { missedNumbers } from "../src/lib/lecturegaps.js";
import * as T from "../src/lib/trust.js";

test("lost numbers are quoted; numbers on the sheet, page numbers and prices are not", () => {
  const src = "صفحة 83. الأطفال حديث الولادة نفسه سريع 50 مرة. الحجم 500 ملي. سعره 200 جنيه";
  const got = missedNumbers(src, "TV 500 ml");
  assert.equal(got.length, 1); assert.match(got[0], /50 مرة/);
});
test("an anatomy lecture that only mentions the liver gets no liver-lobes card", () => {
  const r = T.verifyText({ text: "- The liver is anterior.", source: "The anatomical position. The liver has things in front of it.", profile: { discipline: "nursing", exam: "nclex-rn", region: "US" }, part: "A" });
  assert.deepEqual(r.cards, []);
});
