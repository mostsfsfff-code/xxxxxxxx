/* v4.07 · ALL the accuracy features are ON by default (prompt v407, pointed check, streaming, positional terms, "suspect" second hearing), each one can be turned off with one switch,
   and each one falls back by itself.  SIMULATED packer / model: these tests prove what is switched on, the order of events and the fall-backs; they say nothing about recognition quality.
   The legacy seam of tests/register.mjs is REMOVED here, so this file runs the production defaults. */
import test from "node:test";
import assert from "node:assert/strict";
import * as F from "../src/lib/audioflags.js";
import * as A from "../src/lib/audio.js";
import { answer as resolveAnswer, kindOf, promptOf } from "./helpers/resolve-fake.mjs";
import * as P from "../src/lib/audioprompt.js";
import * as C from "../src/lib/audiocheck.js";
import * as D from "../src/lib/docs.js";
import * as K from "../src/lib/audiopack.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

delete globalThis.__CLINIX_ASR_LEGACY__;                       // production defaults from here on

const L31 = "gemini-3.1-flash-lite", L35 = "gemini-3.5-flash-lite";
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const reset = () => { window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter(); };

test("the production defaults: prompt v407 · check ON · stream ON · positional terms ON · second hearing «suspect»", () => {
  reset();
  assert.equal(F.promptFlag(), "v407"); assert.equal(F.checkFlag(), true); assert.equal(F.streamFlag(), true); assert.equal(F.termsFlag(), true); assert.equal(F.englishFlag(), "suspect"); assert.equal(F.offTopicFlag(), true); assert.equal(F.verifyFlag(), false, "v5.0: the audio verification is off by default");
  window.localStorage.setItem(F.FLAG_KEYS.verify, "1"); assert.equal(F.verifyFlag(), true); window.localStorage.setItem(F.FLAG_KEYS.verify, "0"); assert.equal(F.verifyFlag(), false); reset();
  assert.equal(P.promptMode(), "v407"); assert.equal(C.checkOn(), true); assert.equal(A.streamOn(), true); assert.equal(A.termsPosOn(), true); assert.equal(D.englishMode(), "suspect");
});

test("every switch has an off value that brings the pre-v4.07 behaviour back; junk values change nothing", () => {
  reset();
  const set = (k, v) => window.localStorage.setItem(F.FLAG_KEYS[k], v);
  set("prompt", "v400"); assert.equal(F.promptFlag(), "v400");
  set("check", "0"); assert.equal(F.checkFlag(), false);
  set("stream", "0"); assert.equal(F.streamFlag(), false);
  set("terms", "all"); assert.equal(F.termsFlag(), false);
  for (const v of ["off", "lite", "flash", "suspect"]) { set("english", v); assert.equal(F.englishFlag(), v); assert.equal(D.englishMode(), v); }
  reset();
  for (const k of ["prompt", "check", "stream", "terms", "english"]) window.localStorage.setItem(F.FLAG_KEYS[k], "???");
  assert.deepEqual([F.promptFlag(), F.checkFlag(), F.streamFlag(), F.termsFlag(), F.englishFlag()], ["v407", true, true, true, "suspect"]);
  window.localStorage.setItem(F.FLAG_KEYS.check, "1"); window.localStorage.setItem(F.FLAG_KEYS.stream, "1"); window.localStorage.setItem(F.FLAG_KEYS.terms, "pos"); window.localStorage.setItem(F.FLAG_KEYS.prompt, "v407");
  assert.deepEqual([F.promptFlag(), F.checkFlag(), F.streamFlag(), F.termsFlag()], ["v407", true, true, true], "the old opt-in values still mean ON");
  reset();
});

test("a storage that throws never breaks the defaults", () => {
  const real = window.localStorage;
  window.localStorage = { getItem() { throw new Error("denied"); } };
  try { assert.deepEqual([F.promptFlag(), F.checkFlag(), F.streamFlag(), F.termsFlag(), F.englishFlag()], ["v407", true, true, true, "suspect"]); } finally { window.localStorage = real; }
});

/* ── the whole pipeline under the defaults: NO flag, NO switch in `deps` ── */
const BONE = "Osteoblast osteoclast calcitonin parathyroid hormone calcium deposition resorption. ".repeat(12);
const KIDNEY = "Aldosterone angiotensin renin glomerular filtration nephron tubular reabsorption. ".repeat(12);
const CONTEXT = { title: "Calcium and kidney", items: [{ name: "slides.pdf", ptext: `${BONE}\n${KIDNEY}` }] };
/* completely different sentences per piece: the pipeline drops a sentence that repeats an earlier one */
const SAYS = [
  "المريض رقم صفر بياخد الدوا كل ثمان ساعات وبيحصل Tetanus لما الكالسيوم يقل في الدم",
  "النهارده هنشرح وظايف الكلى وإزاي بتفلتر الدم وبتتحكم في الصوديوم والبوتاسيوم والمية",
  "بعد كده ننتقل للجهاز التنفسي وتبادل الغازات جوه الحويصلات الهوائية في الرئة وبيحصل Tetanus برضه",
  "وفي الآخر نراجع الجرعات ونحسب سرعة المحلول بالنقط في الدقيقة لكل مريض على حدة",
];
const SAY = (i) => SAYS[(i ?? 0) % 4];
const DOUBTFUL = (i) => `${SAY(i)} واسمها ال دي بتبني العظم وإز إنديوس ثرو ذا أكشن وكمان ال تانية مش واضحة`;

function ogg(i, secs = 300) {
  const pk = Array.from({ length: secs * 50 + i }, (_, k) => new Uint8Array([0x78, k & 255, 1, 2]));
  return K.oggOpusFile(pk, { head: K.opusHead(312), inputSamples: secs * 16000 });
}
let seq = 0;
function env({ n = 3, say = (i) => (i === 1 ? DOUBTFUL(i) : SAY(i)), packScript, askJson, english, run } = {}) {
  reset();
  const key = `AIzaV407D_SECRET_${String(++seq).padStart(6, "0")}`, events = [], asks = [], runs = [], seconds = [], logs = [];
  let t = Date.UTC(2026, 11, 6, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: ogg(i), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const idx = new Map(chunks.map((c, i) => [c.blob.size, i]));
  const pack = packScript || (async (file, o) => {
    for (let i = 0; i < n; i++) { if (o.stream) o.stream.onChunk(chunks[i], i); events.push(`pack-emit-${i}`); await tick(15); }
    events.push("pack-done");
    return { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks };
  });
  const deps = {                                                              // NOTE: no `stream`, `checkOn`, `prompts`, `termsPos` here — the defaults decide
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: (a, b) => logs.push([a, b]),
    pack: (f, o) => pack(f, o, { chunks }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: [L31, L35], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: run || (async (a) => { const i = idx.get(Buffer.from(a.parts[0].inlineData.data, "base64").length); events.push(`run-${i}`); runs.push({ i, system: a.system, parts: a.parts.map((p) => p.text), spec: a.spec }); await tick(2); return { text: say(i), model: a.models[0], finish: "STOP" }; }),
    askJson: async (a) => {
      const kind = kindOf(a);
      asks.push({ kind, model: a.model }); events.push(`ask-${kind}`);
      if (askJson) return askJson(kind, a);
      return kind === "resolve"
        ? { text: JSON.stringify(resolveAnswer(promptOf(a), { english: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }] })) }
        : { text: JSON.stringify({ verdicts: (a.body.contents[0].parts[1].text.match(/^\d+(?=\.)/gm) || []).map((id) => ({ id: Number(id), decision: "replace", text: "Tetany", confidence: "high" })) }) };
    },
    english: async (a) => { seconds.push(a.model); events.push("english"); if (english) return english(a); const i = idx.get(Buffer.from(a.audio.inlineData.data, "base64").length); return { text: say(i) }; },      // a second hearing that agrees with the first
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 41 + seq) & 255)], "Calcium.mp3", { type: "audio/mpeg" });
  return { key, events, asks, runs, seconds, logs, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, context: CONTEXT, terms: undefined, ...opts }) };
}

test("defaults, end to end: v407 instructions · pieces leave while packing · positional terms · pointed check · second hearing only for the doubtful piece", async () => {
  const e = env(), r = await e.go();
  // prompt v407
  assert.ok(e.runs.length >= 3);
  for (const x of e.runs) { assert.equal(x.system, P.SYSTEM_V407); assert.equal(x.parts[1], P.USER_V407); assert.ok(x.parts.includes(P.NOTE_V407)); assert.ok(x.parts.every((p) => !/[\u0600-\u06FF]/.test(String(p).replace(/«[^»]*»/g, "").replace(/\([^)]*\)/, ""))), "no Arabic sentence around the audio (only the quoted tail of the previous piece)"); assert.deepEqual(x.spec.levels, ["medium"], "the thinking floor is untouched"); }
  // streaming
  assert.ok(e.events.indexOf("run-0") >= 0 && e.events.indexOf("run-0") < e.events.indexOf("pack-done"), e.events.join(" "));
  // positional terms
  const hint = (i) => e.runs.find((x) => x.i === i).parts.at(-1);
  assert.match(hint(0), /osteo|calciton|parathyroid/i); assert.match(hint(2), /aldosterone|angiotensin|renin|glomerular|nephron/i); assert.notEqual(hint(0), hint(2));
  // pointed check
  assert.ok(e.asks.some((a) => a.kind === "resolve" && a.model === L35));
  assert.ok(!e.asks.some((a) => a.kind === "verify"), "v5.0: the audio verification asked ≈ 25 questions in three real runs and changed one word: it is OFF by default");
  assert.ok(r.edits.some((x) => x.why === "english-resolved"));
  assert.ok(r.text.includes("Tetanus"), "without the audio verification a term is not re-asked: the draft stands"); assert.ok(r.heard.includes("Tetanus"), "the first hearing is kept as heard");
  // suspect second hearing: one doubtful piece out of three
  assert.equal(e.seconds.length, 1);
  assert.equal(r.english.done, 1);
});

test("defaults, fall-back 1: a packer that does not stream → the normal path, every piece once, a complete text", async () => {
  const e = env({ packScript: async (f, o, h) => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: h.chunks }) });
  const r = await e.go();
  assert.deepEqual(e.runs.map((x) => x.i).sort(), [0, 1, 2]);
  assert.ok(r.text.includes("صفر") && r.text.includes("الكلى") && r.text.includes("التنفسي"));
  assert.ok(e.logs.some(([a, b]) => a === "audio-pack" && b.stream === "dropped"));
});

test("defaults, fall-back 2: the packer reports a failure after a piece left → streamed work dropped, the normal path gives the complete text", async () => {
  const e = env({ packScript: async (f, o, h) => { o.stream.onChunk(h.chunks[0], 0); await tick(20); o.stream.onFail(new Error("way failed")); return { blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: 900, chunks: h.chunks }; } });
  const r = await e.go();
  assert.ok(r.text.includes("صفر") && r.text.includes("الكلى") && r.text.includes("التنفسي"));
});

test("defaults, fall-back 3: the check's model fails, or answers rubbish → the transcript is complete, with nothing changed by the check", async () => {
  for (const askJson of [() => { throw Object.assign(new Error("boom"), { status: 500 }); }, () => ({ text: "<<<not json>>>" })]) {
    const e = env({ askJson }), r = await e.go();
    assert.ok(r.text.includes("Tetanus") && r.text.includes("إز إنديوس ثرو ذا أكشن"));
    assert.ok(!r.edits.some((x) => /term-verified|english-resolved/.test(x.why)));
    assert.deepEqual(e.runs.map((x) => x.i).sort(), [0, 1, 2]);
  }
});

test("defaults, fall-back 4: the second hearing fails → the first hearing's text stands", async () => {
  const e = env({ english: () => { throw Object.assign(new Error("english boom"), { status: 500 }); } }), r = await e.go();
  assert.ok(r.text.includes("الكلى"));
});

test("defaults, fall-back 5: a real error of a piece while packing goes on is the error shown, not «abort»", async () => {
  const boom = Object.assign(new Error("bad request from the server"), { status: 400 });
  const e = env({ run: async () => { throw boom; }, packScript: async (f, o, h) => {
    o.stream.onChunk(h.chunks[0], 0);
    await new Promise((res, rej) => { o.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" })), { once: true }); setTimeout(res, 2000); });
    return null;
  } });
  await assert.rejects(e.go(), (x) => x.name !== "AbortError" && /request|الطلب/i.test(x.message));
});

test("defaults, the student's cancel is an AbortError", async () => {
  const ctrl = new AbortController();
  const e = env({ packScript: async (f, o, h) => { o.stream.onChunk(h.chunks[0], 0); ctrl.abort(); await tick(10); return null; } });
  await assert.rejects(e.go({ signal: ctrl.signal }), (x) => x.name === "AbortError");
});

test("rollback, one switch at a time: each one brings the pre-v4.07 behaviour back, the others stay on", async () => {
  // prompt
  let e = env(); window.localStorage.setItem(F.FLAG_KEYS.prompt, "v400"); await e.go();
  assert.ok(e.runs.every((x) => x.system === A.AUDIO_SYSTEM && x.parts[1] === A.AUDIO_USER && x.parts.includes(A.LITE_NOTE)));
  assert.ok(e.asks.length > 0, "the check is still on");
  // check
  e = env(); window.localStorage.setItem(F.FLAG_KEYS.check, "0"); let r = await e.go();
  assert.equal(e.asks.length, 0); assert.equal(r.check, undefined); assert.ok(e.runs.every((x) => x.system === P.SYSTEM_V407));
  // stream
  e = env(); window.localStorage.setItem(F.FLAG_KEYS.stream, "0"); await e.go();
  assert.ok(e.events.indexOf("run-0") > e.events.indexOf("pack-done"), "nothing is sent before the packer is done");
  // terms
  e = env(); window.localStorage.setItem(F.FLAG_KEYS.terms, "all"); await e.go();
  assert.equal(e.runs.find((x) => x.i === 0).parts.at(-1), e.runs.find((x) => x.i === 2).parts.at(-1), "the same lecture-wide line for every piece");
  // english
  for (const [mode, count] of [["off", 0], ["lite", 3]]) {
    e = env(); window.localStorage.setItem(F.FLAG_KEYS.english, mode); await e.go();
    assert.equal(e.seconds.length, count, mode);
  }
});

test("all the switches off = the v4.06.1 pipeline: no check, no streaming, no second hearing, the v4.00 text", async () => {
  const e = env();
  for (const [k, v] of [["prompt", "v400"], ["check", "0"], ["stream", "0"], ["terms", "all"], ["english", "off"], ["offtopic", "0"]]) window.localStorage.setItem(F.FLAG_KEYS[k], v);
  const r = await e.go();
  assert.equal(e.asks.length, 0); assert.equal(e.seconds.length, 0);
  assert.ok(e.events.indexOf("run-0") > e.events.indexOf("pack-done"));
  assert.ok(e.runs.every((x) => x.system === A.AUDIO_SYSTEM));
  assert.ok(r.text.includes("Tetanus") && r.text.includes("إز إنديوس"));
  assert.equal(r.english, undefined); assert.equal(r.check, undefined);
});

test("a recording that is NOT cut (single request) under the defaults: the check, the v407 text and the suspect second hearing still work, nothing streams", async () => {
  const e = env({ say: DOUBTFUL, packScript: async () => null });
  const r = await e.go();
  assert.equal(e.runs.length, 1);
  assert.equal(e.runs[0].system, P.SYSTEM_V407);
  assert.ok(e.asks.some((a) => a.kind === "resolve"), "the final check ran on the whole text");
  assert.equal(e.seconds.length, 1);
  assert.ok(r.text.includes("is induced through the action"));
});
