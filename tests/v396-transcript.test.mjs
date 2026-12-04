/* v3.96 · spelling pass, review list, completeness flags, optional second hearing.  No network, no audio recording:
   these prove what the code does to TEXT and to packets, not that recognition got better. */
import test from "node:test";
import assert from "node:assert/strict";
import * as N from "../src/lib/audionorm.js";
import * as V from "../src/lib/audioverify.js";
import * as P from "../src/lib/audiophon.js";
import * as A from "../src/lib/audio.js";
import { oggOpusFile, opusSamples48k } from "../src/lib/audiopack.js";

const norm = (t, o) => N.normalizeSpelling(t, o).text;

test("a term written twice (Arabic letters then English in brackets) keeps the English, and the edit is recorded", () => {
  const r = N.normalizeSpelling("عندنا كذا سوريسز (sources) للفيتامين");
  assert.match(r.text, /عندنا كذا sources للفيتامين/);
  assert.deepEqual(r.edits.map((e) => [e.why, e.to]), [["gloss", "sources"]]);
});
test("gloss: brackets that do not repeat the Arabic words stay as they are", () => {
  for (const s of ["العضمة دي صغيرة (small) جداً", "سفسلة (symphysial) هنا", "الدرجة التانية (grade two, 3) كده", "قال كده. (sources)"]) assert.equal(norm(s), s);
});
test("abbreviations, units, vitamin letter", () => {
  assert.equal(norm("هنحل إم سي كيو"), "هنحل MCQ");
  assert.equal(norm("إيه إم سي كيو"), "إيه MCQ");
  assert.equal(norm("في الـ GI تي"), "في الـ GIT");
  assert.equal(norm("ياخد 5 مل جرام من فيتامين د."), "ياخد 5 mg من فيتامين D.");
});
test("ordinary Arabic is not turned into letters, units or vitamins", () => {
  for (const s of ["إيه ده بقى", "هو دي تي ايه", "مل جرام كده", "فيتامين دي مهم", "كالسيوم في بلد تانية", "أو إن أي حد"]) assert.equal(norm(s), s);
});
test("a split word is joined only when the joined form is attested", () => {
  assert.equal(norm("Para follicular cells"), "Para follicular cells");
  assert.equal(norm("Para follicular cells", { terms: ["Parafollicular"] }), "Parafollicular cells");
});
test("nothing the lecturer said is corrected: numbers and doubtful claims pass through unchanged", () => {
  const s = "الـ Osteocyte بيبني العضم والفوسفور كام؟ 5.9 والعضلات بتتشل";
  assert.equal(norm(s), s);
});
test("review list only flags, counts repeats, and ignores plain Egyptian Arabic", () => {
  const s = "ده الأسيدوزيس. ده الأسيدوزيس. وفيه 100 Calcic هنا.";
  const r = N.reviewSpans(s);
  assert.equal(r.find((x) => x.why === "english-in-arabic").count, 2);
  assert.ok(r.some((x) => x.from === "100 Calcic"));
  for (const x of r) assert.equal(s.slice(x.start, x.end), x.from);
  assert.deepEqual(N.reviewSpans("احنا قلنا الكلام ده المرة اللي فاتت وانتوا فاكرينه كويس"), []);
});
test("cut ending and unusually thin piece are reported", () => {
  assert.equal(N.endLooksCut("خلصنا كده. في ناس كانت"), "في ناس كانت");
  assert.equal(N.endLooksCut("خلصنا كده."), "");
  const p = (from, n) => ({ from, to: from + 300, text: "x".repeat(n) });
  assert.deepEqual(N.thinPieces([p(0, 3000), p(300, 200), p(600, 3100)]).map((t) => t.piece), [2]);
  assert.deepEqual(N.thinPieces([p(0, 3000), p(300, 100)]), []);
});
test("loanwords are not rewritten; a term repeated in the lecture itself beats a weak guess", () => {
  const a = P.createCorrector().analyze("الكالسيوم والفيتامين والهرمون والبروتين مهمين");
  assert.equal(a.confirmed.length, 0);
  const b = P.createCorrector().analyze("Calcitonin بيتفرز. Calcitonin بيقلل. يبقى الكالسيتونين كده");
  assert.deepEqual(b.confirmed.map((c) => c.to), ["الـ Calcitonin"]);
});

/* 20 ms Opus packets (TOC 0x78) are enough to test the cutting */
const packets = (secs) => Array.from({ length: secs * 50 }, (_, i) => new Uint8Array([0x78, i & 255, (i >> 8) & 255]));
const piece = (from, secs, text) => ({ from, to: from + secs, text, blob: new Blob([oggOpusFile(packets(secs))]) });
test("the clip is the original packets of the wanted seconds", async () => {
  const all = V.oggPackets(new Uint8Array(await piece(0, 120, "").blob.arrayBuffer()));
  assert.equal(all.length, 2 + 6000);
  const clip = V.cutPackets(all, 30, 54), got = V.oggPackets(new Uint8Array(await new Blob([clip]).arrayBuffer())).slice(2);
  assert.equal(got.reduce((n, p) => n + opusSamples48k(p), 0) / 48000, 24);
  assert.deepEqual(got[0], all[2 + 1500]);
});
test("windows: none without suspects, capped when there are many, tail first", () => {
  const pieces = [0, 300, 600, 900].map((f) => ({ from: f, to: f + 300, text: "x".repeat(4000) }));
  assert.deepEqual(V.planWindows({ pieces, review: [], textLength: 16000 }), []);
  const review = Array.from({ length: 30 }, (_, i) => ({ start: i * 500, end: i * 500 + 8, why: "english-in-arabic" }));
  const w = V.planWindows({ pieces, review, textLength: 16000, endCut: true });
  assert.ok(w[0].tail && w.length <= V.VERIFY.maxWindows);
  assert.ok(w.reduce((s, x) => s + x.to - x.from, 0) <= 1200 * V.VERIFY.maxShare);
});
test("second hearing never edits, and one failure stops further requests", async () => {
  const pieces = [piece(0, 900, "x".repeat(1000))];
  const review = [{ start: 100, end: 108, from: "الأسيدوزيس" }, { start: 800, end: 808, from: "هيانكريز" }];
  const ok = await V.verifyByEar({ pieces, review, textLength: 1000, hear: async () => "acidosis", readB64: async () => "AA==" });
  assert.equal(ok.requests, 2);
  assert.deepEqual(ok.review.map((r) => [r.from, r.second]), [["الأسيدوزيس", "acidosis"], ["هيانكريز", "acidosis"]]);
  assert.equal(review[0].second, undefined);
  const bad = await V.verifyByEar({ pieces, review, textLength: 1000, hear: async () => { throw new Error("429"); }, readB64: async () => "AA==" });
  assert.deepEqual([bad.requests, bad.failed, bad.review[0].second], [1, 1, undefined]);
});

/* engine wiring */
const rec = () => new File([new Uint8Array(5000).map((_, i) => i * 7)], "a.mp3", { type: "audio/mpeg" });
const RAW = "عندنا كذا سوريسز (sources) وده الأسيدوزيس. في ناس كانت";
const deps = (over = {}) => {
  const calls = { run: 0, via: 0, saved: null };
  return { calls, d: { cache: { get: async () => null, set: async (k, v) => { calls.saved = v; } }, lists: () => ({ fast: ["gemini-3.5-flash-lite"], pro: [] }), uploads: false, tmodel: "", log: () => {},
    ger: async (t) => ({ text: t, n: 0, skipped: "test" }), run: async () => { calls.run++; return { text: RAW, finish: "STOP" }; }, viaModel: async () => { calls.via++; return "second"; }, ...over } };
};
test("engine: text is normalised, what was heard is kept, and by default there is one request only", async () => {
  const { calls, d } = deps();
  const r = await A.transcribeAudio(rec(), { apiKey: "AIzaV396a", deps: d });
  assert.equal(r.heard, RAW);
  assert.match(r.text, /كذا sources/);
  assert.equal(r.checks.endCut, "في ناس كانت");
  assert.ok(r.review.some((x) => x.from.includes("الأسيدوزيس")));
  assert.deepEqual([calls.run, calls.via], [1, 0]);
  assert.equal(calls.saved.heard, RAW);
});
test("engine: a failing second hearing leaves the transcript intact", async () => {
  const { d } = deps({ verify: true, viaModel: async () => { throw new Error("down"); } });
  const r = await A.transcribeAudio(rec(), { apiKey: "AIzaV396b", deps: d });
  assert.match(r.text, /كذا sources/);
});
test("engine: a transcript cached by an older version gets the offline pass, with no request", async () => {
  const { calls, d } = deps({ cache: { get: async () => ({ text: RAW, via: "native" }), set: async () => {} } });
  const r = await A.transcribeAudio(rec(), { apiKey: "AIzaV396c", deps: d });
  assert.deepEqual([r.cached, r.heard, calls.run, calls.via], [true, RAW, 0, 0]);
  assert.match(r.text, /كذا sources/);
});
