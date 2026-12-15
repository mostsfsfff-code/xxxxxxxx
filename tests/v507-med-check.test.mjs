import test from "node:test";
import assert from "node:assert/strict";
import { parseMed, annotateMed } from "../src/lib/proof.js";

test("a scientific note lands beside every copy of the wrong line and keeps the structure", () => {
  const notes = parseMed('{"fixes":[],"med":[{"at":"increase calcium excretion","right":"يقلل خروج الكالسيوم في البول."}]}');
  const r = annotateMed("## Kidney\n- **increase** calcium excretion in urine\n| K | increase calcium excretion |", notes);
  assert.equal(r.noted, 2);
  assert.ok(r.text.startsWith("## Kidney\n") && r.text.endsWith("|"));
  assert.equal(annotateMed('{"a":"increase calcium excretion"}', notes).noted, 0);
  assert.deepEqual(parseMed("no json"), []);
});

test("the second reader is asked about wrong English and imprecise definitions too", async () => {
  const { MED_ADD } = await import("../src/lib/proof.js");
  assert.match(MED_ADD, /imprecise definition/); assert.match(MED_ADD, /written wrongly/); assert.match(MED_ADD, /percentage, ratio or sum/);
});

test("the second reader gets the lecture first, capped, and only when there is one", async () => {
  const { proofParts, SRC_CAP, MED_SRC } = await import("../src/lib/proof.js");
  assert.deepEqual(proofParts("", "text"), [{ text: "text" }]); assert.equal(proofParts("a", "t", "ref").length, 3);
  const p = proofParts("س".repeat(SRC_CAP + 500), "text");
  assert.equal(p.length, 2); assert.ok(p[0].text.startsWith("LECTURE TRANSCRIPT:") && p[0].text.length < SRC_CAP + 40); assert.equal(p[1].text, "text");
  assert.match(MED_SRC, /contradicts or misstates what the lecture says/);
});
