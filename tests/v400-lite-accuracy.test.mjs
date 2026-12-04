/* v4.00 · Flash-Lite transcription: which Lite engine is asked, and what it is told.  Everything is SIMULATED: these tests prove what the app sends,
   they say NOTHING about recognition quality (that needs a real recording and a human reference: npm run asr:eval). */
import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/lib/audiosched.js";
import * as A from "../src/lib/audio.js";
import * as M from "../src/lib/models.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";
import { readFiles } from "../src/lib/docs.js";

const L31 = "gemini-3.1-flash-lite", L35 = "gemini-3.5-flash-lite";
const BOTH = [L35, L31, "gemini-3.6-flash"];
const TXT = "المريض ياخد الهيبارين كل ثمان ساعات ونتابع aPTT بعد ست ساعات من بداية الجرعة";
const day = () => Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429, quota: { kind: "day", retryMs: 25000, limit: 3 } });
let seq = 0;

function env({ listed = BOTH, run, name = "Renal physiology.mp3", over = {} } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV400_SECRET_${String(++seq).padStart(6, "0")}`, calls = [], logs = [];
  let t = Date.UTC(2026, 11, 4, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, log: (a, b) => logs.push([a, b]),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: listed, pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { calls.push(a); return run ? run(a, calls.length) : { text: TXT, model: a.models[0], finish: "STOP" }; },
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 17 + seq) & 255)], name, { type: "audio/mpeg" });
  const go = (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, ...opts });
  const models = () => calls.map((c) => c.models[0]);
  return { key, calls, logs, go, models };
}
const aboutOf = (call) => call.parts.map((p) => p.text || "").find((t) => /^About this recording/.test(t));

test("order: 3.1 Flash-Lite first when the key lists it, 3.5 otherwise — 3.5 always stays available", () => {
  assert.deepEqual([...M.LITE_AUDIO_ORDER], [L31, L35]);
  assert.deepEqual(M.liteAudioModels(BOTH), [L31, L35]);
  assert.deepEqual(M.liteAudioModels([L35]), [L35]);
  assert.deepEqual(M.liteAudioModels([L31]), [L31, L35]);
  assert.deepEqual(M.liteAudioModels(null), [L35]);
});
test("a working 3.1 does all of it: 3.5 is never asked", async () => {
  const e = env();
  await e.go();
  assert.deepEqual(e.models(), [L31]);
});
test("3.1 daily quota finished → the same piece goes to 3.5 at once, and the next recording does not knock on 3.1", async () => {
  const e = env({ run: (a) => { if (a.models[0] === L31) throw day(); return { text: TXT, model: a.models[0], finish: "STOP" }; } });
  const r = await e.go();
  assert.match(r.text, /aPTT/);
  assert.deepEqual(e.models(), [L31, L35]);
  await e.go();
  assert.deepEqual(e.models(), [L31, L35, L35]);
});
test("3.1 retired (404) → 3.5 takes over, the student sees no error", async () => {
  const e = env({ run: (a) => { if (a.models[0] === L31) throw Object.assign(new Error("model is not found"), { status: 404 }); return { text: TXT, model: a.models[0], finish: "STOP" }; } });
  assert.match((await e.go()).text, /aPTT/);
  assert.deepEqual(e.models(), [L31, L35]);
});
test("a SHORT per-minute limit with a time from Google is waited for: the piece stays on 3.1", async () => {
  const e = env({ run: (a, n) => { if (n === 1) throw Object.assign(new Error("quota"), { status: 429, quota: { kind: "minute", retryMs: 20000, limit: 10 } }); return { text: TXT, model: a.models[0], finish: "STOP" }; } });
  await e.go();
  assert.deepEqual(e.models(), [L31, L31]);
});
test("both Lite engines finished: a clear quota message, one request each, no loop, no key in it", async () => {
  const e = env({ run: () => { throw day(); } });
  await assert.rejects(e.go(), (x) => x.quotaExhausted && /حصة التفريغ/.test(x.message) && !x.message.includes(e.key));
  assert.deepEqual(e.models(), [L31, L35]);
});
test("Lite is told what it hears: Egyptian Arabic with English terms, the title as background, expected words last", async () => {
  const e = env();
  await e.go({ terms: ["Nephron", "Glomerulus"] });
  const about = aboutOf(e.calls[0]);
  assert.match(about, /Egyptian colloquial Arabic/); assert.match(about, /Modern Standard Arabic/); assert.match(about, /«Renal physiology»: background only/);
  assert.match(e.calls[0].parts.at(-1).text, /Nephron, Glomerulus/);
  assert.equal(e.calls[0].parts[2].text, A.LITE_NOTE);
});
test("an automatic file name is not passed off as a lecture title", async () => {
  for (const n of ["WhatsApp Audio 2026-12-01 at 10.22.11.ogg", "Recording 12.m4a", "AUD-20261201-WA0003.opus", "20261201_101500.mp3", "تسجيل 3.mp3", "a.mp3"]) assert.equal(A.lectureTitle(n), "", n);
  assert.equal(A.lectureTitle("محاضرة الكالسيوم.mp3"), "محاضرة الكالسيوم");
  assert.equal(A.lectureTitle("Renal_physiology.mp3"), "Renal physiology");
  const e = env({ name: "Recording 12.mp3" });
  await e.go();
  assert.ok(!/titled/.test(aboutOf(e.calls[0])));
});
test("the expected-words list sent to Lite is bounded; the description can be switched off for an A/B run", async () => {
  const terms = Array.from({ length: 50 }, (_, i) => `Term${i}x`);
  const e = env({ over: { liteContext: false } });
  await e.go({ terms });
  assert.equal(aboutOf(e.calls[0]), undefined);
  const hint = e.calls[0].parts.at(-1).text;
  assert.ok(hint.includes(`Term${A.LITE_TERMS - 1}x`) && !hint.includes(`Term${A.LITE_TERMS}x`));
});
test("thinking and temperature are unchanged: medium, no temperature set by the audio job", async () => {
  const e = env();
  await e.go();
  assert.deepEqual(e.calls[0].spec, { levels: ["medium"], budget: 1024 });
  assert.equal(e.calls[0].temperature, undefined);
});

/* v4.01 · the files picked TOGETHER with a recording reach its transcription, whatever the picking order */
test("a recording picked BEFORE its notes still gets their terms; the items keep the picked order", async () => {
  const e = env();                                                                     // resets the books
  const sent = [], real = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    sent.push(String(o.body || ""));
    const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: TXT }] }, finishReason: "STOP" }] });
    return String(u).includes("stream") ? new Response(`data: ${body}\n\n`, { headers: { "content-type": "text/event-stream" } }) : new Response(body);
  };
  const audio = new File([new Uint8Array(5000).map((_, i) => (i * 29 + 3) & 255)], "lecture.mp3", { type: "audio/mpeg" });
  const notes = new File(["Autoclave sterilization. The Autoclave destroys Clostridium spores. Autoclave and Clostridium."], "notes.txt", { type: "text/plain" });
  globalThis.FileReader = class { readAsText(f) { f.text().then((t) => { this.result = t; this.onload(); }); } };      // node has no FileReader
  try {
    const { items, errors } = await readFiles([audio, notes], [], { apiKey: e.key });
    assert.deepEqual(errors, []);
    assert.deepEqual(items.map((x) => x.name), ["lecture.mp3", "notes.txt"]);
  } finally { globalThis.fetch = real; delete globalThis.FileReader; }
  const asked = sent.find((b) => /About this recording/.test(b));
  assert.match(asked, /Words likely to be spoken/); assert.match(asked, /Autoclave/);
});
