/* v5.0 · the tail of the requests: a piece that is far slower than the others gets a second identical request; the first answer wins.  (Third real run: 11–37 s per piece, one piece 90 s, 149 s instead of 79 s.) */
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const SAYS = ["المريض رقم صفر بياخد الدوا كل ثمان ساعات وبيحصل Tetanus لما الكالسيوم يقل في الدم", "النهارده هنشرح وظايف الكلى وإزاي بتفلتر الدم وبتتحكم في الصوديوم والبوتاسيوم والمية", "بعد كده ننتقل للجهاز التنفسي وتبادل الغازات جوه الحويصلات الهوائية في الرئة"];
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
function env({ run, over = {} }) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV500H_SECRET_${String(++seq).padStart(6, "0")}`, calls = [], logs = [];
  let t = Date.UTC(2026, 11, 9, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = SAYS.map((_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, checkOn: false, stream: false, offTopic: false, log: (a, b) => logs.push([a, b]),
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; const n = calls.filter((c) => c.i === i).length; calls.push({ i, signal: a.signal, n }); return run({ i, n, a }); },
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 53 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  return { calls, logs, go: () => A.transcribeAudio(file, { apiKey: key, deps }) };
}
const answer = ({ i, a }) => ({ text: SAYS[i], model: a.models[0], finish: "STOP" });
const hang = (a) => new Promise((_, rej) => { a.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" })), { once: true }); });

test("a piece that hangs is answered by a second request, the hanging one is cancelled, the text is complete, one hedge is logged", async () => {
  const e = env({ over: { hedgeMinMs: 40 }, run: ({ i, n, a }) => (i === 1 && n === 0 ? hang(a) : answer({ i, a })) });
  const r = await e.go();
  assert.ok(r.text.includes("صفر") && r.text.includes("الكلى") && r.text.includes("التنفسي"));
  assert.equal(e.calls.filter((c) => c.i === 1).length, 2, "the slow piece was asked twice");
  assert.equal(e.calls.filter((c) => c.i !== 1).length, 2, "the others once");
  assert.equal(e.calls.find((c) => c.i === 1 && c.n === 0).signal.aborted, true, "the loser is cancelled");
  assert.equal(e.logs.filter(([a]) => a === "audio-hedge").length, 1);
});

test("no hedge when every request is quick (the default minimum is 40 s)", async () => {
  const e = env({ run: answer });
  await e.go();
  assert.equal(e.calls.length, 3); assert.equal(e.logs.filter(([a]) => a === "audio-hedge").length, 0);
});

test("the first answer wins even if it comes from the hedge while the original is merely slow; a slow original that answers first wins instead", async () => {
  const slowThenAnswer = env({ over: { hedgeMinMs: 30 }, run: async ({ i, n, a }) => { if (i === 2 && n === 0) { await tick(120); return answer({ i, a }); } if (i === 2 && n === 1) { await tick(400); return answer({ i, a }); } return answer({ i, a }); } });
  const r = await slowThenAnswer.go();
  assert.ok(r.text.includes("التنفسي"));
  assert.equal(slowThenAnswer.calls.filter((c) => c.i === 2).length, 2);
  assert.equal(slowThenAnswer.calls.find((c) => c.i === 2 && c.n === 1).signal.aborted, true, "the hedge lost and was cancelled");
});

test("one of the two failing is not a failure; both failing is the error the student sees", async () => {
  const oneFails = env({ over: { hedgeMinMs: 30 }, run: async ({ i, n, a }) => { if (i === 0 && n === 0) { await tick(80); throw Object.assign(new Error("server hiccup"), { status: 500 }); } if (i === 0 && n === 1) { await tick(50); } return answer({ i, a }); } });
  assert.ok((await oneFails.go()).text.includes("صفر"));
  const bothFail = env({ over: { hedgeMinMs: 30 }, run: async ({ i, n, a }) => { if (i === 0) { await tick(60); throw Object.assign(new Error("bad request from the server"), { status: 400 }); } return answer({ i, a }); } });
  await assert.rejects(bothFail.go(), (x) => x.name !== "AbortError");
});

test("the student's cancel stops both requests", async () => {
  const ctrl = new AbortController();
  const e = env({ over: { hedgeMinMs: 30 }, run: ({ i, n, a }) => (i === 0 ? hang(a) : answer({ i, a })) });
  const file = new File([new Uint8Array(5000)], "lec.mp3", { type: "audio/mpeg" });
  const p = A.transcribeAudio(file, { apiKey: "AIzaV500H_SECRET_999999", signal: ctrl.signal, deps: { sched: S.createScheduler({ now: () => 0, sleep: async () => {}, dead: () => 0 }), tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, checkOn: false, stream: false, offTopic: false, log: () => {}, hedgeMinMs: 30,
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: [{ blob: new Blob([new Uint8Array(2000)]), from: 0, to: 300, overlapBefore: 0 }, { blob: new Blob([new Uint8Array(2001)]), from: 300, to: 600, overlapBefore: 0 }] }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} }, lists: () => ({ fast: ["gemini-3.1-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "x" }),
    run: (a) => hang(a) } });
  setTimeout(() => ctrl.abort(), 80);
  await assert.rejects(p, (x) => x.name === "AbortError");
  void e;
});
