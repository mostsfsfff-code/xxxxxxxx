/* v3.91 · the speech engine for ONE free key: 3.1 Flash-Lite first, local speech clean-up, free context terms, ONE text correction (GER).  No network.
   Every path is built with fileURLToPath / path.join (never a URL's .pathname). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as M from "../src/lib/models.js";
import * as Q from "../src/lib/quota.js";
import * as P from "../src/lib/audiopack.js";
import * as T from "../src/lib/audioterms.js";
import * as G from "../src/lib/audioger.js";
import * as A from "../src/lib/audio.js";
import { timingLine } from "../src/lib/audio-progress.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => readFileSync(path.join(HERE, "..", "src", ...p.split("/")), "utf8");
let seq = 0;
const freshKey = () => { window.localStorage.clear(); Q.__resetQuota(); Q.__setClock(null); return `AIzaV391${String(++seq).padStart(6, "0")}`; };

/* ── 1 · order ── */
test("order: 3.1 Flash-Lite, Flash, Pro, other Lite last; quota.js leaves the audio order alone; source names the model once", () => {
  const all = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite", "gemini-3.8-pro"];
  assert.deepEqual(M.audioModelOrder(all), ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-pro", "gemini-3.5-flash-lite"]);
  assert.deepEqual(Q.orderForTask(freshKey(), "audio", all), all);
  assert.match(src("lib/models.js"), /audio: "gemini-3\.1-flash-lite"/);
  assert.ok(!/suspectPieces/.test(src("lib/audio.js")), "the Pro re-write gate is gone");
});
test("gerModels: Flash only (no Lite, no Pro) and never a model finished today", () => {
  const key = freshKey(), list = ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro"];
  assert.deepEqual(Q.gerModels(key, list), ["gemini-3.6-flash", "gemini-3.8-flash"]);
  Q.noteQuotaError(key, "gemini-3.6-flash", { kind: "day", limit: 20, model: "gemini-3.6-flash", retryMs: 0, ids: [] });
  assert.deepEqual(Q.gerModels(key, list), ["gemini-3.8-flash"]);
});

/* ── 2 · DSP ── */
const fakeOffline = (log, { throwAt = "", scale = 0.5, badLen = false, nan = false } = {}) => class {
  constructor(ch, len, rate) { if (throwAt === "ctor") throw new Error("memory"); this.len = len; log.rate = rate; this.destination = { n: "dest" }; }
  createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; }
  createBufferSource() { return { connect: (x) => { log.edges.push(["src", x.n]); }, start() {} , n: "src" }; }
  createBiquadFilter() { const f = { type: "", frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, n: "", connect: (x) => log.edges.push([f.type, x.n]) }; Object.defineProperty(f, "n", { get: () => f.type }); log.filters.push(f); return f; }
  createDynamicsCompressor() { const c = { n: "comp", threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, connect: (x) => log.edges.push(["comp", x.n]) }; log.comp = c; return c; }
  async startRendering() {
    if (throwAt === "render") throw new Error("out of memory");
    const n = badLen ? this.len - 1 : this.len, d = new Float32Array(n).fill(nan ? NaN : scale);
    return { getChannelData: () => d };
  }
};
test("cleanSpeech: highpass 100 Hz Q0.7 → peaking 2800 Hz Q1 +3 dB → compressor -24/18/3/0.005/0.15, same length, 16 kHz", async () => {
  const log = { edges: [], filters: [] };
  const out = await P.cleanSpeech(new Float32Array(1600).fill(0.1), { Offline: fakeOffline(log) });
  assert.equal(out.length, 1600); assert.equal(log.rate, 16000);
  const [hp, pk] = log.filters;
  assert.deepEqual([hp.type, hp.frequency.value, hp.Q.value], ["highpass", 100, 0.7]);
  assert.deepEqual([pk.type, pk.frequency.value, pk.Q.value, pk.gain.value], ["peaking", 2800, 1, 3]);
  assert.deepEqual(["threshold", "knee", "ratio", "attack", "release"].map((k) => log.comp[k].value), [-24, 18, 3, 0.005, 0.15]);
  assert.deepEqual(log.edges.map((e) => e.join(">")), ["src>highpass", "highpass>peaking", "peaking>comp", "comp>dest"]);
});
test("cleanSpeech: any problem → null (= raw samples), never a throw; output is clipped to ±1", async () => {
  const x = new Float32Array(800).fill(0.1), L = () => ({ edges: [], filters: [] });
  assert.equal(await P.cleanSpeech(x, { Offline: null }), null);
  assert.equal(await P.cleanSpeech(x, { Offline: fakeOffline(L(), { throwAt: "ctor" }) }), null);
  assert.equal(await P.cleanSpeech(x, { Offline: fakeOffline(L(), { throwAt: "render" }) }), null);
  assert.equal(await P.cleanSpeech(x, { Offline: fakeOffline(L(), { badLen: true }) }), null);
  assert.equal(await P.cleanSpeech(x, { Offline: fakeOffline(L(), { nan: true }) }), null);
  const loud = await P.cleanSpeech(x, { Offline: fakeOffline(L(), { scale: 3 }) });
  assert.ok(loud.every((v) => v === 1));
});
test("createSpeechCleaner: windows with run-in, total length unchanged, raw on failure, stops trying after maxFails", async () => {
  const got = [], seen = [];
  const c = P.createSpeechCleaner((m) => got.push(m), { windowSecs: 1, prerollSecs: 0.25, minSecs: 0.1, rate: 1000, clean: async (m) => { seen.push(m.length); return m.map((v) => v + 1); } });
  await c.push(new Float32Array(1500)); await c.push(new Float32Array(1200)); await c.flush();
  const total = got.reduce((t, m) => t + m.length, 0);
  assert.equal(total, 2700); assert.deepEqual(seen, [1000, 1250, 950]);
  assert.ok(got.every((m) => m.every((v) => v === 1)), "cleaned values only (the run-in is dropped)");
  const raw = [], bad = P.createSpeechCleaner((m) => raw.push(m), { windowSecs: 1, rate: 1000, maxFails: 2, clean: async () => null });
  let calls = 0; const bad2 = P.createSpeechCleaner((m) => raw.push(m), { windowSecs: 1, rate: 1000, maxFails: 2, clean: async () => { calls++; return null; } });
  await bad2.push(new Float32Array(5000)); await bad2.flush();
  assert.equal(calls, 2, "after two failed windows the rest is not tried again"); assert.equal(bad2.stats.off, true);
  assert.equal(raw.reduce((t, m) => t + m.length, 0), 5000, "nothing is lost");
  void bad;
});
test("packAudio: the clean-up runs before the encoder when OfflineAudioContext exists, is reported, and is skipped when it does not", async () => {
  const mkEnv = (over) => {
    const fed = { n: 0 };
    class Enc { static async isConfigSupported(c) { return { supported: true, config: c }; } constructor(o) { this.o = o; this.encodeQueueSize = 0; } configure() {} encode(ad) { fed.n += ad.numberOfFrames; fed.first = fed.first ?? ad.data[0]; this.o.output({ byteLength: 4, copyTo: (u) => u.set([0x78, 9, 9, 9]) }, {}); } async flush() {} close() {} }
    class Data { constructor(o) { Object.assign(this, o); } close() {} }
    const ctx = () => ({ decodeAudioData: async () => ({ sampleRate: 16000, numberOfChannels: 1, length: 16000 * 30, getChannelData: () => new Float32Array(16000 * 30).fill(0.2) }), close() {} });
    return { fed, deps: { Enc, Data, ctx, ...over } };
  };
  const f = () => new File([new Uint8Array(8 * 1048576)], "x.mp3", { type: "audio/mpeg" });
  const mp3 = () => { const frame = 417, n = Math.round((8 * 1048576) / frame), u = new Uint8Array(n * frame); for (let i = 0; i < n; i++) { u[i * frame] = 0xff; u[i * frame + 1] = 0xfb; u[i * frame + 2] = 0x90; u[i * frame + 3] = 0x00; } return new File([u], "x.mp3", { type: "audio/mpeg" }); };
  const a = mkEnv({ offline: () => fakeOffline({ edges: [], filters: [] }, { scale: 0.7 }) });
  let rep = null; const r = await P.packAudio(mp3(), { deps: a.deps, onReport: (x) => { rep = x; } });
  assert.ok(r && rep.ok && rep.dsp.cleaned > 0 && rep.dsp.raw === 0, JSON.stringify(rep));
  assert.ok(Math.abs(a.fed.first - 0.7) < 1e-6, "the encoder received the cleaned samples");
  const b = mkEnv({ offline: () => null });
  const r2 = await P.packAudio(mp3(), { deps: b.deps, onReport: (x) => { rep = x; } });
  assert.ok(r2 && !rep.dsp && Math.abs(b.fed.first - 0.2) < 1e-6, "no OfflineAudioContext: the raw samples go on");
  void f;
});

/* ── 3 · free context terms ── */
test("extractTerms: unique, ≤ 50, medical first, no everyday words / document noise, Latin only, no request", () => {
  const body = "Cancellous bone contains trabeculae. The sesamoid bone sits in a tendon. Osteoporosis, osteomyelitis, GFR and ATP; pressure in mmHg. Figure 1 Slide 2. " + "Osteoporosis ".repeat(3);
  const out = T.extractTerms([{ text: "Bone Histology lecture", weight: 4 }, { text: body, weight: 1 }]);
  for (const t of ["Cancellous", "Osteoporosis", "osteomyelitis", "GFR", "ATP", "mmHg", "sesamoid", "trabeculae", "Histology"]) assert.ok(out.includes(t), t);
  assert.ok(!out.includes("Figure") && !out.includes("Slide") && !out.includes("lecture"));
  assert.equal(new Set(out.map((x) => x.toLowerCase())).size, out.length);
  assert.ok(out.length <= 50 && out.every((x) => /^[A-Za-z]/.test(x)));
  const many = Array.from({ length: 200 }, (_, i) => `Zyxterm${String.fromCharCode(97 + (i % 26))}${i}itis`).join(" ");
  assert.equal(T.extractTerms([{ text: many }]).length, 50);
  assert.deepEqual(T.extractTerms([]), []); assert.deepEqual(T.extractTerms(null), []);
});
test("contextTerms: title + open files; transcripts of earlier recordings are NOT read; termsNote is bounded", () => {
  const items = [{ name: "notes.txt", text: "Nephrotic syndrome and nephrotic proteinuria" }, { name: "old.mp3", audio: true, text: "Fakeoma Fakeoma Fakeoma" }, { name: "book.pdf", ptext: "Glomerulonephritis here" }];
  const out = T.contextTerms({ title: "renal_lecture.m4a", items });
  assert.ok(out.includes("Nephrotic") && out.includes("Glomerulonephritis") && !out.includes("Fakeoma"));
  assert.equal(T.termsNote([]), null);
  assert.ok(T.termsNote(Array.from({ length: 300 }, (_, i) => `Term${i}x`)).length < 900);
  assert.match(T.termsNote(["A1b"]), /ONLY where you really hear it/);
});

/* ── 4 · GER: patches ── */
const TEXT = "الـ كامسل بون بيتميز بالـ trabeculae وده بيختلف عن سمايل. الضغط 77% مم هغلس عادي. " + "شرح عربي عادي جداً ومفيد للطالب في المحاضرة. ".repeat(40);
test("applyPatches: longest first, one pass, whole words only, English text and Arabic explanation untouched", () => {
  const r = G.applyPatches(TEXT, [{ from: "كامسل", to: "Cancellous" }, { from: "سمايل", to: "Sesamoid" }, { from: "77% مم هغلس", to: "0.77 mmHg" }, { from: "مم", to: "XX" }]);
  assert.ok(r.text.includes("الـ Cancellous بون") && r.text.includes("عن Sesamoid.") && r.text.includes("الضغط 0.77 mmHg عادي"));
  assert.ok(r.text.includes("trabeculae") && r.text.includes("شرح عربي عادي جداً"));
  assert.equal(r.applied, 3, "«مم» inside the longer phrase is not patched again"); assert.ok(r.rejected.some((x) => x.from === "مم"));
  const w = G.applyPatches("كامسلة شيء. " + TEXT, [{ from: "كامسل", to: "Cancellous" }]);
  assert.ok(w.text.startsWith("كامسلة"), "inside a longer Arabic word: no");
});
test("vetPatches: empty / identical / English-from / Arabic-only-to / new-Arabic / newline / huge / missing / duplicate / too-broad are all dropped", () => {
  const bad = [{ from: "كامسل", to: "" }, { from: "كامسل", to: "   " }, { from: "كامسل", to: "كامسل" }, { from: "trabeculae", to: "Trabeculae" }, { from: "وده", to: "وهذا" },
    { from: "وده", to: "that is a long arabic explanation الشرح كله ده جديد" }, { from: "كامسل\nبون", to: "X" }, { from: "غايب", to: "Missing" }, { from: "x".repeat(70) + "ع", to: "Y" },
    { from: "عادي", to: "normal" }, null, { from: 1, to: 2 }, { from: "سمايل", to: "Sesamoid" }, { from: "سمايل", to: "Other" }];
  const { ok, rejected } = G.vetPatches(bad, TEXT);
  assert.deepEqual(ok.map((p) => p.from), ["سمايل"].concat([]).length ? ["سمايل"] : []);
  assert.ok(rejected.length >= 12);
  assert.equal(G.applyPatches(TEXT, [{ from: "كامسل", to: "" }]).text, TEXT, "an empty replacement can never delete text");
  assert.equal(G.vetPatches([{ from: "شرح", to: "Explain" }], TEXT).ok.length, 0, "a word that is everywhere is not a term");
});
test("parsePatches: JSON, wrapped in fences, cut off (salvaged), garbage → null", () => {
  assert.equal(G.parsePatches('{"patches":[{"from":"س","to":"x"}]}').length, 1);
  assert.equal(G.parsePatches('```json\n{"patches":[]}\n```').length, 0);
  assert.equal(G.parsePatches('{"patches":[{"from":"س","to":"x"},{"from":"ص","to"').length, 1);
  assert.equal(G.parsePatches("nope"), null);
});
test("buildGerBody: flat schema, structured output, Flash text only (no audio), lint-clean, expected terms as spelling reference", () => {
  const b = G.buildGerBody({ model: "gemini-3.6-flash", text: TEXT, terms: ["Cancellous"] });
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  const it = b.generationConfig.responseSchema.properties.patches.items;
  assert.deepEqual(Object.keys(it.properties), ["from", "to"]); assert.ok(Object.values(it.properties).every((p) => p.type === "STRING"));
  assert.ok(b.contents[0].parts.every((p) => typeof p.text === "string"));
  assert.match(b.contents[0].parts[0].text, /Spelling reference.*Cancellous/);
  assert.ok(!("temperature" in b.generationConfig) && b.generationConfig.thinkingConfig.thinkingLevel === "medium");
  assert.throws(() => G.buildGerBody({ model: "gemini-flash-latest", text: "x" }));
});

/* ── 5 · GER: the stage ── */
const LI = ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro"];
test("gerCorrect: ONE request on a Flash model, patches applied, counts returned, logged", async () => {
  const key = freshKey(), calls = [], logs = [];
  const r = await G.gerCorrect(TEXT, { apiKey: key, models: LI, terms: ["Cancellous"], log: (t, d) => logs.push([t, d]), deps: { request: async (a) => { calls.push(a); return { text: JSON.stringify({ patches: [{ from: "كامسل", to: "Cancellous" }, { from: "سمايل", to: "Sesamoid" }] }) }; } } });
  assert.equal(calls.length, 1); assert.equal(calls[0].model, "gemini-3.6-flash");
  assert.equal(r.n, 2); assert.ok(r.text.includes("Cancellous") && r.text.includes("Sesamoid")); assert.equal(r.skipped, undefined);
  assert.equal(logs[0][0], "audio-ger"); assert.equal(logs[0][1].applied, 2);
});
test("gerCorrect: skipped silently (text returned unchanged) for no Flash quota, short / English text, errors, unreadable answers; cancel is the only throw", async () => {
  const key = freshKey(), never = { request: async () => { throw new Error("must not be called"); } };
  Q.noteQuotaError(key, "gemini-3.6-flash", { kind: "day", limit: 20, model: "gemini-3.6-flash", retryMs: 0, ids: [] });
  Q.noteQuotaError(key, "gemini-3.8-flash", { kind: "day", limit: 20, model: "gemini-3.8-flash", retryMs: 0, ids: [] });
  const a = await G.gerCorrect(TEXT, { apiKey: key, models: LI, deps: never });
  assert.deepEqual([a.skipped, a.text, a.n], ["no-flash-quota", TEXT, 0]);
  const k2 = freshKey();
  assert.equal((await G.gerCorrect("قصير", { apiKey: k2, models: LI, deps: never })).skipped, "too-short");
  assert.equal((await G.gerCorrect("english only text ".repeat(60), { apiKey: k2, models: LI, deps: never })).skipped, "no-arabic");
  let n = 0;
  const e429 = await G.gerCorrect(TEXT, { apiKey: k2, models: LI, deps: { request: async () => { n++; throw Object.assign(new Error("busy"), { status: 429 }); } } });
  assert.equal(e429.text, TEXT); assert.equal(n, 2, "a 429 (no work done) may try the second Flash model, never more");
  n = 0;
  const bad = await G.gerCorrect(TEXT, { apiKey: freshKey(), models: LI, deps: { request: async () => { n++; return { text: "not json" }; } } });
  assert.deepEqual([bad.skipped, n, bad.text], ["unreadable-answer", 1, TEXT]);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(G.gerCorrect(TEXT, { apiKey: freshKey(), models: LI, signal: ac.signal, deps: never }), { name: "AbortError" });
});

/* ── 6 · the whole job ── */
const rec = (name = "renal.mp3") => new File([new Uint8Array(5000).map((_, i) => i & 255)], name, { type: "audio/mpeg" });
const TXT = "المريض عنده كامسل وبعدين " + Array.from({ length: 40 }, (_, i) => `جملة رقم ${i} عن المريض والدواء`).join(" ");
test("transcribeAudio: Lite request first, terms from the title ride along, ONE correction, corrected text cached, status line shows the four parts", async () => {
  const key = freshKey(), runs = [], saved = [], statuses = [], logs = [];
  const deps = {
    cache: { get: async () => null, set: async (k, v) => { saved.push(v); } }, uploads: false, log: (t, d) => logs.push([t, d]), tmodel: "",
    lists: () => ({ fast: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], pro: ["gemini-3.6-flash", "gemini-3.8-pro"] }),
    run: async (a) => { runs.push(a); return { text: TXT, model: a.models[0] }; },
    ger: async (t, o) => ({ text: t.replace("كامسل", "Cancellous"), n: 1, replaced: 1, ms: 5300, model: "gemini-3.6-flash", seenTerms: o.terms }),
  };
  const r = await A.transcribeAudio(rec("Nephrotic syndrome lecture.mp3"), { apiKey: key, deps, onStatus: (s) => statuses.push(s) });
  assert.equal(runs.length, 1); assert.equal(runs[0].models[0], "gemini-3.1-flash-lite");
  assert.match(runs[0].parts.at(-1).text, /Nephrotic/);
  assert.ok(r.text.includes("Cancellous") && saved[0].text === r.text);
  assert.match(statuses.at(-1), /^الصوت جاهز ✓ · ضغط [\d.]+ث · تفريغ Lite [\d.]+ث · تصحيح طبي 5\.3ث \(1 مصطلح\)$/);
  assert.equal(logs.find(([t]) => t === "audio-timing")[1].gerTerms, 1);
});
test("transcribeAudio: Flash quota gone / GER throws → the Lite transcript is delivered, no failure, no «تصحيح طبي» in the line", async () => {
  for (const ger of [async (t) => ({ text: t, n: 0, replaced: 0, ms: 1, skipped: "no-flash-quota" }), async () => { throw new Error("boom"); }]) {
    const statuses = [];
    const deps = { cache: { get: async () => null, set: async () => {} }, uploads: false, log() {}, tmodel: "", lists: () => ({ fast: ["gemini-3.1-flash-lite"], pro: ["gemini-3.6-flash"] }), run: async (a) => ({ text: TXT, model: a.models[0] }), ger };
    const r = await A.transcribeAudio(rec(), { apiKey: freshKey(), deps, onStatus: (s) => statuses.push(s) });
    assert.equal(r.text, TXT.trim()); assert.ok(!/تصحيح طبي/.test(statuses.at(-1)));
  }
});
test("timingLine: new four-part format; the old one is unchanged", () => {
  assert.equal(timingLine({ pack: 12400, transcribe: 95200, lite: true, ger: 6100, gerN: 14 }), "ضغط 12ث · تفريغ Lite 95ث · تصحيح طبي 6.1ث (14 مصطلح)");
  assert.equal(timingLine({ pack: 0, transcribe: 4250, lite: false, retries: 2 }), "ضغط 0.0ث · تفريغ Flash 4.3ث · إعادات 2");
  assert.equal(timingLine({ pack: 12400, transcribe: 95200, retries: 1 }), "ضغط 12ث · تفريغ 95ث · إعادات 1");
});
