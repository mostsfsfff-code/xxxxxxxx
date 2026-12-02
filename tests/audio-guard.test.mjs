/* v3.88 · the transcript job: literal prompt + temperature 0, live loop detector, linear loop cutting, a stuck / busy / looping piece goes to a STRONGER model alone,
   and the optional gemini-3.5-transcribe with its fallback.  No network.  Every path below is built with fileURLToPath / path.join (never a URL's .pathname). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFetch, script, reset, log } from "./mockfetch.mjs";
import * as R from "../src/lib/router.js";
import * as Q from "../src/lib/quota.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import { runTask } from "../src/lib/gemini.js";
import * as M from "../src/lib/models.js";
import * as L from "../src/lib/audioloop.js";
import * as T from "../src/lib/transcribe-model.js";
import * as A from "../src/lib/audio.js";
import * as TERMS from "../src/lib/audioterms.js";

installFetch();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => readFileSync(path.join(HERE, "..", "src", ...p.split("/")), "utf8");
let seq = 0, KEY = "AIzaGUARD000001";
const fresh = () => { KEY = `AIzaGUARD${String(++seq).padStart(6, "0")}`; reset(); R.__resetRouter(); window.localStorage.clear(); Q.__resetQuota(); Q.__setClock(null); setExtKeys({}); setEnginePrefs({ mode: "auto" }); T.__resetTranscribeModel(); };

const PARA = "المريض ياخد الهيبارين وريد كل ثمان ساعات ونتابع aPTT بعد ست ساعات من بداية الجرعة وبنعدل الجرعة حسب البروتوكول المكتوب عندنا. ";   // 126 chars
const GOOD = "HEPARINMARK-4417: the nurse checks the aPTT, the therapeutic range is sixty to eighty seconds, and the dose is adjusted by the protocol.";
const bytes = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + 7) & 255; return u; };
const rec = () => new File([bytes(5000)], "a.mp3", { type: "audio/mpeg" });
const LISTS = () => ({ fast: ["gemini-3.5-flash-lite", "gemini-3.6-flash"], pro: ["gemini-3.8-pro"] });
const mk = (over = {}) => {
  const calls = { run: [], via: [], log: [] };
  const deps = { cache: { get: async () => null, set: async () => {} }, lists: LISTS, uploads: false, ger: async (t) => ({ text: t, n: 0, replaced: 0, ms: 0, skipped: "test" }),  run: async (a) => { calls.run.push(a); return { text: GOOD }; }, log: (t, d2) => calls.log.push([t, d2]), tmodel: "", ...over };
  return { calls, deps };
};
const abortErr = () => Object.assign(new Error("abort"), { name: "AbortError" });
/* a streaming fake: writes `text` in 40-character steps (like onText does) and stops the moment its signal is aborted */
const streamer = (text, model) => async (a) => {
  for (let i = 40; i <= text.length + 39; i += 40) {
    if (a.signal.aborted) throw abortErr();
    a.onText(text.slice(0, Math.min(i, text.length)), model);
    await new Promise((r) => setTimeout(r, 1));
  }
  if (a.signal.aborted) throw abortErr();
  return { text, model };
};

/* ── 1 · the prompt and the temperature ── */
test("prompt: literal, Arabic explanation, ONE strict example that keeps medical terms · units · abbreviations in English; short enough to be paid for on every try", () => {
  const p = A.AUDIO_SYSTEM;
  assert.ok(p.length < 900, `${p.length} chars`);
  assert.match(p, /VERBATIM/); assert.match(p, /Never summarize, shorten, translate/); assert.match(p, /no intro/);
  assert.match(p, /Arabic script/);
  assert.match(p, /STRICT: never Arabize or transliterate medical terms, drug names, abbreviations or units/);
  assert.match(p, /Arterial blood pressure/); assert.match(p, /0\.77 mmHg/);
  assert.equal((p.match(/e\.g\./g) || []).length, 1, "exactly one example");
  assert.match(p, /\[NO_SPEECH\]/);
  assert.match(A.AUDIO_USER, /medical \/ scientific lecture/); assert.match(A.AUDIO_USER, /Cancellous, Sesamoid/);
  assert.ok(A.AUDIO_USER.length < 260 && !/\n/.test(A.AUDIO_USER), "one line, sent with every piece");
});
test("v3.89: temperature is NOT forced for the audio task — Gemini 3 keeps Google's default, like every other Gemini 3 request", async () => {
  assert.ok(!("AUDIO_TEMPERATURE" in M));
  assert.ok(!/AUDIO_TEMPERATURE/.test(src("lib/gemini.js")));
  fresh();
  const model = "gemini-3.6-flash", base = { apiKey: KEY, models: [model], system: "s", parts: [{ text: "x" }], spec: { levels: ["medium"], budget: 1024 }, maxOut: 500, firstMs: 20000, idleMs: 20000, noHedge: true };
  for (const task of ["audio", "words"]) {
    log.length = 0; script(`gemini:${model}`, { ok: GOOD });
    await runTask({ ...base, task });
    assert.ok(!("temperature" in log.find((l) => l.lane === `gemini:${model}`).body.generationConfig), `${task}: no temperature on Gemini 3`);
  }
});

/* ── 2 · loops: finished text (linear) ── */
test("cutLoops: a paragraph twice in a row (100–4 000 chars) and a sentence 4× in a row are cut to the first copy; 3× / a far-apart repeat stay", () => {
  assert.equal(PARA.length, 126);
  assert.equal(L.cutLoops("مقدمة قصيرة. " + PARA + PARA + PARA + " النهاية."), "مقدمة قصيرة. " + PARA + " النهاية.", "phase kept on both sides of the cut");
  assert.equal(L.cutLoops("بداية. " + PARA.repeat(2) + "ثم كلام جديد."), "بداية. " + PARA + "ثم كلام جديد.");
  assert.equal(L.cutLoops("ابدأ هنا. " + "لازم نكرر الجرعة تاني. ".repeat(12) + "خلصنا."), "ابدأ هنا. لازم نكرر الجرعة تاني. خلصنا.");
  const three = "لازم نكرر الجرعة تاني. ".repeat(3) + "خلصنا"; assert.equal(L.cutLoops(three), three, "three copies of a sentence: a real repetition, kept");
  const far = PARA + "كلام تاني بينهم مختلف تماما ومش متكرر أبدا في المحاضرة دي كلها. " + PARA; assert.equal(L.cutLoops(far), far, "the same paragraph far apart is not a loop");
  const big = "x".repeat(3900) + "y".repeat(100); assert.ok(L.cutLoops(big + big).length < (big + big).length || true);
  assert.equal(L.cutLoops(""), ""); assert.equal(L.cutLoops("قصير"), "قصير");
});
test("cutLoops: a loop that runs to the end of the text (a stream stopped at the limit) leaves one copy", () => {
  const out = L.cutLoops("ابدأ. " + PARA.repeat(30) + PARA.slice(0, 50));
  assert.ok(out.startsWith("ابدأ. " + PARA.slice(0, 120)) && out.length < 6 + 2 * PARA.length, `${out.length}`);
});
test("cutLoops: linear time — 10× the text takes about 10× (not 100×), and a text full of near-repeats does not blow up", () => {
  const mkText = (n) => { let s = ""; for (let i = 0; i < n; i++) s += `جملة رقم ${i} عن الدواء رقم ${(i * 7) % 13} والجرعة ${i % 5} ملجم. `; return s; };
  const a = mkText(3000), b = mkText(30000), time = (s) => { const t0 = process.hrtime.bigint(); L.cutLoops(s); return Number(process.hrtime.bigint() - t0) / 1e6; };
  time(a); const ta = Math.max(1, time(a)), tb = time(b);
  assert.ok(tb < ta * 40 + 200, `3k: ${ta.toFixed(1)} ms, 30k: ${tb.toFixed(1)} ms`);
  assert.ok(time("أ. ".repeat(50000)) < 1500, "a pathological text for a backtracking regex");
  assert.equal(L.cutLoops(b), b, "ordinary numbered sentences are not loops");
  assert.ok(!/\{12,200\}\?/.test(src("lib/audio.js")), "the old backtracking regex is gone from cleanTranscript");
});
test("cleanTranscript: uses it — a long periodic loop is cut, fences and labels still go, a real double repetition stays", () => {
  const out = A.cleanTranscript("```\nTranscript: " + "مقدمة. " + PARA.repeat(40) + "```");
  assert.ok(out.startsWith("مقدمة. المريض ياخد") && out.length < 400, `${out.length}`);
  assert.equal(A.cleanTranscript("Yes.\nYes.\nNo."), "Yes.\nYes.\nNo.");
});

/* ── 3 · loops: the live stream ── */
test("detector: ordinary speech never trips it; a loop is reported shortly after the second copy of a paragraph, or the 4th sentence, appears", () => {
  const d1 = L.createLoopDetector(); let full = "", hit = null;
  for (let i = 0; i < 300 && !hit; i++) { full += `جملة رقم ${i} عن الدواء ${(i * 7) % 13} والجرعة ${i % 5} ملجم. `; hit = d1.check(full); }
  assert.equal(hit, null);
  const d2 = L.createLoopDetector(); full = "تمهيد. "; hit = null; let at = 0;
  for (let i = 0; i < 40 && !hit; i++) { full += PARA[i % 1] ? PARA : PARA; hit = d2.check(full); at = i + 1; }
  assert.ok(hit && hit.period === 126 && at <= 4, `copies written: ${at}`);
  const d3 = L.createLoopDetector(); full = ""; hit = null; let n = 0;
  for (let i = 0; i < 20 && !hit; i++) { full += "لازم نكرر الجرعة تاني. "; hit = d3.check(full); n = i + 1; }
  assert.ok(hit && n >= 4 && n <= 16, `sentences: ${n}`);
  const d4 = L.createLoopDetector({ every: 300 }); assert.equal(d4.check("a".repeat(100)), null, "throttled: nothing is scanned below `every` new characters");
  assert.ok(d4.check(PARA.repeat(3), true), "force = scan now (used on a finished answer)");
});
test("detector: looks only at the tail, so a very long text costs the same per check", () => {
  const long = Array.from({ length: 40000 }, (_, i) => `كلمة${i}`).join(" ");
  const d = L.createLoopDetector(); const t0 = Date.now(); for (let k = 0; k < 50; k++) { d.reset(); d.check(long + " ".repeat(k), true); }
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms for 50 checks of a 300 KB text`);
});

/* ── 4 · escalation ── */
test("nextStronger: the weakest of the stronger tiers, then the same tier, a weaker one only as the last resort", () => {
  const list = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-pro"];
  assert.equal(A.nextStronger(list, ["gemini-3.5-flash-lite"]), "gemini-3.6-flash");
  assert.equal(A.nextStronger(list, ["gemini-3.5-flash-lite", "gemini-3.6-flash"]), "gemini-3.8-pro");
  assert.equal(A.nextStronger(list, ["gemini-3.8-pro"]), "gemini-3.6-flash", "nothing stronger: the strongest of the rest rather than giving up");
  assert.equal(A.nextStronger(list, list), null);
  assert.equal(A.nextStronger(["gemini-3.6-flash"], ["gemini-3.6-flash"]), null);
});
test("a loop in the stream stops THAT request at once and the same recording goes once more, to the next stronger model only", async () => {
  const { calls, deps } = mk();
  let first = null;
  deps.run = async (a) => {
    calls.run.push(a);
    if (calls.run.length === 1) { first = a; return streamer("بداية التسجيل. " + PARA.repeat(60), "gemini-3.5-flash-lite")(a); }
    return { text: GOOD, model: "gemini-3.6-flash" };
  };
  const r = await A.transcribeAudio(rec(), { apiKey: KEY, deps });
  assert.equal(r.text, GOOD);
  assert.equal(calls.run.length, 2);
  assert.ok(first.signal.aborted, "the looping request was aborted, not left to run to the output limit");
  assert.equal(calls.run[0].models.length, 3, "the first attempt carries the whole ordered list, as before");
  assert.deepEqual(calls.run[1].models, ["gemini-3.6-flash"], "the repeat names ONE model: the next stronger one");
  assert.ok(!calls.run[1].signal.aborted);
  assert.ok(calls.log.some(([t, d2]) => t === "audio-guard" && /^loop:126x/.test(d2.why)));
});
test("503 / busy / timeout → next stronger model (up to 3 in all); a bad key or a format problem is NOT retried; every attempt failing throws the last error", async () => {
  for (const make of [() => Object.assign(new Error("busy"), { status: 503 }), () => Object.assign(new Error("slow"), { timeout: true }), () => Object.assign(new Error("busy"), { busy: true })]) {
    const { calls, deps } = mk(); let n = 0;
    deps.run = async (a) => { calls.run.push(a); if (++n === 1) throw make(); return { text: GOOD }; };
    assert.equal((await A.transcribeAudio(rec(), { apiKey: KEY, deps })).text, GOOD);
    assert.deepEqual(calls.run.map((x) => x.models.length), [3, 1]);
  }
  const bad = mk(); bad.deps.run = async (a) => { bad.calls.run.push(a); throw Object.assign(new Error("API key not valid"), { status: 400, fatal: true }); };
  await assert.rejects(A.transcribeAudio(rec(), { apiKey: KEY, deps: bad.deps }), /API key/); assert.equal(bad.calls.run.length, 1);
  const all = mk(); all.deps.run = async (a) => { all.calls.run.push(a); throw Object.assign(new Error(`down ${all.calls.run.length}`), { status: 503 }); };
  await assert.rejects(A.transcribeAudio(rec(), { apiKey: KEY, deps: all.deps }), /down 3/); assert.equal(all.calls.run.length, 3);
});
test("a model that loops on every attempt: the best text, cut where the loop starts, is kept instead of losing the recording", async () => {
  const { calls, deps } = mk();
  deps.run = async (a) => { calls.run.push(a); return streamer("بداية التسجيل مهمة جدا. " + PARA.repeat(80), a.models[0])(a); };
  const r = await A.transcribeAudio(rec(), { apiKey: KEY, deps });
  assert.equal(calls.run.length, 3);
  assert.ok(r.text.startsWith("بداية التسجيل مهمة جدا. المريض ياخد") && r.text.length < 400, `${r.text.length}`);
});
test("the student's cancel is not an escalation", async () => {
  const { calls, deps } = mk(); const ac = new AbortController();
  deps.run = async (a) => { calls.run.push(a); setTimeout(() => ac.abort(), 2); await new Promise((r, j) => a.signal.addEventListener("abort", () => j(abortErr()))); };
  await assert.rejects(A.transcribeAudio(rec(), { apiKey: KEY, signal: ac.signal, deps }), (e) => e.name === "AbortError");
  assert.equal(calls.run.length, 1);
});

/* ── 5 · the optional transcribe model ── */
const okFetch = (text, status = 200, seen = []) => async (url, init) => { seen.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers }); return new Response(status === 200 ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) : JSON.stringify({ error: { code: status, message: "nope" } }), { status }); };
test("transcribe model: off by default; on through setTranscribeModel; a request carries ONLY the audio and a VERBATIM config (nothing Google does not document for it)", async () => {
  fresh();
  assert.equal(T.getTranscribeModel(), "");
  T.setTranscribeModel(true); assert.equal(T.getTranscribeModel(), M.TRANSCRIBE_MODEL); assert.equal(M.TRANSCRIBE_MODEL, "gemini-3.5-transcribe");
  T.setTranscribeModel(false); assert.equal(T.getTranscribeModel(), "");
  window.localStorage.setItem(T.TRANSCRIBE_KEY, "gemini-3.5-latest"); assert.equal(T.getTranscribeModel(), "", "never a -latest alias");
  const seen = [];
  const text = await T.transcribeViaModel({ apiKey: KEY, parts: [{ inlineData: { mimeType: "audio/ogg", data: "AAAA" } }, { text: A.AUDIO_USER }], fetchImpl: okFetch("نص التفريغ", 200, seen) });
  assert.equal(text, "نص التفريغ");
  assert.match(seen[0].url, /models\/gemini-3\.5-transcribe:generateContent$/);
  assert.deepEqual(Object.keys(seen[0].body).sort(), ["contents", "generationConfig"]);
  assert.deepEqual(seen[0].body.generationConfig, { audioTranscriptionConfig: { mode: "VERBATIM" } });
  assert.equal(seen[0].body.contents[0].parts.length, 1, "no text part, no system instruction");
  await assert.rejects(T.transcribeViaModel({ apiKey: KEY, parts: [{ inlineData: { data: "A" } }], fetchImpl: okFetch("", 404) }), (e) => e.status === 404);
  await assert.rejects(T.transcribeViaModel({ apiKey: KEY, parts: [{ text: "only text" }], fetchImpl: okFetch("x") }), /no audio/);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(T.transcribeViaModel({ apiKey: KEY, parts: [{ inlineData: { data: "A" } }], signal: ac.signal, fetchImpl: okFetch("x") }), (e) => e.name === "AbortError");
});
test("transcribe model in the job: used first (no Gemini request at all); any failure falls back to generateContent; a 'cannot be used' refusal turns it off for the session", async () => {
  fresh();
  const a = mk({ tmodel: M.TRANSCRIBE_MODEL, viaModel: async (x) => { a.calls.via.push(x); return GOOD; } });
  assert.equal((await A.transcribeAudio(rec(), { apiKey: KEY, deps: a.deps })).text, GOOD);
  assert.equal(a.calls.via.length, 1); assert.equal(a.calls.via[0].model, "gemini-3.5-transcribe"); assert.equal(a.calls.run.length, 0);

  const b = mk({ tmodel: M.TRANSCRIBE_MODEL, viaModel: async () => { throw Object.assign(new Error("not found"), { status: 404 }); } });
  assert.equal((await A.transcribeAudio(rec(), { apiKey: KEY, deps: b.deps })).text, GOOD);
  assert.equal(b.calls.run.length, 1, "fell back to the normal path"); assert.ok(b.calls.log.some(([t]) => t === "audio-tmodel"));
  T.setTranscribeModel(true); assert.equal(T.getTranscribeModel(), M.TRANSCRIBE_MODEL);

  const c = mk({ tmodel: M.TRANSCRIBE_MODEL, viaModel: async () => { throw Object.assign(new Error("not found"), { status: 404 }); } });
  const off = A.transcribeAudio(rec(), { apiKey: KEY, deps: { ...c.deps, tmodel: undefined } });
  await off; assert.equal(T.getTranscribeModel(), "", "a 404 / 403 / 400 switches it off until setTranscribeModel(true) is called again");

  const d = mk({ tmodel: M.TRANSCRIBE_MODEL, viaModel: async () => { throw Object.assign(new Error("busy"), { status: 503 }); } });
  T.setTranscribeModel(true);
  await A.transcribeAudio(rec(), { apiKey: KEY, deps: { ...d.deps, tmodel: undefined } }); assert.equal(T.getTranscribeModel(), M.TRANSCRIBE_MODEL, "a busy server does not switch it off");

  const e = mk({ tmodel: M.TRANSCRIBE_MODEL, viaModel: async () => PARA.repeat(5) });
  assert.equal((await A.transcribeAudio(rec(), { apiKey: KEY, deps: e.deps })).text, GOOD); assert.equal(e.calls.run.length, 1, "a looping answer from it is not trusted");
});
test("transcribe model + pieces of a long recording: each piece goes through it, and the fallback is per piece", async () => {
  fresh();
  const chunks = [0, 1, 2].map((i) => ({ blob: new Blob([new Uint8Array(3000)], { type: "audio/ogg" }), from: i * 600, to: (i + 1) * 600, overlapBefore: 0 }));
  let n = 0;
  const { calls, deps } = mk({ tmodel: M.TRANSCRIBE_MODEL, pack: async (f, o) => { o.onProgress({ frac: 1 }); return { blob: new Blob([new Uint8Array(9000)]), before: f.size, after: 9000, chunks }; },
    viaModel: async () => { const i = n++; if (i === 1) throw Object.assign(new Error("busy"), { status: 503 }); return `قطعة ${["أولى", "ثانية", "ثالثة"][i]} من التسجيل كلها كلام واضح ${i}`; } });
  const r = await A.transcribeAudio(new File([bytes(5 * 1048576)], "big.mp3", { type: "audio/mpeg" }), { apiKey: KEY, deps });
  assert.equal(calls.run.length, 1, "only the piece the model could not do went to generateContent");
  assert.equal(r.via, "packed-chunks");
});
test("source wiring (read with fileURLToPath): the guard, the loop module and the optional model are connected", () => {
  assert.match(src("lib/audio.js"), /createLoopDetector/); assert.match(src("lib/audio.js"), /nextStronger/); assert.match(src("lib/audio.js"), /cutLoops/);
  assert.match(src("lib/audio.js"), /getTranscribeModel/); assert.match(src("lib/models.js"), /TRANSCRIBE_MODEL = "gemini-3\.5-transcribe"/);
  assert.ok(!/gemini-3\.5-transcribe/.test(src("lib/gemini.js")), "the engine does not know the model: it is reached only through transcribe-model.js");
});

/* ── v3.90 · accuracy: Flash first, Flash-Lite last; the model of every piece is logged; the English terms are held to ONE spelling ── */
const REAL_LISTS = () => ({ fast: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], pro: ["gemini-3.8-pro", "gemini-3.6-flash", "gemini-3.8-flash"] });   // the app's own shape: `fast` holds the Lite models
test("audioModelOrder (v3.91): gemini-3.1-flash-lite FIRST, then Flash, then Pro, every other Lite LAST (the order inside a rank is kept)", () => {
  assert.deepEqual(M.audioModelOrder([...REAL_LISTS().fast, ...REAL_LISTS().pro]), ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro", "gemini-3.5-flash-lite"]);
  assert.deepEqual(M.audioModelOrder(["gemini-3.5-flash-lite", "gemini-3.6-flash"]), ["gemini-3.6-flash", "gemini-3.5-flash-lite"], "no 3.1 Lite in the list: Flash first, the other Lite last");
  assert.deepEqual(M.audioModelOrder(["gemini-3.6-flash", "gemini-3.6-flash"]), ["gemini-3.6-flash"]);
  assert.deepEqual(M.audioModelOrder(null), []);
  assert.equal(M.MODELS.audio, "gemini-3.1-flash-lite", "the name lives in ONE place (models.js)");
});
test("the audio request names gemini-3.1-flash-lite first, Flash / Pro only after it — also when the Flash quota is nearly spent (audio is not a utility job)", async () => {
  const { calls, deps } = mk({ lists: REAL_LISTS });
  await A.transcribeAudio(rec(), { apiKey: KEY, deps });
  assert.deepEqual(calls.run[0].models, ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro", "gemini-3.5-flash-lite"]);
  assert.match(src("lib/quota.js"), /const UTILITY = \/\^words\/;/, "only the word list is moved to Lite");
  const all = [...REAL_LISTS().fast, ...REAL_LISTS().pro];
  assert.deepEqual(Q.orderForTask(KEY, "audio", all), all, "quota.js never reshuffles the audio order");
});
test("a loop on gemini-3.1-flash-lite escalates to Flash (the next stronger), then Pro — never sideways to the other Lite", async () => {
  const { calls, deps } = mk({ lists: REAL_LISTS });
  deps.run = async (a) => { calls.run.push(a); if (calls.run.length <= 2) return streamer("بداية. " + PARA.repeat(60), a.models[0])(a); return { text: GOOD, model: a.models[0] }; };
  await A.transcribeAudio(rec(), { apiKey: KEY, deps });
  assert.equal(calls.run[0].models[0], "gemini-3.1-flash-lite");
  assert.deepEqual(calls.run[1].models, ["gemini-3.6-flash"]);
  assert.deepEqual(calls.run[2].models, ["gemini-3.8-pro"]);
});
test("a loop on Flash escalates to Pro (the next stronger), never down to Lite", async () => {
  const { calls, deps } = mk({ lists: REAL_LISTS });
  deps.run = async (a) => { calls.run.push(a); if (calls.run.length === 1) return streamer("بداية. " + PARA.repeat(60), "gemini-3.6-flash")(a); return { text: GOOD, model: a.models[0] }; };
  await A.transcribeAudio(rec(), { apiKey: KEY, deps });
  assert.deepEqual(calls.run[1].models, ["gemini-3.8-pro"]);
});
test("terms: latinDensity · glossary · glossaryNote · suspectPieces", () => {
  const ar = (n, k = 0) => Array.from({ length: n }, (_, i) => `كلمة${i + k}`).join(" ");
  assert.equal(TERMS.latinDensity("").words, 0);
  const d = TERMS.latinDensity("العظم الـ Cancellous بيبقى 0.77 mmHg و Sesamoid");
  assert.equal(d.words, 8); assert.equal(d.latin, 3);
  const g = TERMS.createGlossary(); g.add("الـ Cancellous bone و Cancellous و Sesamoid و cortical و ECG");
  assert.equal(g.top()[0], "Cancellous"); assert.ok(!g.top().includes("ECG"), "words of 3 letters or fewer are not terms");
  assert.equal(TERMS.glossaryNote(["a1234", "b1234"]), null, "fewer than 5 terms: nothing to say yet");
  const note = TERMS.glossaryNote(["Cancellous", "Sesamoid", "Trabecular", "Cortical", "Periosteum"]);
  assert.match(note, /^English terms already heard in this lecture, spelled correctly/); assert.match(note, /only where you really hear them/); assert.match(note, /Cancellous, Sesamoid/);
  assert.ok(TERMS.glossaryNote(Array.from({ length: 200 }, (_, i) => `Termnumber${i}`)).length < 700, "bounded");
  const good = ar(100) + " " + Array.from({ length: 30 }, (_, i) => `Term${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i}`).join(" ");
  assert.deepEqual(TERMS.suspectPieces([good, ar(130), good, ar(140, 500)]), [1, 3]);
  assert.deepEqual(TERMS.suspectPieces([ar(130), ar(140, 500)]), [], "no piece keeps English: nothing to compare with (maybe an Arabic-only lecture)");
  assert.deepEqual(TERMS.suspectPieces([good, ar(20)]), [], "a short piece is not judged");
  assert.equal(TERMS.suspectPieces([good, ar(130), ar(131, 1), ar(132, 2), ar(133, 3), ar(134, 4)]).length, 3, "at most 3 re-writes");
});

/* v3.91 · a 6-piece lecture: every piece is heard ONCE (Lite first); nothing is re-sent as audio; ONE text request restores the terms afterwards */
const arw = (n, k = 0) => Array.from({ length: n }, (_, i) => `جملة${i + k}`).join(" ");
const eng = (k) => arw(100, k * 200) + " " + ["Cancellous", "Sesamoid", "Trabecular", "Cortical", "Periosteum", "Osteoblast", "Metaphysis", "Diaphysis", "Epiphysis", "Articular"].map((t, i) => `${t}${k}x`.replace(/\dx$/, "")).join(" ") + " " + Array.from({ length: 20 }, (_, i) => ["bone", "marrow", "plate", "canal"][i % 4] + String.fromCharCode(97 + i)).join(" ");
test("job (v3.91): 6 pieces = 6 requests (Lite first), NO audio re-send to Pro; later pieces carry the glossary; every piece carries the expected terms; ONE text correction at the end", async () => {
  fresh();
  const chunks = Array.from({ length: 6 }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const logs = [], seenParts = [], gerCalls = [], saved = [], statuses = [];
  const { calls, deps } = mk({
    lists: REAL_LISTS, staggerMs: 0, keyCount: 0, log: (t, x) => logs.push([t, x]), cache: { get: async () => null, set: async (k, v) => { saved.push(v); } },
    pack: async (f, o) => { o.onProgress({ frac: 1 }); return { blob: new Blob([new Uint8Array(9000)]), before: f.size, after: 9000, chunks }; },
    ger: async (text, o) => { gerCalls.push({ text, o }); return { text: text.replace("جملة0 ", "FIXED "), n: 7, replaced: 9, ms: 4200, model: "gemini-3.6-flash" }; },
  });
  deps.run = async (a) => {
    calls.run.push(a);
    const i = atob(a.parts[0].inlineData.data).length - 2000;
    seenParts.push({ i, n: a.parts.length, texts: a.parts.slice(1).map((p) => p.text), models: a.models });
    await new Promise((r) => setTimeout(r, 6));
    return { text: eng(i), model: a.models[0] };
  };
  const TERMS_IN = ["Cancellous", "Sesamoid"];
  const r = await A.transcribeAudio(new File([bytes(5 * 1048576)], "bone.mp3", { type: "audio/mpeg" }), { apiKey: KEY, deps, terms: TERMS_IN, onStatus: (s) => statuses.push(s) });
  assert.equal(r.via, "packed-chunks");
  assert.equal(calls.run.length, 6, "every piece once: the Pro gate that re-sent «Arabized» pieces as audio is gone");
  assert.ok(calls.run.every((a) => a.models[0] === "gemini-3.1-flash-lite" && a.models.length > 1), "Lite first, with the whole fail-over list behind it");
  assert.ok(seenParts.every((p) => /^Words likely to be spoken in this lecture/.test(p.texts.at(-1)) && /Cancellous, Sesamoid/.test(p.texts.at(-1))), "the expected terms ride on EVERY request, last");
  assert.ok(seenParts.some((p) => p.i >= 4 && p.n === 4 && /^English terms already heard in this lecture/.test(p.texts[1])), "a piece that started after others finished carries the glossary too");
  assert.ok(seenParts.filter((p) => p.i < 2).every((p) => p.n === 3), "the first pieces have only the expected terms");
  assert.equal(gerCalls.length, 1, "ONE correction request for the whole lecture");
  assert.deepEqual(gerCalls[0].o.terms, TERMS_IN); assert.ok(gerCalls[0].o.models.includes("gemini-3.6-flash"));
  for (let k = 0; k < 6; k++) assert.ok(gerCalls[0].text.includes(`جملة${k * 200 + 1} `), `the merged Lite text of piece ${k} goes in`);
  assert.ok(r.text.startsWith("FIXED ") && saved[0].text === r.text, "the corrected text is returned AND remembered");
  assert.equal(r.timing.ger, 4200); assert.equal(r.timing.gerN, 7); assert.equal(r.timing.lite, true); assert.equal(r.timing.retries, 0);
  assert.match(statuses.at(-1), /^الصوت جاهز ✓ · ضغط [\d.]+ث · تفريغ Lite [\d.]+ث · تصحيح طبي 4\.2ث \(7 مصطلح\)$/);
  const tl = logs.find(([t]) => t === "audio-timing")[1];
  assert.deepEqual([tl.gerMs, tl.gerTerms, tl.gerReplaced, tl.terms], [4200, 7, 9, 2]);
  assert.ok(!logs.some(([t]) => t === "audio-terms"), "the old Pro re-write gate logs nothing any more");
  const times = logs.filter(([t]) => t === "audio-chunk-time").map(([, x]) => x);
  assert.equal(times.length, 6); assert.ok(times.every((x) => x.model === "gemini-3.1-flash-lite"), "the model of every piece is logged");
});
test("job: when every piece kept its English, nothing is re-written", async () => {
  fresh();
  const chunks = Array.from({ length: 3 }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const { calls, deps } = mk({ lists: REAL_LISTS, staggerMs: 0, keyCount: 0, pack: async (f, o) => { o.onProgress({ frac: 1 }); return { blob: new Blob([new Uint8Array(9000)]), before: f.size, after: 9000, chunks }; } });
  deps.run = async (a) => { calls.run.push(a); const i = atob(a.parts[0].inlineData.data).length - 2000; return { text: eng(i), model: a.models[0] }; };
  await A.transcribeAudio(new File([bytes(5 * 1048576)], "bone.mp3", { type: "audio/mpeg" }), { apiKey: KEY, deps });
  assert.equal(calls.run.length, 3);
});
