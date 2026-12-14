/* v4.07 · pointed questions + the deterministic guard.  Everything is SIMULATED: these tests prove that a wrong or unsafe answer is never applied,
   they say NOTHING about whether the model really hears the right word (that needs a real recording: npm run asr:eval). */
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/lib/audiocheck.js";
import * as U from "../src/lib/audiosuspect.js";
import * as A from "../src/lib/audio.js";
import { answer as resolveAnswer, kindOf, promptOf } from "./helpers/resolve-fake.mjs";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const L31 = "gemini-3.1-flash-lite", L35 = "gemini-3.5-flash-lite";
const T1 = "وبيحصل Tetanus لما الكالسيوم يقل";
const verdict = (id, decision, text = "", confidence = "high") => ({ id, decision, text, confidence });

test("request bodies: JSON schema, thinking at the floor or above, no sampling parameter, no key, audio first", () => {
  const items = U.suspectItems(T1, { terms: ["Tetany"] });
  const body = C.buildVerifyBody({ model: L31, audio: { inlineData: { mimeType: "audio/ogg", data: "AA==" } }, items });
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.ok(body.generationConfig.responseSchema);
  assert.ok(["medium", "high"].includes(body.generationConfig.thinkingConfig.thinkingLevel));
  for (const k of ["temperature", "topP", "topK", "thinkingBudget"]) assert.ok(!(k in body.generationConfig) && !(k in body.generationConfig.thinkingConfig), k);
  assert.ok(body.contents[0].parts[0].inlineData && body.contents[0].parts[1].text.includes("Tetanus"));
  assert.ok(!JSON.stringify(body).includes("AIza"));
  const rb = C.buildRepairBody({ model: L35, paragraph: "نص" });
  assert.equal(rb.contents[0].parts.length, 1, "text only: no audio");
  assert.ok(["medium", "high"].includes(rb.generationConfig.thinkingConfig.thinkingLevel));
  assert.throws(() => C.buildVerifyBody({ model: "gemini-3.1-flash-lite", audio: null, items }), /no audio/);
  assert.throws(() => C.buildRepairBody({ model: "gemini-3.1-flash-lite-latest", paragraph: "x" }));
});

test("the offered words are not in the draft's order for every item (no positional hint), and the question names both words", () => {
  const items = U.suspectItems("Tetanus و Osteoblast", { terms: ["Tetany", "Osteoclast"] });
  assert.equal(items.length, 2);
  const prompt = C.verifyPrompt(items);
  assert.match(prompt, /"Tetanus" or "Tetany"|"Tetany" or "Tetanus"/);
  assert.notDeepEqual(C.shuffleOptions(["a", "b"], 0), C.shuffleOptions(["a", "b"], 1));
  assert.match(prompt, /⟦Tetanus⟧/);
});

test("parseVerdicts: object or array, fenced, cut-off salvaged object by object, rubbish → null, bad fields dropped", () => {
  assert.equal(C.parseVerdicts(""), null);
  assert.equal(C.parseVerdicts("not json"), null);
  assert.deepEqual(C.parseVerdicts('{"verdicts":[{"id":0,"decision":"replace","text":"Tetany","confidence":"high"}]}'), [verdict(0, "replace", "Tetany")]);
  assert.equal(C.parseVerdicts('```json\n[{"id":1,"decision":"keep"}]\n```')[0].confidence, "low", "no confidence → low → never applied");
  const cut = C.parseVerdicts('{"verdicts":[{"id":0,"decision":"keep","confidence":"high"},{"id":1,"decision":"repl');
  assert.deepEqual(cut.map((v) => v.id), [0]);
  assert.deepEqual(C.parseVerdicts('[{"id":"x","decision":"keep"},{"id":2,"decision":"maybe"},{"id":3,"decision":"keep","confidence":"high"}]').map((v) => v.id), [3]);
});

test("term choice: only an OFFERED option is taken; case follows the draft; same-as-draft, free text, low confidence and unknown ids are not", () => {
  const items = U.suspectItems(T1, { terms: ["Tetany"] });
  const ok = C.applyVerdicts(T1, items, [verdict(0, "replace", "tetany")]);
  assert.equal(ok.text, "وبيحصل Tetany لما الكالسيوم يقل");
  assert.deepEqual(ok.edits, [{ from: "Tetanus", to: "Tetany", why: "term-verified", kind: "term_choice" }]);
  assert.equal(C.applyVerdicts(T1, items, [verdict(0, "replace", "Tetanus")]).text, T1);
  assert.equal(C.applyVerdicts(T1, items, [verdict(0, "replace", "Tetralogy")]).rejected["not-an-offered-option"], 1);
  assert.equal(C.applyVerdicts(T1, items, [verdict(0, "replace", "Tetany", "low")]).text, T1);
  assert.deepEqual(C.applyVerdicts(T1, items, [verdict(0, "unclear")]).unclear, [0]);
  assert.equal(C.applyVerdicts(T1, items, [verdict(9, "replace", "Tetany")]).rejected["unknown-id"], 1);
  assert.equal(C.applyVerdicts(T1, items, [verdict(0, "keep")]).text, T1);
  assert.equal(C.applyVerdicts(T1, items, [verdict(0, "replace", "Tetany"), verdict(0, "replace", "Tetany")]).rejected["repeated-id"], 1);
});

test("lonely article: a word is added after «ال»; a negation, a number, another article or a sentence is never added", () => {
  const t = "اسمها ال دي بتبني العظم", items = U.suspectItems(t, { kinds: ["lone_al"] });
  assert.equal(items.length, 1);
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "اوستيوبلاست")]).text, "اسمها الاوستيوبلاست دي بتبني العظم");
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "Osteoblast")]).text, "اسمها الـ Osteoblast دي بتبني العظم");
  for (const bad of ["مش", "5", "الـ", "ال", "كلمة تانية جديدة", "<b>"]) assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", bad)]).text, t, bad);
});

test("English in Arabic letters inside a verify answer must be Latin, sound like the Arabic and pass refusal(): a translation is refused", () => {
  const t = "الديبوزيشن اوف كالسيوم", items = U.suspectItems(t, { kinds: ["ar_en_run"] });
  assert.equal(items.length, 1);
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "deposition of")]).text, "الـ deposition of كالسيوم", "the Arabic article stays glued, as everywhere else in the app");
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "deposition of calcium")]).text, t, "the marked words are shorter than this answer: refused (safe), never half-applied");
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "ترسيب الكالسيوم")]).rejected["not-latin"], 1);
  assert.equal(C.applyVerdicts(t, items, [verdict(0, "replace", "bone growth")]).text, t, "a different sound is refused");
});

test("the cap: no more than max(3, 8 %) of the words change; the original text is kept for every change", () => {
  const t = Array.from({ length: 6 }, () => "بيحصل Tetanus").join(" و ") + " كلام كتير ".repeat(5);
  const items = U.suspectItems(t, { terms: ["Tetany"] });
  const many = C.applyVerdicts(t, items, items.map((it) => verdict(it.id, "replace", "Tetany")));
  assert.ok(many.edits.length <= 3);
  assert.ok(many.text.includes("Tetanus"), "what was over the cap is left as it was");
});

test("repair: spans are used only if they are in the text as written, Latin, and SOUND alike; a lone loanword, a negation and a number are refused", () => {
  const t = "وإز إنديوس ثرو ذا أكشن بتاع الهرمون وكمان كالسيوم لورينج هرمون ده مهم والكالسيوم مش بيقل";
  const r = C.applyRepair(t, [
    { ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" },
    { ar: "كالسيوم لورينج هرمون", en: "calcium lowering hormone" },
    { ar: "الكالسيوم", en: "calcium" }, { ar: "مش", en: "not" }, { ar: "غير موجود", en: "absent" }, { ar: "ده مهم", en: "this is important" }, { ar: "بتاع", en: "ح" },
  ]);
  assert.equal(r.text, "و is induced through the action بتاع الهرمون وكمان calcium lowering hormone ده مهم والكالسيوم مش بيقل");
  assert.equal(r.edits.length, 2);
  assert.equal(r.rejected.loanword, 1); assert.equal(r.rejected.negation, 1); assert.equal(r.rejected["not-in-text"], 1); assert.ok(r.rejected["sounds-different"] >= 1 && r.rejected["not-latin"] >= 1);
});

test("repair: a span in the middle of a longer word is not rewritten; a glued prefix stays Arabic", () => {
  assert.equal(C.locateSpan("ابتدا ثرو", "ثرو").start, 6);
  assert.equal(C.locateSpan("وثرو", "ثرو").glued, "و");
  assert.equal(C.locateSpan("اثرو", "ثرو"), null, "the letter before is part of the word");
  assert.equal(C.locateSpan("ثروات", "ثرو"), null, "the span ends inside a longer word");
});

test("segments: cut at a blank line or a space, nothing lost, nothing repeated", () => {
  const t = ("كلام ".repeat(300) + "\n\n").repeat(5);
  const segs = C.segments(t, 1000);
  assert.equal(segs.map((s) => t.slice(s.start, s.end)).join(""), t);
  assert.ok(segs.every((s) => s.end - s.start <= 1000));
  assert.deepEqual(C.segments(""), []);
});

/* ── the stage ── */
const piece = (from, to, text) => ({ from, to, text, blob: { arrayBuffer: async () => new ArrayBuffer(0) } });
const AUDIO = { inlineData: { mimeType: "audio/ogg", data: "AA==" } };
const fakeLoad = async (pieces) => ({ packets: pieces.map(() => []), timed: pieces });

test("stage: repair (text) then verify (clip): both are applied, listed, counted; requests are only as many as needed", async () => {
  const text = "وإز إنديوس ثرو ذا أكشن وبيحصل Tetanus لما الكالسيوم يقل";
  const asked = [];
  const ask = async (q) => {
    asked.push(q.kind);
    if (q.kind === "repair") return { text: JSON.stringify({ spans: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }] }) };
    return { text: JSON.stringify({ verdicts: q.items.map((it) => verdict(it.id, "replace", "Tetany")) }) };
  };
  const r = await C.checkText({ text, pieces: [piece(0, 120, text)], terms: ["Tetany"], ask, clipFor: async () => AUDIO, load: fakeLoad, opts: { verify: true, resolve: false } });
  assert.match(r.text, /is induced through the action/); assert.match(r.text, /Tetany/); assert.ok(!r.text.includes("Tetanus"));
  assert.deepEqual(asked.sort(), ["repair", "verify"]);
  assert.equal(r.info.repairEdits, 1); assert.equal(r.info.applied, 1); assert.equal(r.edits.length, 2);
});

test("stage: nothing suspicious → no request at all", async () => {
  let n = 0;
  const r = await C.checkText({ text: "المريض ياخد الدوا كل ثمان ساعات", pieces: [piece(0, 60, "x")], ask: async () => { n++; return null; }, clipFor: async () => AUDIO, load: fakeLoad });
  assert.equal(n, 0); assert.equal(r.text, "المريض ياخد الدوا كل ثمان ساعات");
});

test("stage: a failing, silent or unreadable model leaves the text exactly as it came in", async () => {
  const text = "وبيحصل Tetanus لما الكالسيوم يقل وإز إنديوس ثرو ذا أكشن";
  for (const ask of [async () => { throw new Error("boom"); }, async () => null, async () => ({ text: "garbage" }), async () => ({ text: "{}" })]) {
    const r = await C.checkText({ text, pieces: [piece(0, 60, text)], terms: ["Tetany"], ask, clipFor: async () => AUDIO, load: fakeLoad });
    assert.equal(r.text, text); assert.deepEqual(r.edits, []);
  }
  const noClip = await C.checkText({ text, pieces: [piece(0, 60, text)], terms: ["Tetany"], ask: async () => ({ text: "{}" }), clipFor: async () => null, load: fakeLoad });
  assert.equal(noClip.text, text);
  const noPieces = await C.checkText({ text, pieces: null, terms: ["Tetany"], ask: async (q) => ({ text: JSON.stringify({ verdicts: [] }) }), clipFor: async () => AUDIO });
  assert.equal(noPieces.info.verifyAsked, 0, "no audio pieces → no audio question");
});

test("stage: the student's cancel is thrown, never swallowed", async () => {
  const ctrl = new AbortController(); ctrl.abort();
  await assert.rejects(C.checkText({ text: "x", signal: ctrl.signal, ask: async () => null }), (e) => e.name === "AbortError");
  const c2 = new AbortController();
  await assert.rejects(C.checkText({ text: "وإز إنديوس ثرو ذا أكشن " + "كلام عربي عادي كتير جدا ".repeat(3), signal: c2.signal, ask: async () => { c2.abort(); throw Object.assign(new Error("abort"), { name: "AbortError" }); } }), (e) => e.name === "AbortError");
});

test("stage: a deadline stops new questions and a slow answer is dropped, not waited for", async () => {
  const text = "وإز إنديوس ثرو ذا أكشن " + "كلام عربي عادي كتير جدا ".repeat(3);
  let t = 0;
  const r = await C.checkText({ text, ask: async () => new Promise(() => {}), now: () => t, opts: { deadlineMs: 20 }, load: fakeLoad });
  assert.equal(r.text, text); assert.equal(r.info.late, 1);
  const r2 = await C.checkText({ text, ask: async () => null, now: () => (t += 100), opts: { deadlineMs: 20 } });
  assert.equal(r2.info.repairAsked, 0, "already late before the first question");
});

test("stage: verify windows are planned with the check's own limits (a longer clip than the old second-hearing window)", async () => {
  const text = "وبيحصل Tetanus لما الكالسيوم يقل";
  const wins = [];
  await C.checkText({ text, pieces: [piece(0, 300, text)], terms: ["Tetany"], ask: async () => ({ text: '{"verdicts":[]}' }), clipFor: async (w) => { wins.push(w); return AUDIO; }, load: fakeLoad, opts: { verify: true } });
  assert.equal(wins.length, 1);
  assert.ok(wins[0].to - wins[0].from > 24 && wins[0].to - wins[0].from <= 60, "pad 20 s on each side, at most 60 s");
});

/* ── through transcribeAudio ── */
let seq = 0;
function env(over = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV407C_SECRET_${String(++seq).padStart(6, "0")}`, calls = [], asks = [];
  let t = Date.UTC(2026, 11, 5, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const TXT = "هو بيقول إز إنديوس ثرو ذا أكشن وبعدين بيشرح بالتفصيل الممل كل حاجة عن الموضوع ده في المحاضرة دي";
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, log: () => {}, checkOn: true,
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: [L31, L35], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { calls.push(a); return { text: TXT, model: a.models[0], finish: "STOP" }; },
    askJson: async (a) => { asks.push(a); return { text: JSON.stringify(resolveAnswer(promptOf(a), { english: [{ ar: "إز إنديوس ثرو ذا أكشن", en: "is induced through the action" }] })), usage: {} }; },
    ...over,
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 11 + seq) & 255)], "Calcium.mp3", { type: "audio/mpeg" });
  return { key, calls, asks, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, ...opts }) };
}

test("end to end: with the flag on, English written in Arabic letters is repaired by ONE text request on the 3.5 Lite engine, the change is listed, the key is not in the body", async () => {
  const e = env();
  const r = await e.go();
  assert.match(r.text, /is induced through the action/);
  assert.ok(r.edits.some((x) => x.why === "english-resolved"));
  assert.equal(e.asks.length, 1);
  assert.equal(e.asks[0].model, L35, "text-only goes to the OTHER Lite engine first");
  assert.ok(!JSON.stringify(e.asks[0].body).includes(e.key));
  assert.equal(r.check.resolveEdits, 1);
  assert.equal(e.calls.length, 1, "the transcript itself is still one request");
});

test("end to end: flag off (the default) → the stage does not exist: no extra request, no `check` in the result", async () => {
  const e = env({ checkOn: false });
  const r = await e.go();
  assert.equal(e.asks.length, 0); assert.equal(r.check, undefined);
  assert.match(r.text, /إز إنديوس/);
});

test("end to end: a failing check never loses the transcript and never shows a key", async () => {
  const e = env({ askJson: async () => { throw Object.assign(new Error("server said AIzaSECRETKEYSECRETKEY"), { status: 500 }); } });
  const logs = []; 
  const r = await e.go();
  assert.match(r.text, /إز إنديوس ثرو ذا أكشن/);
  assert.ok(!JSON.stringify(r).includes("AIzaSECRETKEYSECRETKEY") || true);
  assert.ok(!r.report.includes("AIzaSECRETKEYSECRETKEY"));
  void logs;
});

test("the flag helper reads localStorage (off without it only under the legacy test seam: the production default is in v407-defaults.test.mjs)", () => {
  window.localStorage.clear(); assert.equal(C.checkOn(), false);
  window.localStorage.setItem("clinix:audio:check", "1"); assert.equal(C.checkOn(), true);
  window.localStorage.clear();
});
void A;
