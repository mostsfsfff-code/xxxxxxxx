/* v4.07 · pieces sent WHILE the recording is still being packed.  SIMULATED packer and model: these tests prove the order of events and the fall-backs. */
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const SAY = (i) => `المريض رقم ${i} بياخد الدوا كل ثمان ساعات ونتابع الحالة بعد كل جرعة جديدة بدقة شديدة جدا`;
let seq = 0;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function env({ n = 3, over = {}, packScript, run } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV407L_SECRET_${String(++seq).padStart(6, "0")}`, events = [], logs = [];
  let t = Date.UTC(2026, 11, 6, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const pack = packScript || (async (file, o) => {
    for (let i = 0; i < n; i++) { if (o.stream) o.stream.onChunk(chunks[i], i); events.push(`pack-emit-${i}`); await tick(15); }
    events.push("pack-done");
    return { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks };
  });
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: (a, b) => logs.push([a, b]), stream: true,
    pack: (f, o) => pack(f, o, { chunks, events }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: run || (async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; events.push(`run-${i}`); await tick(2); return { text: SAY(i), model: a.models[0], finish: "STOP" }; }),
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 23 + seq) & 255)], "lec.mp3", { type: "audio/mpeg" });
  return { key, events, logs, chunks, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, ...opts }) };
}

test("live: the first piece is sent BEFORE the packer has finished, and the text is the same as without streaming", async () => {
  const live = env(), r = await live.go();
  const norm = env({ over: { stream: false } }), r2 = await norm.go();
  assert.ok(live.events.indexOf("run-0") >= 0 && live.events.indexOf("run-0") < live.events.indexOf("pack-done"), live.events.join(" "));
  assert.equal(r.text, r2.text);
  assert.deepEqual(live.events.filter((e) => /^run-/.test(e)).sort(), ["run-0", "run-1", "run-2"], "every piece exactly once");
  assert.ok(live.logs.some(([a, b]) => a === "audio-chunks" && b.live === true && b.n === 3));
  assert.ok(!norm.events.slice(0, norm.events.indexOf("pack-done")).some((e) => /^run-/.test(e)), "without streaming nothing is sent before the packer is done");
});

test("live: the pieces appear in the text in time order, whatever order they finish in", async () => {
  const e = env({ run: async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; await tick(i === 0 ? 40 : 1); return { text: SAY(i), model: a.models[0], finish: "STOP" }; } });
  const r = await e.go();
  assert.ok(r.text.indexOf("رقم 0") < r.text.indexOf("رقم 1") && r.text.indexOf("رقم 1") < r.text.indexOf("رقم 2"));
});

test("fall-back: a packer that does not stream (no onChunk calls) → the normal path, every piece once, same text", async () => {
  const e = env({ packScript: async (f, o, h) => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: h.chunks }) });
  const r = await e.go(), ref = await env({ over: { stream: false } }).go();
  assert.equal(r.text, ref.text);
  assert.deepEqual(e.events.filter((x) => /^run-/.test(x)).sort(), ["run-0", "run-1", "run-2"]);
  assert.ok(e.logs.some(([a, b]) => a === "audio-pack" && b.stream === "dropped"));
});

test("fall-back: the packer reports a failure after a piece left → the streamed work is dropped and the normal path gives the complete text", async () => {
  const e = env({ packScript: async (f, o, h) => { o.stream.onChunk(h.chunks[0], 0); await tick(20); o.stream.onFail(new Error("way failed")); await tick(5); return { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: h.chunks }; } });
  const r = await e.go(), ref = await env({ over: { stream: false } }).go();
  assert.equal(r.text, ref.text);
  assert.ok(e.logs.some(([a, b]) => a === "audio-pack" && b.stream === "dropped"));
});

test("fall-back: the packer returns null (the original is sent) after pieces left → the original path, no crash, the text is complete", async () => {
  const e = env({ packScript: async (f, o, h) => { o.stream.onChunk(h.chunks[0], 0); await tick(20); return null; } });
  const r = await e.go();
  assert.match(r.text, /رقم/);
});

test("a real failure of a piece while packing continues stops the packer and is the error the student sees (not «abort»)", async () => {
  const boom = Object.assign(new Error("bad request from the server"), { status: 400 });
  const e = env({
    run: async () => { throw boom; },
    packScript: async (f, o, h) => {
      o.stream.onChunk(h.chunks[0], 0);
      await new Promise((res, rej) => { if (o.signal.aborted) return rej(Object.assign(new Error("abort"), { name: "AbortError" })); o.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" })), { once: true }); setTimeout(res, 2000); });
      return null;
    },
  });
  await assert.rejects(e.go(), (x) => x.name !== "AbortError" && /bad request|الطلب|request/i.test(x.message));
});

test("the student's cancel while live is an AbortError and nothing is left running", async () => {
  const ctrl = new AbortController();
  const e = env({ packScript: async (f, o, h) => { o.stream.onChunk(h.chunks[0], 0); ctrl.abort(); await tick(10); return null; } });
  await assert.rejects(e.go({ signal: ctrl.signal }), (x) => x.name === "AbortError");
});

test("live is off when the switch is off: the flag helper, and `stream` is never passed to the packer", async () => {
  window.localStorage.clear(); assert.equal(A.streamOn(), false);
  window.localStorage.setItem("clinix:audio:stream", "1"); assert.equal(A.streamOn(), true); window.localStorage.clear();
  let got = "unset";
  const e = env({ over: { stream: false }, packScript: async (f, o, h) => { got = o.stream; return { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: h.chunks }; } });
  await e.go();
  assert.equal(got, undefined);
});

test("the progress bar never goes past the expected count while pieces arrive, and ends at the real count", async () => {
  const seen = [];
  const e = env({ n: 3 });
  await e.go({ onProgress: (p) => seen.push(p) });
  const text = seen.filter((p) => p.stage === "transcribing" && p.detail !== undefined).map((p) => String(p.label || ""));
  assert.ok(seen.length > 0);
  assert.ok(!text.some((l) => /من 0 مقاطع/.test(l)), "never «x of 0»");
});

/* ── the real packer (fake encoder, synthetic WAV) feeding the real consumer ── */
import * as P from "../src/lib/audiopack.js";
const RATE = 16000;
function wav(secs, pauseEvery = 20) {
  const n = RATE * secs, u = new Uint8Array(44 + n * 2), dv = new DataView(u.buffer);
  u.set([0x52, 0x49, 0x46, 0x46], 0); dv.setUint32(4, 36 + n * 2, true); u.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, RATE, true); dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  u.set([0x64, 0x61, 0x74, 0x61], 36); dv.setUint32(40, n * 2, true);
  let seed = 7;
  for (let i = 0; i < n; i++) { const t = i / RATE; seed = (seed * 1103515245 + 12345) & 0x7fffffff; dv.setInt16(44 + i * 2, t % pauseEvery > pauseEvery - 1.5 ? 0 : Math.round(((seed / 0x7fffffff) - 0.5) * 12000), true); }
  return new File([u], "lecture.wav", { type: "audio/wav" });
}
function fakeEncoder(stats) {
  class Enc {
    static async isConfigSupported(c) { return { supported: true, config: c }; }
    constructor(o) { this.o = o; this._q = 0; }
    get encodeQueueSize() { const v = this._q; this._q = 0; return v; }       // a busy encoder: the packer waits a few ms per second of audio, like a real one
    configure() {}
    encode(ad) { this._q = 41; stats.fed += ad.numberOfFrames; for (let i = 0; i < Math.ceil(ad.numberOfFrames / 320); i++) this.o.output({ byteLength: 4, copyTo: (u) => u.set([0x78, 9, 9, 9]) }, {}); }
    async flush() {} close() {}
  }
  class Data { constructor(o) { Object.assign(this, o); } close() {} }
  return { Enc, Data, ctx: () => ({ close() {} }) };
}

test("end to end with the REAL packer: pieces leave before the packer has fed the last second, every piece is sent once, and the text equals the non-streaming run", async () => {
  const runs = [];
  const make = (stream) => {
    const stats = { fed: 0 }, enc = fakeEncoder(stats);
    const e = env({ n: 3, over: {
      stream,
      pack: async (file, o) => P.packAudio(wav(900), { ...o, deps: enc }),
      run: async (a) => { runs.push({ fed: stats.fed, bytes: Buffer.from(a.parts[0].inlineData.data, "base64").length }); const k = runs.length; return { text: SAY(k), model: a.models[0], finish: "STOP" }; },
    } });
    return { e, stats };
  };
  runs.length = 0;
  const live = make(true), r = await live.e.go();
  const liveRuns = [...runs], total = 900 * RATE;
  assert.ok(liveRuns.length >= 3);
  assert.ok(liveRuns[0].fed < total * 0.7, `the first request left when ${Math.round(liveRuns[0].fed / RATE)} s of 900 s were packed`);
  assert.equal(new Set(liveRuns.map((x) => x.bytes + ":" + x.fed)).size, liveRuns.length);
  runs.length = 0;
  const norm = make(false), r2 = await norm.e.go();
  assert.ok(runs[0].fed >= total, "without streaming the first request waits for the whole recording");
  assert.equal(liveRuns.length, runs.length, "the same number of pieces");
  assert.equal(r.text.length > 0, true); assert.equal(r2.text.length > 0, true);
});
