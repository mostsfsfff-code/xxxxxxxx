/* v4.07 · english: "suspect" — the independent second hearing only for a piece whose first text shows signs of a doubtful hearing.  SIMULATED. */
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const CLEAN = (i) => `المريض رقم ${i} بياخد الدوا كل ثمان ساعات ونتابع الحالة بعد كل جرعة جديدة بدقة شديدة جدا`;
const DOUBTFUL = (i) => `${CLEAN(i)} واسمها ال دي بتبني العظم وإز إنديوس ثرو ذا أكشن وكمان ال تانية مش واضحة`;
let seq = 0;
function env({ n = 3, draft, chunked = true } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV407E_SECRET_${String(++seq).padStart(6, "0")}`, second = [];
  let t = Date.UTC(2026, 11, 6, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: () => {},
    pack: async () => (chunked ? { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks } : null),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { const i = chunked ? atob(a.parts[0].inlineData.data).length - 2000 : 0; return { text: draft(i), model: a.models[0], finish: "STOP" }; },
    english: async (a) => { second.push(a.model); return { text: "x" }; },
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 37 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  return { second, go: (english) => A.transcribeAudio(file, { apiKey: key, deps, english }) };
}

test("suspect mode: only the pieces that look doubtful are heard a second time", async () => {
  const e = env({ draft: (i) => (i === 1 ? DOUBTFUL(i) : CLEAN(i)) });
  const r = await e.go("suspect");
  assert.equal(e.second.length, 1, "one piece of three");
  assert.equal(r.english.done, 1);
});

test("suspect mode: nothing doubtful → no second request at all; lite mode still hears every piece", async () => {
  const none = env({ draft: CLEAN }); await none.go("suspect");
  assert.equal(none.second.length, 0);
  const all = env({ draft: CLEAN }); await all.go("lite");
  assert.equal(all.second.length, 3);
});

test("suspect mode on a single (not cut) recording", async () => {
  const bad = env({ draft: DOUBTFUL, chunked: false }); await bad.go("suspect");
  assert.equal(bad.second.length, 1);
  const good = env({ draft: CLEAN, chunked: false }); await good.go("suspect");
  assert.equal(good.second.length, 0);
});

test("suspectMin: a piece with a single sign is not enough by default (the threshold is a dependency, not a constant of the pipeline)", async () => {
  const one = env({ draft: (i) => `${CLEAN(i)} واسمها ال دي بتبني العظم` });
  await one.go("suspect");
  assert.equal(one.second.length, 0);
});

test("checks.sparse: a piece with far fewer words than the others is reported (a hint, never an edit)", async () => {
  const e = env({ n: 4, draft: (i) => (i === 2 ? "كلام قليل" : Array.from({ length: 8 }, (_, k) => `${CLEAN(i)} رقم ${k} وبعدين جملة جديدة ${i * 10 + k} تماما`).join(" ")) });
  const r = await e.go("off");
  assert.ok(r.checks.sparse && r.checks.sparse.some((x) => x.piece === 2), JSON.stringify(r.checks));
  assert.ok(!r.edits.some((x) => /sparse/.test(String(x.why))), "reported only: nothing is edited because of it");
});
