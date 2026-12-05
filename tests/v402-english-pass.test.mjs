/* v4.02 · the second hearing for the English.  Everything is SIMULATED: these tests prove what the code may and may not change, and when the request is sent.
   They say NOTHING about how well a model hears English. */
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/lib/audioenglish.js";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const D = "دي بتصنع هرمون اسمه الـ كالسيتونين (Calcitonin) أو هرمون الكالسيوم. الخلايا بتاع الفوليكلز بتطلع تى 3 وتى 4. في بروتين في الداخل اسمه في سائل. البي ام ار عالي. الغدة الدرقية مش شغالة.";
const H = "دي بتصنع هرمون اسمه الـ Calcitonin أو هرمون الكالسيوم. الخلايا بتاع الـ Follicles بتطلع T3 وتى 4. في بروتين في الداخل اسمه thyroglobulin في سائل. BMR عالي. الغدة الدرقية مش شغالة.";

test("two hearings lined up: Arabic spellings, letter names and a skipped word are restored; the rest of the Arabic is byte for byte", () => {
  const r = E.mergeEnglish(D, H);
  assert.equal(r.text, "دي بتصنع هرمون اسمه الـ Calcitonin أو هرمون الكالسيوم. الخلايا بتاع الـ Follicles بتطلع T3 وتى 4. في بروتين في الداخل اسمه thyroglobulin في سائل. BMR عالي. الغدة الدرقية مش شغالة.");
  assert.deepEqual(r.edits.map((e) => e.why), ["english-heard", "english-heard", "english-heard", "english-added", "english-heard"]);
});
test("only English is taken from the second hearing: its Arabic differences and its translations are ignored", () => {
  for (const [a, b] of [
    ["الاكل بيدخل من الفم وبعدين المعده", "الأكل بيخش من mouth وبعدها stomach"],     // translated, not heard
    ["الهوا بيدخل من الأنف علي طول", "الهوا بيدخل من nose علي طول"],                    // translated, one sound in common
    ["العضله دي مش شغاله خالص", "العضله دي not working خالص"],                          // a negation
    ["هرمون الكالسيوم مهم جدا للجسم", "hormone calcium مهم جدا للجسم"],               // loanwords
    ["احنا قلنا قبل كده الكلام ده", "احنا Colon قبل كده الكلام ده"],                    // «قلنا» is Arabic
    ["الجرعه 5 مرات في اليوم", "الجرعه 50 مرات في اليوم"],                              // a number is not English
  ]) assert.equal(E.mergeEnglish(a, b).text, a, b);
});
test("everyday English, split and misspelled words, Arabic prefixes", () => {
  const cases = [
    ["الاكل بيدخل من الماوس وبعدين ينزل", "الأكل بيدخل من الـ mouth وبعدين ينزل", "الاكل بيدخل من الـ mouth وبعدين ينزل"],
    ["هنا في ريس بايريتوري باس وي بيعدي منه", "هنا في respiratory pathway بيعدي منه", "هنا في respiratory pathway بيعدي منه"],
    ["اسمها التانية كولي ودي مهمه", "اسمها taenia coli ودي مهمه", "اسمها الـ taenia coli ودي مهمه"],
    ["بتفصل النوز والنك عن للأير هنا", "بتفصل الـ nose والـ neck عن للـ air هنا", "بتفصل الـ nose والـ neck عن للـ air هنا"],
    ["المعده بتكونتراكت كل شويه", "المعده بتـ contract كل شويه", "المعده بتـ contract كل شويه"],
    ["دي من ال endoocrine glands المهمه", "دي من ال endocrine glands المهمه", "دي من ال endocrine glands المهمه"],
    ["الباوتش بتاع المصل بيتحرك", "الـ pouch بتاع الـ muscle بيتحرك", "الـ pouch بتاع الـ muscle بيتحرك"],
  ];
  for (const [a, b, want] of cases) assert.equal(E.mergeEnglish(a, b).text, want, a);
});
test("a spelling the lecture already knows is not replaced by an unknown one", () => {
  const a = "ال pharynx هنا وبعدين ال pharynx تاني";
  assert.equal(E.mergeEnglish(a, "ال pharinks هنا وبعدين ال pharynx تاني").text, a);
});
test("too many «skipped» words (a looping or inventing second hearing): none of the additions is trusted", () => {
  const w = Array.from({ length: 60 }, (_, i) => `كلمه${"ابتثجحدذرزسشصضطظعغفقكلمنهوي"[i % 27]}${"بتجدرسصطعفقكلمنه"[i % 16]}`);
  const b = w.map((x, i) => (i % 4 === 1 ? `Term${i}x ${x}` : x)).join(" ");
  const r = E.mergeEnglish(w.join(" "), b);
  assert.equal(r.text, w.join(" ")); assert.ok(r.rejected["too-many-additions"] > 0);
});
test("the request needs no draft: audio only, medium thinking, no sampling parameter, plain text", () => {
  const b = E.buildEnglishBody({ model: "gemini-3.1-flash-lite", audio: { inlineData: { mimeType: "audio/ogg", data: "AA" } }, terms: ["Follicles"] });
  assert.equal(b.contents[0].parts[0].inlineData.data, "AA");
  assert.ok(b.contents[0].parts[1].text.includes("Follicles"));
  assert.equal(b.generationConfig.responseSchema, undefined);
  assert.equal(b.generationConfig.thinkingConfig.thinkingLevel, "medium");
  assert.equal(b.generationConfig.temperature, undefined);
  assert.match(E.ENGLISH_SYSTEM, /never translate/);
});

const LONG = "الخلايا بتاع الفوليكلز بتطلع هرمونين مهمين جدا للجسم كله وبيشتغلوا على الحرق في كل الانسجه من غير استثناء";
let seq = 0;
const HEARD2 = LONG.replace("الفوليكلز", "الـ Follicles");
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
    english: async (a) => { second.push(a); if (english) return english(a, second.length); return { text: HEARD2 }; },
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 19 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  const go = () => A.transcribeAudio(file, { apiKey: key, deps, english: engine });
  return { key, heard, second, logs, cache, parts, deps, go };
}

test("every piece is heard twice, the second time on its own; text gets the English, `heard` keeps the first hearing", async () => {
  const e = env();
  const r = await e.go();
  assert.equal(e.second.length, 3);
  assert.ok(e.second.every((a) => a.draft === undefined && a.audio.inlineData.data.length > 100));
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
  const e = env({ n: 1, engine: "flash", english: (a) => { if (!/lite/.test(a.model)) throw Object.assign(new Error("quota"), { status: 429, quota: { kind: "day" } }); return { text: HEARD2 }; } });
  await e.go();
  assert.deepEqual(e.second.map((a) => a.model), ["gemini-3.6-flash", "gemini-3.1-flash-lite"]);
});
test("the second hearing fails: the draft is delivered, flagged, not remembered as final; adding the file again hears it again", async () => {
  let down = true;
  const e = env({ english: (a) => { if (down) throw Object.assign(new Error(`busy key=${a.apiKey}`), { status: 503 }); return { text: HEARD2 }; } });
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
  const e = env({ n: 1, english: () => ({ text: LONG.replace("على الحرق", "على BMR الحرق") }) });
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

/* v4.04 · time: the second hearing runs BESIDE the first.  Simulated clocks only: this proves the order of the requests, not Google's speed. */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test("the second hearing starts before the first has answered: the total is the slower of the two, not their sum", async () => {
  const order = [];
  const e = env({ n: 1, english: async () => { order.push("second:start"); await wait(150); return { text: HEARD2 }; } });
  const run = e.deps.run;
  e.deps.run = async (a) => { order.push("first:start"); await wait(150); order.push("first:end"); return run(a); };
  const t0 = Date.now(), r = await e.go(), ms = Date.now() - t0;
  assert.ok(order.indexOf("second:start") < order.indexOf("first:end"), order.join());
  assert.ok(ms < 280, `${ms} ms`);
  assert.match(r.text, /Follicles/);
});
test("a second hearing that is too slow is not waited for: the first transcript is delivered, and counted", async () => {
  const e = env({ n: 2, english: (a) => new Promise((resolve, reject) => { a.signal.addEventListener("abort", () => reject(Object.assign(new Error("abort"), { name: "AbortError" }))); }) });
  e.deps.graceMs = 30;
  const r = await e.go();
  assert.match(r.text, /الفوليكلز/); assert.equal(r.checks.englishMissed, 2); assert.ok(e.second.every((a) => a.signal.aborted));
});
test("the second hearing uses the more accurate Lite engine; the other one only takes what the per-minute allowance cannot", async () => {
  const short = env({ n: 3 });
  await short.go();
  assert.ok(short.second.every((a) => a.model === "gemini-3.1-flash-lite"), short.second.map((a) => a.model).join());
  const long = env({ n: 8 });
  await long.go();
  assert.equal(long.second[0].model, "gemini-3.1-flash-lite");
});

/* v4.04 · the app's own corrector wrote «Colon» for «قلنا» (same consonant sounds) */
test("an Arabic word with ق ع ح خ is never rewritten as English by sound", async () => {
  const P = await import("../src/lib/audiophon.js");
  const c = P.createCorrector({ ctxTerms: ["Colon", "Cecum", "Liver"] });
  const r = c.analyze("الـ Colon مهم. يلا قلنا نبتدي، وقولنا قبل كده، قولنا ان المعده، وقلنا خلاص");
  assert.deepEqual([...r.confirmed, ...r.ambiguous].map((x) => x.from), []);
  assert.equal(c.analyze("ده كولون").confirmed[0].to, "Colon");
  assert.equal(E.refusal("قلنا", "Colon"), "arabic-word");
});

test("both Lite engines have the free-tier allowance AI Studio shows: 15 requests a minute", () => {
  for (const model of ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]) {
    const s = S.createScheduler({ now: () => 1000, dead: () => 0 });
    let n = 0; while (n < 40 && s.tryReserve("k", model, 100)) n++;
    assert.equal(n, 15, model);
  }
});

/* v4.05 · «الطلب أخد وقت أطول من اللازم»: one request that times out never loses the lecture.  Simulated failures only. */
const timeout = () => Object.assign(new Error("الطلب أخد وقت أطول من اللازم واتقطع."), { timeout: true });
/* every piece says something of its own (identical texts would be read as the overlap echo) */
const own = (i) => LONG.split(" ").map((w) => (w === "الفوليكلز" || w === "بتاع" || w === "بتطلع" ? w : w + ["ا", "ب", "ت"][i])).join(" ");
const failFirst = (e, which, times = Infinity) => {
  const run = e.deps.run, seen = [];
  e.deps.run = async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; if (i === which) { seen.push(a.firstMs); if (seen.length <= times) throw timeout(); } return run(a); };
  return seen;
};
test("the first hearing of a piece times out: the second hearing becomes that piece", async () => {
  const e = env({ draft: own, english: (a) => ({ text: own(atob(a.audio.inlineData.data).length - 2000).replace("الفوليكلز", "الـ Follicles") }) });
  failFirst(e, 1);
  const r = await e.go();
  assert.ok(!r.incomplete, "nothing is missing");
  assert.equal(r.text.split("Follicles").length - 1, 3);
});
test("no second hearing: the piece is asked again later with more patience", async () => {
  const e = env({ engine: "off", draft: own });
  const seen = failFirst(e, 1, 3);
  const r = await e.go();
  assert.ok(!r.incomplete); assert.match(r.text, /رقم 1/);
  assert.equal(seen[0], 120000); assert.equal(seen[seen.length - 1], 180000);
});
test("a piece nobody answers for: the rest is delivered, the gap is marked, and adding the file again can finish it", async () => {
  const e = env({ engine: "off", draft: own });
  failFirst(e, 1);
  const r = await e.go();
  assert.ok(r.incomplete);
  assert.match(r.text, /ما اتفرّغش/); assert.match(r.text, /رقم 0/); assert.match(r.text, /رقم 2/);
  assert.deepEqual(r.checks.failedParts, [{ from: 300, to: 600 }]);
  assert.equal(e.cache.size, 0); assert.equal([...e.parts.values()].length, 1);
});
test("a single short recording that times out once is asked again", async () => {
  const e = env({ n: 1, engine: "off" });
  let calls = 0;
  const run = e.deps.run;
  e.deps.run = async (a) => { if (++calls <= 3) throw timeout(); return run(a); };
  e.deps.pack = async () => ({ blob: new Blob([new Uint8Array(2000)], { type: "audio/ogg" }), before: 1e6, after: 2000, secs: 200 });
  const r = await e.go();
  assert.match(r.text, /رقم 0/); assert.equal(calls, 4);
});

/* v4.05.1 · the user's transcript: «اسمها ال دي بتبني العظم» — the English word after the article was missing */
test("an article with no noun takes the word the second hearing heard there", () => {
  for (const [a, b, want] of [
    ["اسمها ال دي بتبني العظم", "اسمها osteoblast دي بتبني العظم", "اسمها الـ osteoblast دي بتبني العظم"],
    ["الخليه دي اسمها ال كلنا كرهنا", "الخليه دي اسمها osteoclast كلنا كرهنا", "الخليه دي اسمها الـ osteoclast كلنا كرهنا"],
    ["المحاضره بتاعة ال يعني بيتفرز", "المحاضره بتاعة endocrine يعني بيتفرز", "المحاضره بتاعة الـ endocrine يعني بيتفرز"],
  ]) assert.equal(E.mergeEnglish(a, b).text, want, a);
  assert.equal(E.loneArticles("اسمها ال دي، واللي بتهده ال طيب، الـ calcium ده"), 2);
});
test("the result carries a run report with timings and no key", async () => {
  const e = env({ n: 2 });
  const r = await e.go();
  assert.match(r.report, /chunk-time/); assert.match(r.report, /english-time/);
  assert.ok(!r.report.includes(e.key));
});

/* v4.05.2 · the run report of a real lecture: a Lite time-out sent the piece to Flash.  The other Lite engine is asked first. */
test("a Lite engine that times out hands the piece to the OTHER Lite engine, not to Flash", async () => {
  const e = env({ n: 1, engine: "off" });
  const asked = [], run = e.deps.run;
  e.deps.run = async (a) => { asked.push(a.models[0]); if (asked.length === 1) throw Object.assign(new Error("timeout"), { timeout: true }); return run(a); };
  await e.go();
  assert.deepEqual(asked, ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]);
});

/* v4.06 · 3.1 Flash-Lite is first: neither the speech model nor Flash is asked before it */
test("by default the speech model is off and every piece starts on gemini-3.1-flash-lite", async () => {
  const T = await import("../src/lib/transcribe-model.js");
  window.localStorage.clear(); T.__resetTranscribeModel();
  assert.equal(T.getTranscribeModel(), "");
  T.setTranscribeModel(true); assert.equal(T.getTranscribeModel(), "gemini-3.5-transcribe");
  const e = env({ n: 3, engine: "off" });
  delete e.deps.tmodel;
  const asked = [], run = e.deps.run;
  e.deps.run = async (a) => { asked.push(a.models[0]); return run(a); };
  e.deps.viaModel = async () => { throw new Error("must not be asked"); };
  await e.go();
  assert.deepEqual(asked, Array(3).fill("gemini-3.1-flash-lite"));
});
