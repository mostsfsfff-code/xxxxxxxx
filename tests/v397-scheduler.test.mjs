/* v3.97 · routing between gemini-3.5-transcribe and gemini-3.5-flash-lite.  Everything is SIMULATED (clock, quota errors, network):
   these tests prove what the app sends and when — nothing here measures recognition quality. */
import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/lib/audiosched.js";
import * as A from "../src/lib/audio.js";
import * as T from "../src/lib/transcribe-model.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const TM = "gemini-3.5-transcribe", LITE = "gemini-3.5-flash-lite";
const W = ["قلب", "كبد", "رئة", "كلية", "طحال", "معدة", "مخ", "عظم", "دم", "جلد"];
const said = (i) => `${W[i]} الأول ${W[i]} الثاني ${W[i]} الثالث رقم ${i} تمام`;
const idx = (parts) => atob(parts[0].inlineData.data).length - 2000;
const quota = (ms, id = "GenerateRequestsPerMinutePerProjectPerModel") => Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429, quota: { kind: /PerDay/.test(id) ? "day" : "minute", retryMs: ms, limit: 3 } });
let seq = 0;

function clock(start = Date.UTC(2026, 11, 3, 12)) {
  const c = { t: start, now: () => c.t, sleeps: [] };
  c.sleep = async (ms) => { c.sleeps.push(ms); c.t += ms; };
  return c;
}
function env({ n = 5, secs = 300, tm, lite, over = {} } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter(); T.__resetTranscribeModel();
  const key = `AIzaSCHED_SECRET_${String(++seq).padStart(6, "0")}`, c = clock(), calls = [], logs = [], statuses = [], parts = new Map(), cache = new Map();
  const sched = S.createScheduler({ now: c.now, sleep: c.sleep, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * secs, to: (i + 1) * secs, overlapBefore: 0 }));
  let cur = 0; const st = { max: 0 };
  const wrap = (model, fn) => async (a) => {
    const i = idx(a.parts); calls.push({ model, i, key: a.apiKey, parts: a.parts });
    st.max = Math.max(st.max, ++cur);
    try { await new Promise((r) => setTimeout(r, 4)); const out = fn ? await fn(i, a) : said(i); return model === LITE ? { text: out, finish: "STOP" } : out; } finally { cur--; }
  };
  const deps = {
    sched, tmodel: TM, keys: () => [], liteModels: [LITE],              // v4.00: these tests are about ONE Lite engine; two engines: v400-lite-accuracy.test.mjs
     staggerMs: 0, uploads: false, verify: false,
    pack: async () => ({ blob: new Blob([new Uint8Array(n === 1 ? 2000 : 9000)]), before: 5e6, after: 9000, secs: n * secs, chunks }),
    cache: { get: async (k) => cache.get(k) || null, set: async (k, v) => { cache.set(k, v); } },
    parts: { get: async (k) => parts.get(k) || {}, set: async (k, v) => { parts.set(k, v); }, del: async (k) => { parts.delete(k); } },
    lists: () => ({ fast: [LITE, "gemini-3.1-flash-lite"], pro: ["gemini-3.6-flash"] }),
    viaModel: wrap(TM, tm), run: wrap(LITE, lite),
    ger: async (t) => ({ text: t, n: 0, skipped: "test" }), log: (t, d) => logs.push([t, d]), ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 13 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  const go = () => A.transcribeAudio(file, { apiKey: key, deps, onStatus: (s) => statuses.push(s) });
  const by = (m) => calls.filter((x) => x.model === m).map((x) => x.i);
  return { key, c, calls, logs, statuses, parts, cache, sched, deps, go, by, st };
}
const allInOrder = (text, n) => {
  const at = Array.from({ length: n }, (_, i) => text.indexOf(`رقم ${i} `));
  assert.ok(at.every((p) => p >= 0), `missing pieces: ${at}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "order");
  for (let i = 0; i < n; i++) assert.equal(text.split(`رقم ${i} `).length, 2, `piece ${i} once`);
};

test("1 · transcribe succeeds: one request, Lite untouched", async () => {
  const e = env({ n: 1 });
  const r = await e.go();
  assert.deepEqual([e.by(TM), e.by(LITE)], [[0], []]);
  assert.match(r.text, /رقم 0/);
});
test("2 · transcribe quota: the failing piece and the rest go to Lite at once — no sleep, no second call, no message about it", async () => {
  const e = env({ n: 4, secs: 100, tm: async () => { throw quota(40000); } });
  const r = await e.go();
  allInOrder(r.text, 4);
  assert.deepEqual(e.by(LITE).sort(), [0, 1, 2, 3]);
  assert.ok(e.by(TM).length <= 3, "only what was already in flight");
  assert.equal(new Set(e.by(TM)).size, e.by(TM).length);
  assert.deepEqual(e.c.sleeps, [], "never waits for Google's retry time");
  assert.ok(!e.statuses.some((s) => /transcribe|lite|flash|حصة|خطأ/i.test(s)), e.statuses.join("|"));
  assert.equal(r.timing.retries, 0);
});
test("3 · many pieces in parallel, each model inside its own RPM and TPM", async () => {
  const e = env({ n: 10 });                                     // 5-minute pieces: 7500 tokens each on transcribe → ONE per minute under 10K TPM
  allInOrder((await e.go()).text, 10);
  assert.equal(e.by(TM).length, 1);
  assert.equal(e.by(LITE).length, 9);
  assert.ok(e.st.max >= 4, `in flight ${e.st.max}`);
  const short = env({ n: 8, secs: 60 });                        // 1500 tokens each: the 3 requests a minute bind first
  await short.go();
  assert.deepEqual([short.by(TM).length, short.by(LITE).length], [3, 5]);
});
test("3b · Lite never exceeds 15 requests a minute; the next one waits for room", async () => {
  const c = clock(), s = S.createScheduler({ now: c.now, sleep: c.sleep, dead: () => 0 });
  const at = [];
  for (let i = 0; i < 40; i++) { await s.acquire([{ key: "k1", model: LITE, tokens: 9600 }]); at.push(c.t); }
  for (let i = 15; i < 40; i++) assert.ok(at[i] - at[i - 15] >= 60000, `request ${i}`);
  const t = S.createScheduler({ now: c.now, sleep: c.sleep, dead: () => 0 });
  assert.ok(t.tryReserve("k2", LITE, 200000)); assert.equal(t.tryReserve("k2", LITE, 60000), null, "250K tokens a minute");
  assert.ok(t.tryReserve("k2", TM, 7500), "separate books per model");
  assert.equal(t.tryReserve("k2", TM, 7500), null);
  assert.equal(t.waitMs("k3", TM, 12000), Infinity, "a request bigger than the whole minute never goes to transcribe");
});
test("3c · real usage replaces the estimate", () => {
  const c = clock(), s = S.createScheduler({ now: c.now, sleep: c.sleep, dead: () => 0 });
  assert.equal(s.estimate(TM, 300), 7500);
  s.tryReserve("k", TM, 7500).ok({ promptTokens: 9600, secs: 300 });
  assert.equal(s.estimate(TM, 300), 9600);
});
test("4 · finished pieces are never sent again — not on the switch, and not when the file is added again after a failure", async () => {
  let dead = true;
  const e = env({ n: 5, lite: async (i) => { if (dead && i >= 3) throw quota(0, "GenerateRequestsPerDayPerProjectPerModel"); return said(i); } });
  await assert.rejects(e.go(), (x) => x.quotaExhausted && /محفوظين/.test(x.message));
  const done = new Set([...e.by(TM), ...e.by(LITE).filter((i) => i < 3)]);
  dead = false; const before = e.calls.length;
  e.deps.sched = S.createScheduler({ now: e.c.now, sleep: e.c.sleep, dead: () => 0 }); Q.__resetQuota(); window.localStorage.clear();
  allInOrder((await e.go()).text, 5);
  assert.ok(e.calls.slice(before).every((x) => !done.has(x.i)), "no finished piece paid twice");
  assert.equal(e.parts.size, 0, "the kept pieces are dropped once the whole transcript exists");
});
test("5 · open circuit: no transcribe request until the time Google gave, then ONE probe", async () => {
  const c = clock(), s = S.createScheduler({ now: c.now, sleep: c.sleep, dead: () => 0 });
  s.tryReserve("k", TM, 100).fail(); s.trip("k", TM, quota(30000));
  for (let i = 0; i < 20; i++) assert.equal(s.tryReserve("k", TM, 100), null);
  c.t += 30001;
  const probe = s.tryReserve("k", TM, 100);
  assert.ok(probe); assert.equal(s.tryReserve("k", TM, 100), null, "one probe only");
  probe.ok(); assert.ok(s.tryReserve("k", TM, 100));
  s.trip("k", TM, quota(20000, "GenerateRequestsPerDayPerProjectPerModel"));
  assert.ok(s.openFor("k", TM) > 3600e3, "a DAILY limit lasts to the reset, whatever retryDelay says");
  const e = env({ n: 3, secs: 60, tm: async () => { throw quota(30000); } });
  await e.go();
  const n = e.by(TM).length;
  e.cache.clear(); await e.go();
  assert.equal(e.by(TM).length, n, "the next recording does not knock again");
});
test("6 · a bad key or a bad request is shown, not moved to Lite", async () => {
  for (const err of [Object.assign(new Error("API key not valid"), { status: 400, fatal: true }), Object.assign(new Error("generation_config field is wrong"), { status: 400 })]) {
    const e = env({ n: 1, tm: async () => { throw err; } });
    await assert.rejects(e.go(), (x) => x === err);
    assert.deepEqual(e.by(LITE), []);
  }
  assert.equal(S.classifyError(new TypeError("fetch failed")), "network");
  assert.equal(S.classifyError({ status: 503 }), "server");
  assert.equal(S.classifyError({ status: 404 }), "unavailable");
  assert.equal(S.classifyError(quota(1000)), "quota-minute");
});
test("7 · both allowances gone: a clear message, a handful of requests, no loop", async () => {
  const day = () => { throw quota(25000, "GenerateRequestsPerDayPerProjectPerModel"); };
  const e = env({ n: 8, tm: async () => day(), lite: async () => day() });
  await assert.rejects(e.go(), (x) => x.quotaExhausted && x.status === 429 && /حصة التفريغ/.test(x.message) && /منتصف الليل/.test(x.message));
  assert.ok(e.calls.length <= 8, `${e.calls.length} requests`);
  assert.deepEqual(e.c.sleeps, []);
  assert.equal(e.by(LITE).filter((i) => i === 0).length <= 1, true);
});
test("7b · Lite per-minute limit with a time from Google: one resend after it; without a time: none", async () => {
  let n = 0;
  const e = env({ n: 1, lite: async (i) => { if (n++ === 0) throw quota(20000); return said(i); }, over: { tmodel: "" } });
  await e.go();
  assert.equal(e.by(LITE).length, 2); assert.ok(e.c.t >= Date.UTC(2026, 11, 3, 12) + 20000);
  const f = env({ n: 1, lite: async () => { throw Object.assign(new Error("quota"), { status: 429 }); }, over: { tmodel: "" } });
  await assert.rejects(f.go(), (x) => x.quotaExhausted);
  assert.equal(f.by(LITE).length, 1);
});
test("8 · order and text are intact when the two models finish out of order", async () => {
  const slow = (i) => new Promise((r) => setTimeout(() => r(said(i)), (7 - i) * 6));
  const e = env({ n: 7, secs: 60, tm: slow, lite: slow });
  allInOrder((await e.go()).text, 7);
});
test("9 · the key appears in no log, status or error", async () => {
  const e = env({ n: 2, secs: 60 });
  e.deps.viaModel = async (a) => { throw Object.assign(new Error(`upstream said key=${a.apiKey} is busy`), { status: 503 }); };
  e.deps.run = async (a) => { throw Object.assign(new Error(`x-goog-api-key: ${a.apiKey} quota`), { status: 429 }); };
  let msg = "";
  await e.go().catch((x) => { msg = `${x.message} ${x.stack}`; });
  assert.ok(msg);
  assert.ok(!JSON.stringify([e.logs, e.statuses, msg]).includes(e.key));
  assert.equal(S.redact("bad AIzaSyA1234567890abcdef and ?key=zzz123"), "bad [key] and ?key=[key]");
});
test("Lite gets the detail rules and the dictionary; the speech model gets audio and vocabulary only", async () => {
  let seen = null;
  const e = env({ n: 5 }); const via = e.deps.viaModel; e.deps.viaModel = (a) => { seen = a; return via(a); };
  await e.go();
  const lite = e.calls.find((x) => x.model === LITE);
  assert.ok(lite.parts.some((p) => p.text === A.LITE_NOTE));
  assert.ok(Array.isArray(seen.vocabulary));
});

test("real request code, fake network: a 429 costs exactly ONE request to each model (no hidden retry or wait)", async () => {
  const e = env({ n: 1 });
  delete e.deps.viaModel; delete e.deps.run; e.deps.uploads = true;
  const urls = [], real = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u), step = (o.headers || {})["X-Goog-Upload-Command"];
    if (step === "start") { urls.push("upload-start"); return new Response("{}", { headers: { "x-goog-upload-url": "https://up.test/x" } }); }
    if (url === "https://up.test/x") { urls.push("upload"); return new Response(JSON.stringify({ file: { uri: "https://g/v1beta/files/abc", name: "files/abc", state: "ACTIVE" } })); }
    if (o.method === "DELETE") { urls.push("delete"); return new Response("{}"); }
    urls.push(url.replace(/.*v1beta\//, "").replace(/\?.*/, ""));
    return new Response(JSON.stringify({ error: { code: 429, message: "Quota exceeded", details: [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { retryDelay: "30s" }] } }), { status: 429 });
  };
  const t0 = Date.now();
  try { await assert.rejects(e.go(), (x) => x.quotaExhausted === true && !x.message.includes(e.key)); await new Promise((r) => setTimeout(r, 5)); }
  finally { globalThis.fetch = real; }
  assert.deepEqual(urls.filter((x) => x !== "delete"), ["upload-start", "upload", "interactions", `models/${LITE}:streamGenerateContent`]);
  assert.equal(urls.filter((x) => x === "delete").length, 1, "the uploaded recording is removed");
  assert.ok(Date.now() - t0 < 3000);
});
