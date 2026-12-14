/* v4.07 · the pointed check, piece by piece while the others are still being heard; and locating a word by SPEECH time.  SIMULATED model. */
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/lib/audio.js";
import { answer as resolveAnswer, kindOf, promptOf } from "./helpers/resolve-fake.mjs";
import * as P from "../src/lib/audiopack.js";
import * as V from "../src/lib/audioverify.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const L31 = "gemini-3.1-flash-lite", L35 = "gemini-3.5-flash-lite";

test("timeAt: even spread without speech data; spread over the SPEECH when it is given (a long pause no longer shifts the words)", () => {
  assert.equal(V.timeAt(0, 100, 0.5), 50);
  assert.equal(V.timeAt(0, 100, 0.5, null), 50);
  const v = new Float32Array(100).fill(1); for (let s = 0; s < 40; s++) v[s] = 0;          // the first 40 s are silent
  assert.equal(V.timeAt(0, 100, 0.5, v), 70, "half of the words are said by the 70-second mark");
  assert.equal(V.timeAt(0, 100, 0, v), 40);
  assert.equal(V.timeAt(0, 100, 1, v), 100);
  assert.equal(V.timeAt(0, 100, 0.5, new Float32Array(100)), 50, "no speech measured: the even estimate");
  assert.equal(V.timeAt(50, 80, 0.5, v), 65, "a piece in the middle");
});

test("voicedPerSecond: the share of each second that is speech", () => {
  const frames = new Float32Array(50 * 3).fill(0.1); frames.fill(0, 0, 50);                  // 1 s silent, then 2 s of speech
  const v = P.voicedPerSecond(frames);
  assert.equal(v.length, 3); assert.ok(v[0] < 0.05 && v[1] > 0.95 && v[2] > 0.95);
  assert.equal(P.voicedPerSecond(new Float32Array(0)), null); assert.equal(P.voicedPerSecond(null), null);
});

test("planWindows with `voiced`: the window follows the speech", () => {
  const pieces = [{ from: 0, to: 600, text: "x".repeat(1000) }], v = new Float32Array(600).fill(1); for (let s = 0; s < 300; s++) v[s] = 0;
  const review = [{ start: 500, end: 510, why: "english-in-arabic" }];
  const even = V.planWindows({ pieces, review, textLength: 1000, opts: { ...V.VERIFY, maxShare: 1 } })[0], voiced = V.planWindows({ pieces, review, textLength: 1000, opts: { ...V.VERIFY, maxShare: 1, voiced: v } })[0];
  assert.ok(even.from < 300 && voiced.from > 400, `even ${even.from}, voiced ${voiced.from}`);
});

/* ── through transcribeAudio, chunked ── */
const SAY = (i) => `المريض رقم ${i} بياخد الدوا كل ثمان ساعات وبيحصل Tetanus لما الكالسيوم يقل وإز إنديوس ثرو ذا أكشن وبعدين بنتابع الحالة بدقة`;
let seq = 0;
function ogg(i, secs = 300) {
  const pk = Array.from({ length: secs * 50 + i }, (_, k) => new Uint8Array([0x78, k & 255, 1, 2])), head = P.opusHead(312);
  return P.oggOpusFile(pk, { head, inputSamples: secs * 16000 });
}
function env({ n = 2, askJson, over = {} } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV407P2_SECRET_${String(++seq).padStart(6, "0")}`, events = [], asks = [], logs = [];
  let t = Date.UTC(2026, 11, 6, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: ogg(i), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const idx = new Map(chunks.map((c, i) => [c.blob.size, i]));
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, checkOn: true, pointedVerify: true, log: (a, b) => logs.push([a, b]),
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: [L31, L35], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { const i = idx.get(Buffer.from(a.parts[0].inlineData.data, "base64").length); events.push(`run-${i}`); return { text: SAY(i), model: a.models[0], finish: "STOP" }; },
    askJson: async (a) => {
      const kind = kindOf(a);
      asks.push({ kind, model: a.model, body: a.body }); events.push(`ask-${kind}`);
      return askJson ? askJson(kind, a) : kind === "resolve"
        ? { text: JSON.stringify(resolveAnswer(promptOf(a), { english: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }] })) }
        : { text: JSON.stringify({ verdicts: (a.body.contents[0].parts[1].text.match(/^\d+(?=\.)/gm) || []).map((id) => ({ id: Number(id), decision: "replace", text: "Tetany", confidence: "high" })) }) };
    },
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 29 + seq) & 255)], "Calcium.mp3", { type: "audio/mpeg" });
  return { key, events, asks, logs, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, terms: ["Tetany"], ...opts }) };
}

test("per piece: each piece gets ONE text repair and ONE short clip question, answered and applied; the changes are listed and reach the final text", async () => {
  const e = env({ n: 2 }), r = await e.go();
  assert.equal(e.asks.filter((a) => a.kind === "resolve").length, 2);
  assert.equal(e.asks.filter((a) => a.kind === "verify").length, 2);
  assert.ok(e.asks.filter((a) => a.kind === "resolve").every((a) => a.model === L35), "text-only: the other Lite engine");
  assert.ok(e.asks.filter((a) => a.kind === "verify").every((a) => a.model === L31 && a.body.contents[0].parts[0].inlineData));
  assert.equal(r.text.split("is induced through the action").length - 1, 2);
  assert.equal(r.text.split("Tetany").length - 1, 2); assert.ok(!r.text.includes("Tetanus"));
  assert.ok(r.edits.filter((x) => x.why === "term-verified").length === 2 && r.edits.filter((x) => x.why === "english-resolved").length === 2);
  assert.equal(r.check.resolveEdits, 2); assert.equal(r.check.applied, 2);
  assert.ok(r.heard.includes("Tetanus"), "the first hearing is kept as it was");
});

test("per piece: the check of an early piece is asked while a later piece is still being heard (not after everything)", async () => {
  let release, calls = 0;
  const gate = new Promise((res) => { release = res; }), order = [];
  const e = env({ n: 2, over: {
    run: async (a) => { const first = calls++ === 0; if (!first) await gate; order.push(first ? "run-first-done" : "run-second-done"); return { text: SAY(first ? 0 : 1), model: a.models[0], finish: "STOP" }; },
    askJson: async (a) => { order.push("ask"); setTimeout(release, 30); return { text: a.body.generationConfig.responseSchema.properties.verdicts ? '{"verdicts":[]}' : '{"english":[],"off":[]}' }; },
  } });
  await e.go();
  assert.ok(order.indexOf("ask") >= 0 && order.indexOf("ask") < order.indexOf("run-second-done"), order.join(" "));
});

test("per piece: the final stage does not ask again (no duplicate question for a piece already checked)", async () => {
  const e = env({ n: 2 });
  await e.go();
  assert.equal(e.asks.length, 4, "2 pieces × (1 resolve + 1 verify), nothing more at the end");
});

test("per piece: a model that fails or answers rubbish costs nothing but the questions; the transcript is complete and unchanged", async () => {
  const bad = env({ n: 2, askJson: () => { throw Object.assign(new Error("x"), { status: 500 }); } });
  const r = await bad.go();
  assert.ok(r.text.includes("Tetanus") && r.text.includes("إز إنديوس") && !r.edits.some((x) => /verified|repaired/.test(x.why)));
  const junk = env({ n: 2, askJson: () => ({ text: "<<<not json>>>" }) });
  const r2 = await junk.go();
  assert.ok(r2.text.includes("Tetanus"));
});

test("per piece: off by default (the switch is not given) → no question at all", async () => {
  const e = env({ n: 2, over: { checkOn: false } });
  const r = await e.go();
  assert.equal(e.asks.length, 0); assert.equal(r.check, undefined);
});
void Q; void S; void R;

test("v5.0: the text request of a piece is asked WHILE its second hearing is still running (not after it), and the second hearing is merged into the text the request already repaired", async () => {
  let release; const gate = new Promise((r) => { release = r; }), order = [];
  const e = env({ n: 2, over: {
    english: async () => { order.push("english-start"); await gate; order.push("english-done"); return { text: SAY(0) }; },
    askJson: async (a) => { const kind = kindOf(a); order.push(`ask-${kind}`); if (kind === "resolve") setTimeout(release, 20); return { text: kind === "resolve" ? JSON.stringify(resolveAnswer(promptOf(a), { english: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }] })) : '{"verdicts":[]}' }; },
  } });
  const r = await e.go({ english: "lite" });
  assert.ok(order.indexOf("english-start") >= 0 && order.indexOf("ask-resolve") >= 0, order.join(" "));
  assert.ok(order.indexOf("ask-resolve") < order.indexOf("english-done"), "the text request does not wait for the second hearing: " + order.join(" "));
  assert.match(r.text, /is induced through the action/);
});
