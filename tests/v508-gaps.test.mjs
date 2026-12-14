import test from "node:test";
import assert from "node:assert/strict";
import { missedFromLecture } from "../src/lib/lecturegaps.js";
import * as T from "../src/lib/trust.js";

test("a dropped enumeration is quoted back; covered or single words are not", () => {
  const src = "الـ Forearm فيه عضمتين Radius و Ulna. الـ Arm فيه Humerus. زي ما قلت erect";
  assert.deepEqual(missedFromLecture(src, "forearm arm humerus"), ["الـ Forearm فيه عضمتين Radius و Ulna"]);
  assert.deepEqual(missedFromLecture(src, "forearm radius ulna humerus"), []);
});
test("an anatomy lecture that only mentions the liver gets no liver-lobes card", () => {
  const r = T.verifyText({ text: "- The liver is anterior.", source: "The anatomical position. The liver has things in front of it.", profile: { discipline: "nursing", exam: "nclex-rn", region: "US" }, part: "A" });
  assert.deepEqual(r.cards, []);
});
