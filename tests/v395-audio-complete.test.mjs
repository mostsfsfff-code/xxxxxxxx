/* v3.95 · a cut-off transcript is never accepted silently · the speech vocabulary comes from the student's files only */
import test from "node:test";
import assert from "node:assert/strict";

const A = await import("../src/lib/audio.js");
const TM = await import("../src/lib/transcribe-model.js");
const AT = await import("../src/lib/audioterms.js");

const SPEECH = "الـ Duodenum هو أول جزء في الأمعاء الدقيقة وطوله حوالي 25 cm. ";
const file = () => new Blob([new Uint8Array(4000)], { type: "audio/mp3" });
const engine = (answers) => {
  const log = { calls: [], cached: [] };
  const deps = {
    pack: async () => null, uploads: false, tmodel: "", ger: null,
    cache: { get: async () => null, set: async (k, v) => log.cached.push(v) },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: ["gemini-3.6-flash", "gemini-3.8-flash"] }),
    run: async (a) => { const r = answers[Math.min(log.calls.length, answers.length - 1)]; log.calls.push(a.models[0]); return { ...r, model: a.models[0] }; },
  };
  return { deps, log };
};
const go = (deps, extra = {}) => A.transcribeAudio(Object.assign(file(), { name: "lec.mp3" }), { apiKey: "k", deps, ...extra });

test("MAX_TOKENS: the piece goes to a stronger model; a complete answer there is delivered and cached", async () => {
  const { deps, log } = engine([{ text: SPEECH, finish: "MAX_TOKENS" }, { text: SPEECH.repeat(1) + "وبعده الـ Jejunum.", finish: "STOP" }]);
  const r = await go(deps);
  assert.equal(log.calls.length, 2); assert.notEqual(log.calls[0], log.calls[1]);
  assert.match(r.text, /Jejunum/); assert.ok(!r.incomplete); assert.equal(log.cached.length, 1);
});

test("every attempt cut off: the longest part is delivered, flagged incomplete, never cached", async () => {
  const { deps, log } = engine([{ text: SPEECH, finish: "MAX_TOKENS" }, { text: SPEECH + "وبعده الـ Jejunum", finish: "MAX_TOKENS" }, { text: SPEECH, finish: "MAX_TOKENS" }]);
  const r = await go(deps);
  assert.equal(r.incomplete, true); assert.match(r.text, /Jejunum/); assert.equal(log.cached.length, 0); assert.equal(log.calls.length, 3);
});

test("STOP or no finish reason: one request, nothing flagged", async () => {
  for (const finish of ["STOP", null, undefined]) {
    const { deps, log } = engine([{ text: SPEECH, finish }]);
    const r = await go(deps);
    assert.equal(log.calls.length, 1); assert.ok(!r.incomplete);
  }
});

test("vocabulary: only what the student's files contain; multi-word terms kept; no files = empty", () => {
  const heart = AT.vocabularyTerms({ title: "Heart failure", items: [{ t: "text", name: "hf.pdf", text: "Cardiomyopathy and furosemide. Cardiomyopathy lowers the ejection fraction." }] });
  assert.ok(heart.includes("Cardiomyopathy"));
  for (const gi of ["Taenia coli", "Duodenum", "Jejunum", "Cecum"]) assert.ok(!heart.includes(gi), gi);
  const gi = AT.vocabularyTerms({ items: [{ t: "text", name: "gi.pdf", text: "The common hepatic duct, the hepatic duct and the duodenum." }] });
  assert.ok(gi.includes("Hepatic duct")); assert.ok(gi.includes("Duodenum")); assert.ok(!gi.includes("Taenia coli"));
  assert.deepEqual(TM.vocabularyFor([]), []);
  assert.deepEqual(AT.vocabularyTerms({}), []);
  assert.equal(TM.vocabularyFor(Array.from({ length: 150 }, (_, i) => `Term${i}`)).length, TM.VOCAB_MAX);
});

test("speech model: a refused language hint is retried without it; a cut-off answer throws (the normal path takes over)", async () => {
  const bodies = [];
  const res = (status, json) => ({ ok: status < 300, status, text: async () => JSON.stringify(json) });
  const ok = (finishReason) => res(200, { candidates: [{ finishReason, content: { parts: [{ text: SPEECH }] } }] });
  const parts = [{ inlineData: { mimeType: "audio/ogg", data: "AAAA" } }];
  const text = await TM.transcribeViaModel({ apiKey: "k", parts, languageCodes: [...TM.AUDIO_LANGS], fetchImpl: async (u, o) => { bodies.push(JSON.parse(o.body).generationConfig.audioTranscriptionConfig); return bodies.length === 1 ? res(400, { error: { message: "bad language" } }) : ok("STOP"); } });
  assert.equal(text, SPEECH); assert.deepEqual(bodies[0].languageCodes, ["ar-EG", "en-US"]); assert.ok(!("languageCodes" in bodies[1]));
  await assert.rejects(TM.transcribeViaModel({ apiKey: "k", parts, fetchImpl: async () => ok("MAX_TOKENS") }), (e) => e.unfinished === true);
});
