/* v4.07 · terms by position in the student's files (opt-in).  SIMULATED. */
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/lib/audioterms.js";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const FIRST = "Osteoblast osteoclast calcitonin parathyroid hormone calcium deposition resorption. ".repeat(12);
const SECOND = "Aldosterone angiotensin renin glomerular filtration nephron tubular reabsorption. ".repeat(12);
const src = { title: "Calcium and kidney", items: [{ name: "slides.pdf", ptext: FIRST + "\n" + SECOND }] };

test("positionalTerms: the first stretch gets the first half's terms, the last stretch the second half's; the lecture-wide terms follow", () => {
  const base = T.contextTerms(src);
  const a = T.positionalTerms(src, 0, 0.25, { base, widen: 0.05 }), b = T.positionalTerms(src, 0.75, 1, { base, widen: 0.05 });
  const lc = (l) => l.map((x) => x.toLowerCase());
  assert.ok(lc(a).slice(0, 5).some((x) => /osteo|calciton|parathyroid/.test(x)), a.slice(0, 8).join("|"));
  assert.ok(lc(b).slice(0, 5).some((x) => /aldosterone|angiotensin|renin|glomerular|nephron/.test(x)), b.slice(0, 8).join("|"));
  assert.ok(lc(a).slice(0, 5).every((x) => !/aldosterone|angiotensin|renin/.test(x)), "the far half is not in the first terms");
  assert.equal(new Set(lc(a)).size, a.length, "no duplicates");
  assert.ok(a.length <= 60);
});

test("positionalTerms: no files, a tiny file or odd fractions → just the lecture-wide terms; never throws", () => {
  assert.deepEqual(T.positionalTerms({}, 0, 1, { base: ["A1", "B2"] }), ["A1", "B2"]);
  assert.deepEqual(T.positionalTerms({ items: [{ text: "short" }] }, 0, 1, { base: ["X"] }), ["X"]);
  assert.deepEqual(T.positionalTerms(src, NaN, 2, { base: ["X"] }), ["X"]);
  assert.deepEqual(T.positionalTerms(undefined, 0, 1), []);
});

let seq = 0;
function env({ termsPos, terms, n = 3 } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV407T_SECRET_${String(++seq).padStart(6, "0")}`, hints = [];
  let t = Date.UTC(2026, 11, 6, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 300, to: (i + 1) * 300, overlapBefore: 0 }));
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: () => {}, ...(termsPos === undefined ? {} : { termsPos }),
    pack: async () => ({ blob: new Blob([new Uint8Array(9000)]), before: 5e6, after: 9000, secs: n * 300, chunks }),
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => { const i = atob(a.parts[0].inlineData.data).length - 2000; hints[i] = a.parts[a.parts.length - 1].text; return { text: `المريض رقم ${i} بياخد الدوا كل ثمان ساعات ونتابع الحالة بعد كل جرعة جديدة بدقة شديدة جدا`, model: a.models[0], finish: "STOP" }; },
  };
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 31 + seq) & 255)], "Calcium.mp3", { type: "audio/mpeg" });
  return { hints, go: () => A.transcribeAudio(file, { apiKey: key, deps, context: { title: "Calcium and kidney", items: src.items }, ...(terms ? { terms } : {}) }) };
}

test("flag on: every piece is sent the terms of ITS stretch (first piece: bone terms, last piece: kidney terms)", async () => {
  const e = env({ termsPos: true });
  await e.go();
  assert.equal(e.hints.length, 3);
  assert.match(e.hints[0], /osteo|calciton|parathyroid/i); assert.doesNotMatch(e.hints[0].split(":")[1].slice(0, 120), /aldosterone|angiotensin/i);
  assert.match(e.hints[2], /aldosterone|angiotensin|renin|glomerular|nephron/i);
  assert.notEqual(e.hints[0], e.hints[2]);
});

test("flag off (default): all pieces get the same lecture-wide line, exactly as v4.06.1; a list given by the caller is never repositioned", async () => {
  const off = env({ termsPos: false }); await off.go();
  assert.equal(off.hints[0], off.hints[1]); assert.equal(off.hints[1], off.hints[2]);
  const given = env({ termsPos: true, terms: ["Renin", "Calcitonin"] }); await given.go();
  assert.equal(given.hints[0], given.hints[2]); assert.match(given.hints[0], /Renin, Calcitonin/);
});

test("the flag helper", () => {
  window.localStorage.clear(); assert.equal(A.termsPosOn(), false);
  window.localStorage.setItem("clinix:audio:terms", "pos"); assert.equal(A.termsPosOn(), true); window.localStorage.clear();
});
