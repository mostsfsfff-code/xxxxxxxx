/* v4.02 · the second hearing for the English.  Everything is SIMULATED: these tests prove what the code may and may not change, and when the request is sent.
   They say NOTHING about how well a model hears English. */
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/lib/audioenglish.js";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const fix = (before, wrong, after, english) => ({ before, wrong, after, english });
const D = "دي بتصنع هرمون اسمه الـ كالسيتونين (Calcitonin) أو هرمون الكالسيوم. الخلايا بتاع الفوليكلز بتطلع تى 3 وتى 4. في بروتين في الداخل اسمه في سائل. البي ام ار عالي. الغدة الدرقية مش شغالة.";

test("Arabic spellings, letter names and skipped words are restored; the rest of the Arabic is byte for byte", () => {
  const r = E.applyFixes(D, [fix("اسمه الـ", "كالسيتونين", "أو", "Calcitonin"), fix("الخلايا بتاع", "الفوليكلز", "بتطلع", "Follicles"), fix("بتطلع", "تى 3", "وتى", "T3"), fix("في الداخل اسمه", "", "في سائل", "thyroglobulin"), fix("", "البي ام ار", "عالي", "BMR")]);
  assert.equal(r.text, "دي بتصنع هرمون اسمه الـ Calcitonin أو هرمون الكالسيوم. الخلايا بتاع الـ Follicles بتطلع T3 وتى 4. في بروتين في الداخل اسمه thyroglobulin في سائل. BMR عالي. الغدة الدرقية مش شغالة.");
  assert.deepEqual(r.edits.map((e) => e.why), ["english-heard", "english-heard", "english-heard", "english-added", "english-heard"]);
});
test("what it may NOT do: translate, touch a negation or a loanword, change a number, write Arabic, or edit a place it cannot find", () => {
  for (const [f, why] of [
    [fix("", "الغدة الدرقية", "مش", "thyroid gland"), "sounds-different"],
    [fix("الدرقية", "مش شغالة", "", "not working"), "negation"],
    [fix("اسمه", "", "", "word"), "no-anchor"],
    [fix("او", "هرمون", "الكالسيوم", "hormone"), "loanword"],
    [fix("بتطلع", "تى 3", "وتى", "T4"), "number"],
    [fix("بتاع", "الفوليكلز", "بتطلع", "الحويصلات"), "not-english"],
    [fix("كلام تاني خالص", "", "مش موجود", "word"), "not-found"],
  ]) {
    const r = E.applyFixes(D, [f]);
    assert.equal(r.text, D, why); assert.equal(r.rejected[why], 1, `${why}: ${JSON.stringify(r.rejected)}`);
  }
});
test("too many «skipped» words: none of the additions is trusted, the replacements stay", () => {
  const words = Array.from({ length: 60 }, (_, i) => `كلمه${i}`).join(" ");
  const fixes = Array.from({ length: 12 }, (_, i) => fix(`كلمه${i * 4}`, "", `كلمه${i * 4 + 1}`, `Term${i}x`));
  const r = E.applyFixes(words, fixes);
  assert.equal(r.text, words); assert.equal(r.rejected["too-many-additions"], 12);
});
test("an answer cut at the output limit keeps its complete fixes; garbage is not an answer", () => {
  assert.equal(E.parseFixes('{"fixes":[{"before":"a","wrong":"","after":"b","english":"X"},{"before":"c","wr').length, 1);
  assert.deepEqual(E.parseFixes('{"fixes":[]}'), []);
  assert.equal(E.parseFixes("sorry"), null);
});
test("the request: audio + draft + a strict schema, medium thinking, no sampling parameter", () => {
  const b = E.buildEnglishBody({ model: "gemini-3.1-flash-lite", audio: { inlineData: { mimeType: "audio/ogg", data: "AA" } }, draft: D, terms: ["Follicles"] });
  assert.equal(b.contents[0].parts[0].inlineData.data, "AA");
  assert.ok(b.contents[0].parts[1].text.includes(D) && b.contents[0].parts[1].text.includes("Follicles"));
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  assert.equal(b.generationConfig.thinkingConfig.thinkingLevel, "medium");
  assert.equal(b.generationConfig.temperature, undefined);
  assert.match(E.ENGLISH_SYSTEM, /Never translate/);
});

const LONG = "الخلايا بتاع الفوليكلز بتطلع هرمونين مهمين جدا للجسم كله وبيشتغلوا على الحرق في كل الانسجه من غير استثناء";
let seq = 0;
function env({ n = 3, english, engine = "lite", draft = () => LONG } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV402_SECRET_${String(++seq).padStart(6, "0")}`, heard = [], second = [], logs = [], cache = new Map(), parts = new Map();
  let t = Date.UTC(2026, 11, 4, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: (a, b) => logs.push([a, b]),
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks }),
    cache: { get: async (k) => cache.get(k) || null, set: async (k, v) => { cache.set(k, v); } },
    parts: { get: async (k) => parts.get(k) || {}, set: async (k, v) => { parts.set(k, v); }, del: async (k) => { parts.delete(k); } },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3.6-flash"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; heard.push(i); return { text: `${draft(i)} رقم ${i}`, model: a.models[0], finish: "STOP" }; },
    english: async (a) => { second.push(a); if (english) return english(a, second.length); return { ...E.applyFixes(a.draft, [fix("بتاع", "الفوليكلز", "بتطلع", "Follicles")]) }; },
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 19 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  const go = () => A.transcribeAudio(file, { apiKey: key, deps, english: engine });
  return { key, heard, second, logs, cache, parts, deps, go };
}

test("every piece is heard twice: the second time with its own draft; text gets the English, `heard` keeps the first hearing", async () => {
  const e = env();
  const r = await e.go();
  assert.equal(e.second.length, 3);
  assert.ok(e.second.every((a) => /الفوليكلز/.test(a.draft) && a.audio.inlineData.data.length > 100));
  assert.equal(r.text.split("الـ Follicles").length - 1, 3);
  assert.equal(r.heard.split("الفوليكلز").length - 1, 3);
  assert.deepEqual([r.english.done, r.english.missed, r.english.changed], [3, 0, 3]);
});
test("switched off (the default of the library): no second request", async () => {
  const e = env({ engine: "off" });
  const r = await e.go();
  assert.equal(e.second.length, 0); assert.equal(r.english, undefined); assert.match(r.text, /الفوليكلز/);
});
test("flash mode asks the stronger model first and falls back to Lite when it is out of quota", async () => {
  const e = env({ n: 1, engine: "flash", english: (a) => { if (!/lite/.test(a.model)) throw Object.assign(new Error("quota"), { status: 429, quota: { kind: "day" } }); return { text: a.draft, edits: [], rejected: {} }; } });
  await e.go();
  assert.deepEqual(e.second.map((a) => a.model), ["gemini-3.6-flash", "gemini-3.1-flash-lite"]);
});
test("the second hearing fails: the draft is delivered, flagged, not remembered as final; adding the file again hears it again", async () => {
  let down = true;
  const e = env({ english: (a) => { if (down) throw Object.assign(new Error(`busy key=${a.apiKey}`), { status: 503 }); return { ...E.applyFixes(a.draft, [fix("بتاع", "الفوليكلز", "بتطلع", "Follicles")]) }; } });
  const r = await e.go();
  assert.match(r.text, /الفوليكلز/); assert.equal(r.checks.englishMissed, 3);
  assert.equal(e.cache.size, 0);
  assert.ok(!JSON.stringify(e.logs).includes(e.key));
  down = false; e.deps.sched = S.createScheduler({ dead: () => 0 }); Q.__resetQuota(); window.localStorage.clear();
  e.cache.clear();
  const again = await e.go();
  assert.match(again.text, /Follicles/); assert.equal(e.cache.size, 1);
});
test("a skipped word that was added is listed for the student", async () => {
  const e = env({ n: 1, english: (a) => ({ ...E.applyFixes(a.draft, [fix("وبيشتغلوا على", "", "الحرق", "BMR")]) }) });
  const r = await e.go();
  assert.match(r.text, /على BMR الحرق/);
  assert.deepEqual(r.checks.englishAdded, ["BMR"]);
});

/* v4.03 · the app keeps no transcript: the same recording is heard again, and what older versions remembered is deleted */
test("reuse: false — the same file is heard again, nothing is remembered, old transcripts are cleared", async () => {
  const e = env({ n: 1, engine: "off" });
  let cleared = 0;
  e.cache.set("old", { text: "نص قديم" });
  e.deps.cache.clear = async () => { cleared++; e.cache.clear(); };
  const file = new File([new Uint8Array(5000).map((_, i) => i & 255)], "same.mp3", { type: "audio/mpeg" });
  for (let k = 0; k < 2; k++) assert.equal((await A.transcribeAudio(file, { apiKey: e.key, deps: e.deps, reuse: false })).cached, false);
  assert.equal(e.heard.length, 2); assert.equal(cleared, 2); assert.equal(e.cache.size, 0);
});
test("clear() removes every remembered transcript from the app's store", async () => {
  await A.audioCache.set("a1", { text: "x" }); await A.audioCache.set("b2", { text: "y" });
  await A.audioCache.clear();
  assert.equal(await A.audioCache.get("a1"), null); assert.equal(await A.audioCache.get("b2"), null);
});
