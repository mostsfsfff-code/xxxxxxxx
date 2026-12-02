/* v3.94 · local phonetic corrector (audiophon.js + audiodict.js) and the reworked GER (audioger.js): compound terms, Arabic prefixes, confidence tiers, safety, failure paths.  No network. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as P from "../src/lib/audiophon.js";
import * as D from "../src/lib/audiodict.js";
import * as G from "../src/lib/audioger.js";
import * as Q from "../src/lib/quota.js";
import * as TM from "../src/lib/transcribe-model.js";
import * as A from "../src/lib/audio.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEG = readFileSync(path.join(HERE, "fixtures", "audio-negatives.txt"), "utf8");
const src = (p) => readFileSync(path.join(HERE, "..", "src", ...p.split("/")), "utf8");
let seq = 0;
const freshKey = () => { window.localStorage.clear(); Q.__resetQuota(); Q.__setClock(null); return `AIzaV394${String(++seq).padStart(6, "0")}`; };
const FILL = "شرح عربي عادي جداً ومفيد للطالب في المحاضرة. ".repeat(8);
const NOALIAS = D.BASE_DICT.map((e) => ({ ...e, aliases: [] }));            // the sound match alone, no curated spelling helps
const pure = P.createCorrector({ dict: NOALIAS });
const fix = (cor, text) => { const a = cor.analyze(text); return { a, out: P.applyEdits(text, a.confirmed.map((c) => ({ start: c.start, end: c.end, to: c.to }))).text }; };

/* ── 1 · the sound keys ── */
test("sound key: the five terms of the field report have the SAME key in Arabic letters and in English", () => {
  const pairs = [["تينيا كولاي", "Taenia coli"], ["أبنديسس إيبيلويكا", "Appendices epiploicae"], ["ديودينام", "Duodenum"], ["جسترو انتستاينال تراكت", "Gastrointestinal tract"]];
  for (const [ar, en] of pairs) assert.equal(P.arKey(ar), P.enKey(en), en);
  assert.ok(P.keySim(P.arKey("هيباتك ضغط"), P.enKey("Hepatic duct")) >= 0.9, "غ ~ k: one cheap substitution");
  assert.equal(P.arKey("الـ"), "L", "tashkeel / tatweel are ignored");
  assert.equal(P.enKey("Phlebitis"), P.enKey("Flebitis"));
});

/* ── 2 · 1–4 word terms ── */
test("1 / 2 / 3 / 4-word terms are found by sound (the lecture shows the term elsewhere in Latin letters)", () => {
  const cor = P.createCorrector({ dict: NOALIAS, extra: ["Inferior vena cava opening"] });
  const cases = [
    ["Peritoneum", "بيريتونيم"], ["Celiac trunk", "سيلياك ترنك"], ["Superior mesenteric artery", "سوبيريور ميزنتريك ارتري"],
    ["Inferior vena cava opening", "انفيريور فينا كافا اوبننج"],
  ];
  for (const [en, ar] of cases) {
    const text = `ذكرنا ${en} قبل كده. ${FILL} بيتكلم دلوقتي عن ${ar} في الجهاز. ${FILL}`;
    const { out } = fix(cor, text);
    assert.ok(out.includes(`عن ${en} في`), `${en} → ${out.slice(out.indexOf("بيتكلم"), out.indexOf("بيتكلم") + 60)}`);
  }
});

test("the field report: all five terms are corrected locally, with their usual spellings", () => {
  const cor = P.createCorrector();
  const t = `الـ ${"تينيا كولاي"} موجودة. ${FILL} وكمان ${"أبنديسس إيبيلويكا"} بتتعلق. ${FILL} و${"هيباتك ضغط"} بيطلع من الكبد. ${FILL} بعدها ${"ديودينام"} وبعدين ${"الجسترو انتستاينال تراكت"} كله. ${FILL}`;
  const { a, out } = fix(cor, t);
  assert.equal(a.confirmed.length, 5);
  for (const en of ["Taenia coli", "Appendices epiploicae", "Hepatic duct", "Duodenum", "Gastrointestinal tract"]) assert.ok(out.includes(en), en);
  assert.ok(out.includes("الـ Gastrointestinal tract"), "the article «الـ» of «الجسترو» is kept in front of the term");
  assert.ok(out.includes("شرح عربي عادي جداً"), "the Arabic explanation is untouched");
});

/* ── 3 · Arabic prefixes ── */
test("prefixes ال و ب ل ف ك and their combinations are peeled off, matched, and put back", () => {
  const cor = P.createCorrector({ dict: NOALIAS });
  const base = "ديودينام";
  const cases = [["", "Duodenum"], ["ال", "الـ Duodenum"], ["وال", "والـ Duodenum"], ["بال", "بالـ Duodenum"], ["لل", "للـ Duodenum"], ["فال", "فالـ Duodenum"], ["كال", "كالـ Duodenum"], ["ب", "بـ Duodenum"]];
  for (const [pre, want] of cases) {
    const text = `الـ Duodenum أول جزء. ${FILL} بنشوف ${pre}${base} هنا. ${FILL}`;
    const { out } = fix(cor, text);
    assert.ok(out.includes(`بنشوف ${want} هنا`), `${pre || "(none)"} → ${out.slice(out.indexOf("بنشوف"), out.indexOf("بنشوف") + 40)}`);
  }
});

test("a prefix letter that belongs to the word is not stolen: «بيريتونيم» stays Peritoneum, not «بـ Yritonem»", () => {
  const { out } = fix(P.createCorrector({ dict: NOALIAS }), `الـ Peritoneum رقيق. ${FILL} وده ${"بيريتونيم"} نفسه. ${FILL}`);
  assert.ok(out.includes("وده Peritoneum نفسه") && !out.includes("بـ"));
});

/* ── 4 · confidence ── */
test("confidence: a term with NO evidence and a short key is never confirmed — an ordinary Arabic word that sounds like a term is left alone", () => {
  const { a, out } = fix(pure, `بالاسم ده مهم جداً. ${FILL} والطريق طويل. ${FILL}`);   // «بالاسم» has the same key as Plasma, «طريق» the same as Trachea
  assert.equal(a.confirmed.length, 0); assert.ok(out.includes("بالاسم") && out.includes("طريق"));
});
test("confidence: ambiguous = a few candidates, no text change; weak = nothing at all", () => {
  const a = pure.analyze(`هنتكلم عن ${"انسولين"} والجلوكوز. ${FILL}`);
  assert.equal(a.confirmed.length, 0);
  const amb = a.ambiguous.find((x) => x.from === "انسولين"); assert.ok(amb && amb.cands.includes("Insulin") && amb.cands.length <= P.PHON.maxCands);
  const w = pure.analyze(`كلام عربي عادي تماماً من غير أي مصطلح. ${FILL}`);
  assert.deepEqual([w.confirmed.length, w.ambiguous.length], [0, 0]);
});
test("confidence: one spelling = one term — a phrase confirmed once confirms the identical phrase that was only ambiguous elsewhere", () => {
  const cor = P.createCorrector({ dict: NOALIAS });
  const a = cor.analyze(`الـ Duodenum ظاهر. ${FILL} وبعدين ديودينام هنا. ${FILL}`);
  assert.equal(a.confirmed.length, 1);
  const b = P.createCorrector({ dict: NOALIAS, extra: ["Duodenum | ديودينام"] }).analyze(`ديودينام هنا. ${FILL} وتاني ديودينام. ${FILL}`);
  assert.equal(b.confirmed.length, 2);
});
test("no guessing: terms that are not heard are never added; Latin-only and Arabic-only texts without a match come back identical", () => {
  const cor = P.createCorrector();
  for (const t of ["The duodenum joins the jejunum at the flexure. ".repeat(10), NEG]) { const { a, out } = fix(cor, t); assert.equal(a.confirmed.length, 0); assert.equal(out, t); }
  const { out } = fix(cor, `الـ Duodenum بس. ${FILL}`); assert.ok(!/Jejunum|Colon|Taenia/.test(out), "only what is heard");
});

/* ── 5 · safety ── */
test("safety: 2 500 characters of ordinary Egyptian classroom Arabic → 0 confirmed, ≤ 4 ambiguous (measured: 1–3), nothing changed", () => {
  const { a, out } = fix(P.createCorrector(), NEG);
  assert.equal(a.confirmed.length, 0); assert.ok(a.ambiguous.length <= 4, `ambiguous: ${a.ambiguous.map((x) => x.from).join(" | ")}`); assert.equal(out, NEG);
});
test("safety: edits are positions — the same Arabic word elsewhere is not touched, English is not touched, applyEdits ignores bad / overlapping edits", () => {
  const t = "ديودينام وهنا كلمة ديودينام تانية";
  assert.equal(P.applyEdits(t, [{ start: 0, end: 8, to: "Duodenum" }]).text, "Duodenum وهنا كلمة ديودينام تانية");
  assert.equal(P.applyEdits(t, [{ start: 0, end: 8, to: "A" }, { start: 4, end: 9, to: "B" }]).text.startsWith("A "), true);
  assert.equal(P.applyEdits(t, [{ start: 0, end: 8, to: "" }, { start: -1, end: 3, to: "x" }, { start: 5, end: 999, to: "x" }, null, { start: 2, end: 2, to: "x" }]).text, t, "an empty replacement can never delete text");
});
test("safety: a lecture of 25 000 characters is analysed in a few seconds at most (measured ≈ 1 s) and the result is deterministic", () => {
  const cor = P.createCorrector(), words = NEG.split(/\s+/); let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const big = Array.from({ length: 4000 }, () => words[Math.floor(r() * words.length)]).join(" ");
  const t0 = Date.now(), a = cor.analyze(big), b = cor.analyze(big);
  assert.ok(Date.now() - t0 < 6000, `${Date.now() - t0} ms`); assert.deepEqual(a.ambiguous.map((x) => x.start), b.ambiguous.map((x) => x.start)); assert.equal(a.confirmed.length, 0);
});
test("dictionary: expandable at run time (extra lines and the student's own terms), no duplicates", () => {
  const before = P.createCorrector().size;
  assert.ok(before >= 300);
  assert.equal(P.createCorrector({ extra: ["Zygomatic arch | زيجوماتيك ارش"] }).size, before + 1);
  assert.equal(P.createCorrector({ ctxTerms: ["Duodenum", "Zygomaticus", "the"] }).size, before + 1, "a term already in the dictionary or too short is not added twice");
  const t = `زيجوماتيك ارش هنا. ${FILL}`;
  assert.ok(fix(P.createCorrector({ extra: ["Zygomatic arch | زيجوماتيك ارش"] }), t).out.startsWith("Zygomatic arch"));
});

/* ── 6 · GER: one small request, failure paths ── */
const LI = ["gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro"];
const LECTURE = `الـ Duodenum أول جزء. ${FILL} وبعدين ${"ديودينام"} وكمان ${"انسولين"} هنا. ${FILL}`.repeat(1) + FILL.repeat(40);

test("GER: nothing ambiguous → NO request at all (the local pass settled everything)", async () => {
  const t = `الـ Duodenum أول جزء. ${FILL} وبعدين ديودينام. ${FILL}`;
  let n = 0;
  const r = await G.gerCorrect(t, { apiKey: freshKey(), models: LI, deps: { request: async () => { n++; return { text: "{}" }; } } });
  assert.equal(n, 0); assert.equal(r.requests, 0); assert.ok(r.text.includes("وبعدين Duodenum.")); assert.equal(r.n, 1);
});
test("GER: one request, ambiguous phrases only (never the lecture), the model only CHOOSES an index", async () => {
  const calls = [], key = freshKey();
  const r = await G.gerCorrect(LECTURE, { apiKey: key, models: LI, deps: { request: async (a) => { calls.push(a); return { text: JSON.stringify({ picks: [{ i: 0, c: 0 }] }), usage: { promptTokenCount: 120, candidatesTokenCount: 9 } }; } } });
  assert.equal(calls.length, 1); assert.equal(calls[0].model, "gemini-3.6-flash");
  const sent = calls[0].body.contents[0].parts[0].text;
  assert.ok(sent.includes("⟦انسولين⟧") && sent.includes("0) Insulin"));
  assert.ok(sent.length < 1200 && LECTURE.length > 3000, `request text ${sent.length} chars vs lecture ${LECTURE.length}`);
  assert.ok(!/^1\./m.test(sent), "an already-settled phrase is not an item: ONE item only");
  assert.ok(r.text.includes("Insulin") && r.text.includes("Duodenum"));
  assert.deepEqual([r.requests, r.asked, r.model], [1, 1, "gemini-3.6-flash"]);
});
test("GER: -1, out-of-range, repeated or malformed picks change nothing; an unreadable answer keeps the local result and is not repeated", async () => {
  for (const picks of [[{ i: 0, c: -1 }], [{ i: 0, c: 7 }], [{ i: 5, c: 0 }], [{ i: "0", c: "0" }], [null, 3, { i: 0 }]]) {
    const r = await G.gerCorrect(LECTURE, { apiKey: freshKey(), models: LI, deps: { request: async () => ({ text: JSON.stringify({ picks }) }) } });
    assert.ok(r.text.includes("انسولين") && r.text.includes("وبعدين Duodenum"), JSON.stringify(picks));
  }
  let n = 0;
  const bad = await G.gerCorrect(LECTURE, { apiKey: freshKey(), models: LI, deps: { request: async () => { n++; return { text: "not json" }; } } });
  assert.equal(n, 1); assert.ok(bad.text.includes("وبعدين Duodenum") && bad.text.includes("انسولين"));
});
test("GER: no key / no Flash quota / 429 / 500 / timeout → the locally confirmed corrections are still delivered; a 429 may try the 2nd Flash model, never more", async () => {
  const never = { request: async () => { throw new Error("must not be called"); } };
  const a = await G.gerCorrect(LECTURE, { apiKey: "", models: LI, deps: never });
  assert.ok(a.text.includes("وبعدين Duodenum") && a.text.includes("انسولين"));
  const key = freshKey();
  for (const m of ["gemini-3.6-flash", "gemini-3.8-flash"]) Q.noteQuotaError(key, m, { kind: "day", limit: 20, model: m, retryMs: 0, ids: [] });
  const b = await G.gerCorrect(LECTURE, { apiKey: key, models: LI, deps: never });
  assert.ok(b.text.includes("وبعدين Duodenum")); assert.equal(b.requests, 0);
  for (const err of [{ status: 429 }, { status: 503 }, { timeout: true }]) {
    let n = 0;
    const r = await G.gerCorrect(LECTURE, { apiKey: freshKey(), models: LI, deps: { request: async () => { n++; throw Object.assign(new Error("x"), err); } } });
    assert.ok(r.text.includes("وبعدين Duodenum") && r.text.includes("انسولين") && n <= 2, JSON.stringify(err));
  }
  let m = 0;
  await G.gerCorrect(LECTURE, { apiKey: freshKey(), models: LI, deps: { request: async () => { m++; throw Object.assign(new Error("bad"), { status: 400 }); } } });
  assert.equal(m, 1, "a 400 would fail again on the next model");
});
test("GER: too short / English only / local crash → the text comes back identical; cancel is the only throw", async () => {
  const never = { request: async () => { throw new Error("must not be called"); } };
  assert.equal((await G.gerCorrect("قصير", { apiKey: "k", models: LI, deps: never })).skipped, "too-short");
  assert.equal((await G.gerCorrect("english only text ".repeat(60), { apiKey: "k", models: LI, deps: never })).skipped, "no-arabic");
  const crash = await G.gerCorrect(LECTURE, { apiKey: "k", models: LI, deps: { ...never, corrector: { analyze() { throw new Error("boom"); } } } });
  assert.deepEqual([crash.skipped, crash.text], ["local-failed", LECTURE]);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(G.gerCorrect(LECTURE, { apiKey: "k", models: LI, signal: ac.signal, deps: never }), { name: "AbortError" });
});
test("GER: the request body is lint-clean (no sampling, medium thinking floor, flat integer schema, no audio, no lecture)", () => {
  const items = G.buildItems("قبل ديودينام بعد ".repeat(30), [{ start: 20, end: 28, from: "ديودينام", cands: ["Duodenum", "Jejunum"], sim: 0.9, p: "" }]);
  const b = G.buildPickBody({ model: "gemini-3.6-flash", items });
  assert.equal(b.generationConfig.responseMimeType, "application/json");
  const it = b.generationConfig.responseSchema.properties.picks.items; assert.ok(Object.values(it.properties).every((p) => p.type === "INTEGER"));
  assert.ok(b.contents[0].parts.every((p) => typeof p.text === "string") && !("temperature" in b.generationConfig) && b.generationConfig.thinkingConfig.thinkingLevel === "medium");
  assert.throws(() => G.buildPickBody({ model: "gemini-flash-latest", items }));
  assert.equal(items.length, 1); assert.ok(items[0].text.includes("⟦ديودينام⟧"));
});
test("GER: one distinct spelling = one item with every position, at most GER.maxItems, strongest first", () => {
  const amb = []; for (let i = 0; i < 60; i++) amb.push({ start: i * 20, end: i * 20 + 5, from: `كلمه${"ابتثجحخ"[i % 8]}${i % 30}`, cands: ["X"], sim: 0.8, p: "" });
  amb.push({ start: 5000, end: 5005, from: "كلمهب1", cands: ["X"], sim: 0.8, p: "" });
  const items = G.buildItems("ا".repeat(6000), amb);
  assert.ok(items.length <= G.GER.maxItems); assert.ok(items[0].at.length >= 2, "the spelling that occurs most comes first");
});

/* ── 7 · the speech model with customVocabulary, and the wiring ── */
test("transcribe-model: customVocabulary (≤ 100, own terms first), VERBATIM, language hint only when asked; the audio is the only content", async () => {
  const bodies = [];
  const fetchImpl = async (url, o) => { bodies.push([url, JSON.parse(o.body)]); return { ok: true, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "نص" }] } }] }) }; };
  const parts = [{ inlineData: { mimeType: "audio/ogg", data: "AAAA" } }, { text: "ignored" }];
  await TM.transcribeViaModel({ apiKey: "k", parts, fetchImpl, vocabulary: TM.vocabularyFor(["Cancellous", "Sesamoid"]) });
  const cfg = bodies[0][1].generationConfig.audioTranscriptionConfig;
  assert.equal(cfg.mode, "VERBATIM"); assert.equal(cfg.customVocabulary.length, 100); assert.deepEqual(cfg.customVocabulary.slice(0, 2), ["Cancellous", "Sesamoid"]); assert.ok(!("languageCodes" in cfg));
  assert.equal(bodies[0][1].contents[0].parts.length, 1); assert.ok(/gemini-3\.5-transcribe:generateContent$/.test(bodies[0][0]));
  assert.ok(!("diarization" in cfg) && !("wordTimestamp" in cfg), "customVocabulary cannot be combined with those");
  await TM.transcribeViaModel({ apiKey: "k", parts, fetchImpl, languageCodes: ["ar-EG"] });
  assert.deepEqual(bodies[1][1].generationConfig.audioTranscriptionConfig, { mode: "VERBATIM", languageCodes: ["ar-EG"] });
  assert.equal(new Set(TM.vocabularyFor(["duodenum", "Duodenum"]).map((x) => x.toLowerCase())).size, TM.vocabularyFor(["duodenum", "Duodenum"]).length);
});
test("the speech model stays OFF by default, and audio.js hands it the vocabulary of the student's files", async () => {
  TM.__resetTranscribeModel(); assert.equal(TM.getTranscribeModel(), "");
  let seen = null;
  const TXT = "المريض عنده مشكلة وبعدين " + Array.from({ length: 40 }, (_, i) => `جملة رقم ${i} عن المريض والدواء`).join(" ");
  const deps = { cache: { get: async () => null, set: async () => {} }, uploads: false, log() {}, tmodel: "gemini-3.5-transcribe", lists: () => ({ fast: ["gemini-3.1-flash-lite"], pro: ["gemini-3.6-flash"] }),
    viaModel: async (a) => { seen = a; return TXT; }, ger: async (t) => ({ text: t, n: 0, replaced: 0, ms: 1, skipped: "nothing-to-fix" }), run: async () => { throw new Error("the normal path must not run"); } };
  const f = new File([new Uint8Array(5000).map((_, i) => i & 255)], "Nephrotic syndrome.mp3", { type: "audio/mpeg" });
  const r = await A.transcribeAudio(f, { apiKey: freshKey(), deps });
  assert.ok(r.text.startsWith("المريض")); assert.ok(seen.vocabulary.includes("Nephrotic") && seen.vocabulary.length <= 100);
});
test("the lecture prompt protects scientific content from the «drop asides» rule; GER no longer sends the whole transcript", () => {
  assert.match(src("lib/prompts.js"), /not a sentence with a term, number or mechanism/);
  const g = src("lib/audioger.js");
  assert.ok(!/TRANSCRIPT:/.test(g) && /picks/.test(g));
});
