/* v3.98 · review of v3.97: project-wide minute window, the 25 tokens/s arithmetic, why a piece went to Lite, and the Interactions API request.
   The network is FAKE: the shapes follow Google's documentation pages, they were never accepted by the live service. */
import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/lib/audiosched.js";
import * as A from "../src/lib/audio.js";
import * as T from "../src/lib/transcribe-model.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const TM = "gemini-3.5-transcribe", LITE = "gemini-3.5-flash-lite";
const sched = () => { const c = { t: Date.UTC(2026, 11, 4, 12) }; return { c, s: S.createScheduler({ now: () => c.t, sleep: async (ms) => { c.t += ms; }, dead: () => 0 }) }; };

test("two keys do not double the minute allowance (limits belong to the project)", () => {
  const { s, c } = sched();
  assert.ok(s.tryReserve("keyA", TM, 7500));
  assert.equal(s.tryReserve("keyB", TM, 7500), null);
  assert.equal(s.reason("keyB", TM, 7500), "tpm");
  c.t += 61001;
  assert.ok(s.tryReserve("keyB", TM, 7500));
  for (let i = 0; i < 15; i++) assert.ok(s.tryReserve(i % 2 ? "keyA" : "keyB", LITE, 100));
  assert.equal(s.tryReserve("keyC", LITE, 100), null);
});
test("a 429 closes the breaker of that key only: a key of another project may still be tried", () => {
  const { s } = sched();
  s.trip("keyA", TM, { status: 429, quota: { kind: "minute", retryMs: 30000 } });
  assert.equal(s.reason("keyA", TM, 100), "circuit-open");
  assert.ok(s.tryReserve("keyB", TM, 100));
});
test("25 tokens a second: a 5-minute piece is 7500 of the 10K, so a second one waits for the next minute; the vocabulary is counted too", () => {
  const { s, c } = sched();
  assert.equal(s.estimate(TM, 300), 7500);
  assert.equal(s.estimate(TM, 300, 900), 7800);
  assert.ok(s.tryReserve("k", TM, 7800));
  assert.equal(s.tryReserve("k", TM, 2201), null);
  assert.ok(s.tryReserve("k", TM, 2200));
  c.t += 61001;
  assert.equal(s.reason("k", TM, s.estimate(TM, 480)), "too-large");
});
test("the window starts when the request is really sent; an upload that fails leaves no trace in it", () => {
  const { s, c } = sched();
  const a = s.tryReserve("k", TM, 7500);
  c.t += 40000; a.sent();
  c.t += 30000;                                             // 70 s after the reservation, 30 s after the send
  assert.equal(s.tryReserve("k", TM, 7500), null);
  c.t += 31001; const b = s.tryReserve("k", TM, 7500); assert.ok(b);
  b.cancel(); assert.ok(s.tryReserve("k", TM, 7500));
});
test("the audio-modality token count teaches the rate", () => {
  const { s } = sched();
  s.tryReserve("k", TM, 7500).ok({ promptTokens: 8100, audioTokens: 7500, secs: 300 });
  assert.equal(s.estimate(TM, 300), 7500);
});

let seq = 0;
function job({ n, secs, via }) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter(); T.__resetTranscribeModel();
  const { s } = sched(), logs = [], mem = new Map();
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * secs, to: (i + 1) * secs, overlapBefore: 0 }));
  const text = (a) => `القطعة رقم ${atob(a.parts[0].inlineData.data).length - 2000} فيها كلام واضح ومفهوم`;
  const deps = { sched: s, tmodel: TM, keys: () => [], staggerMs: 0, uploads: false, verify: false, lists: () => ({ fast: [LITE], pro: [] }),
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * secs, chunks }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async (k) => mem.get(k) || {}, set: async (k, v) => { mem.set(k, v); }, del: async () => {} },
    viaModel: via || (async (a) => text(a)), run: async (a) => ({ text: text(a), finish: "STOP" }), ger: async (t) => ({ text: t, n: 0, skipped: "test" }), log: (t, d) => logs.push([t, d]) };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 7 + ++seq) & 255)], "x.mp3", { type: "audio/mpeg" });
  return { logs, go: () => A.transcribeAudio(file, { apiKey: `AIzaREVIEW${++seq}`, deps }) };
}
const routes = (logs) => logs.filter(([t]) => t === "audio-route").map(([, d]) => d);
test("diagnostics: no room beforehand is NOT reported as a 429", async () => {
  const j = job({ n: 4, secs: 300 }), r = await j.go();
  assert.deepEqual(r.route, { speech: 1, lite: 3, noCapacity: 3, circuitOpen: 0, quota429: 0, otherError: 0 });
  assert.ok(routes(j.logs).every((d) => d.why === "no-capacity" && d.reason === "tpm" && d.sent === false));
});
test("diagnostics: a real 429, then the open breaker, are told apart", async () => {
  const j = job({ n: 4, secs: 60, via: async () => { await new Promise((r) => setTimeout(r, 15)); throw Object.assign(new Error("quota"), { status: 429, quota: { kind: "minute", retryMs: 30000 } }); } });
  const r = await j.go();
  assert.equal(r.route.lite, 4); assert.equal(r.route.speech, 0);
  assert.equal(r.route.quota429 + r.route.noCapacity + r.route.circuitOpen, 4);
  assert.equal(r.route.quota429, routes(j.logs).filter((d) => d.sent === true).length);
  assert.ok(r.route.quota429 >= 1 && r.route.quota429 <= 3);
  assert.equal(r.route.otherError, 0);
});

/* ── the request itself ── */
const reply = (text = "نص التفريغ", extra = {}) => ({ id: "i1", status: "completed", steps: [{ type: "thought", content: [{ type: "text", text: "NOT THIS" }] }, { type: "model_output", content: [{ type: "text", text }] }], ...extra });
function net({ interaction = () => new Response(JSON.stringify(reply())), uploadStatus = 200 } = {}) {
  const seen = [];
  const fetchImpl = async (u, o = {}) => {
    const url = String(u); seen.push({ url, method: o.method || "GET", headers: o.headers || {}, body: o.body });
    if ((o.headers || {})["X-Goog-Upload-Command"] === "start") return new Response("{}", { status: uploadStatus, headers: { "x-goog-upload-url": "https://up.test/s" } });
    if (url === "https://up.test/s") return new Response(JSON.stringify({ file: { uri: "https://generativelanguage.googleapis.com/v1beta/files/a-1", name: "files/a-1", mimeType: "audio/ogg", state: "ACTIVE" } }));
    if (o.method === "DELETE") return new Response("{}");
    return interaction(seen);
  };
  return { seen, fetchImpl };
}
const parts = [{ inlineData: { mimeType: "audio/ogg", data: "T2dnUw==" } }, { text: "not sent" }];
const tick = () => new Promise((r) => setTimeout(r, 5));

test("Files API upload → /v1beta/interactions with the documented body → delete; usage is read", async () => {
  T.__resetTranscribeModel();
  const { seen, fetchImpl } = net({ interaction: () => new Response(JSON.stringify(reply("نص التفريغ", { usage: { total_input_tokens: 7800, input_tokens_by_modality: [{ modality: "text", tokens: 300 }, { modality: "audio", tokens: 7500 }] } }))) });
  let usage = null, sends = 0;
  const out = await T.transcribeViaModel({ apiKey: "AIzaK", parts, fetchImpl, vocabulary: ["Calcitonin"], languageCodes: ["ar-EG", "en-US"], onUsage: (u) => { usage = u; }, onSend: () => sends++ });
  await tick();
  assert.equal(out, "نص التفريغ", "thought steps are not transcript");
  assert.match(seen[0].url, /\/upload\/v1beta\/files$/);
  const call = seen.find((x) => /\/v1beta\/interactions$/.test(x.url));
  assert.equal(call.method, "POST"); assert.equal(call.headers["x-goog-api-key"], "AIzaK");
  assert.deepEqual(JSON.parse(call.body), { model: TM, input: [{ type: "audio", uri: "https://generativelanguage.googleapis.com/v1beta/files/a-1", mime_type: "audio/ogg" }], store: false,
    generation_config: { transcription_config: { mode: { type: "verbatim" }, custom_vocabulary: ["Calcitonin"], language_codes: ["ar-EG", "en-US"] } } });
  assert.deepEqual([seen.at(-1).method, seen.at(-1).url], ["DELETE", "https://generativelanguage.googleapis.com/v1beta/files/a-1"]);
  assert.deepEqual(usage, { promptTokenCount: 7800, audioTokens: 7500 }); assert.equal(sends, 1);
});
test("custom_vocabulary never travels with word timestamps or diarization; vocabulary is capped", () => {
  for (const o of [{}, { vocabulary: Array.from({ length: 500 }, (_, i) => `t${i}`) }, { languageCodes: ["ar-EG"] }]) {
    const cfg = T.transcriptionConfig(o);
    assert.deepEqual(Object.keys(cfg.mode), ["type"]);
    assert.ok(!/timestamp|diarization|smart/i.test(JSON.stringify(cfg)));
    assert.ok((cfg.custom_vocabulary || []).length <= T.VOCAB_MAX);
  }
});
test("answers that are not a finished transcript are refused", () => {
  for (const status of ["incomplete", "failed", "cancelled", "in_progress", "requires_continuation"]) assert.throws(() => T.parseInteraction(reply("x", { status })), (e) => e.unfinished === true);
  assert.throws(() => T.parseInteraction({ status: "completed", steps: [] }), (e) => e.emptyReply === true);
  assert.throws(() => T.parseInteraction({ candidates: [{ content: { parts: [{ text: "old shape" }] } }] }), (e) => e.emptyReply === true);
});
test("a failed upload sends nothing to the model; an HTTP error keeps its status (string error codes included)", async () => {
  const down = net({ uploadStatus: 500 });
  await assert.rejects(T.transcribeViaModel({ apiKey: "k", parts, fetchImpl: down.fetchImpl }), (e) => e.upload === true && S.classifyError(e) === "network");
  assert.ok(!down.seen.some((x) => /interactions/.test(x.url)));
  const bad = net({ interaction: () => new Response(JSON.stringify({ error: { code: "https://x/errors/rate_limit", message: "Rate limit exceeded" } }), { status: 429 }) });
  await assert.rejects(T.transcribeViaModel({ apiKey: "k", parts, fetchImpl: bad.fetchImpl }), (e) => e.status === 429 && S.classifyError(e) === "quota-minute");
  await tick();
  assert.equal(bad.seen.at(-1).method, "DELETE", "the file is removed after a failure too");
});
