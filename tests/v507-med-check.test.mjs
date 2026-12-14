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
