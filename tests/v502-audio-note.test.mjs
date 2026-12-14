import test from "node:test";
import assert from "node:assert/strict";
import { audioAnalysisNote, sourceParts } from "../src/lib/docs.js";

const item = (extra) => ({ t: "text", name: "a", text: "سكليروسيس", ...extra });
const bundle = (...items) => ({ kind: "bundle", items });
test("the note is for transcribed sound (recording or video) in the analysis only", () => {
  assert.equal(audioAnalysisNote(bundle(item({ audio: true }), item({ name: "slides" }))).length, 1);
  assert.ok(!audioAnalysisNote(bundle(item({ audio: true }), item({ name: "slides" })))[0].text.includes('"slides"'));
  assert.equal(audioAnalysisNote(bundle(item({ audio: true, video: true }))).length, 1);
  for (const d of [null, bundle(item())]) assert.deepEqual(audioAnalysisNote(d), []);
  assert.equal(sourceParts(bundle(item({ audio: true }))).length, 1);      // chat / exam get the source as before
});
