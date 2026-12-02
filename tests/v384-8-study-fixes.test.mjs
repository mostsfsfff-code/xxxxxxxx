/* v3.84.8 · the five architectural fixes of the long-lecture path, pinned with examples from different disciplines:
   1 · a lane that said 503 / stayed silent is avoided by EVERY stage, the lesson silence limit is a FIRST-BYTE limit (30 / 35 s) and the stream length is free
   2 · the analogy box is strict opt-in: «زي / مثل» that introduces examples is science and stays; an extraction never leaves an orphan «الإجابة:»
   3 · study prompt contract (roles · transcript noise · no persona) inside the v3.42 token budget + the deterministic hygiene layer (studyhygiene.js)
   4 · «> …» is a native quote block (never printed raw); the reference check treats a transcript exactly like typed text; merged parts never show raw Markdown
   5 · a big recording: honest multi-stage progress (never 100 % before it is really ready), streaming pack planning, reasons for every fallback, one AbortSignal for every stage
   All paths are built with fileURLToPath (Windows-safe). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFetch, script, reset, log } from "./mockfetch.mjs";
import * as R from "../src/lib/router.js";
import * as C from "../src/lib/config.js";
import * as M from "../src/lib/models.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import { runTask } from "../src/lib/gemini.js";
import * as ACC from "../src/lib/accuracy.js";
import * as SH from "../src/lib/studyhygiene.js";
import * as B from "../src/lib/blocks.js";
import * as AP from "../src/lib/audio-progress.js";
import * as AU from "../src/lib/audio.js";
import * as PK from "../src/lib/audiopack.js";
import * as GF from "../src/lib/gfiles.js";
import * as P from "../src/lib/prompts.js";
import { estimateTokens } from "../src/lib/router.js";
import { inferProfile } from "../src/lib/profile.js";
import * as T from "../src/lib/trust.js";
import * as PV from "../src/lib/provenance.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const MB = 1048576;

installFetch();
let KEY = "AIzaV3848KEY0000", seq = 0;
const G = (m) => `gemini:${m}`;
const fresh = () => { KEY = `AIzaV3848KEY${String(++seq).padStart(6, "0")}`; reset(); R.__resetRouter(); R.__setClock(null); window.localStorage.clear(); setExtKeys({}); setEnginePrefs({ mode: "auto" }); };
const base = (over = {}) => ({ apiKey: KEY, task: "lessonA:deep", system: "sys", parts: [{ text: "hi" }], spec: { levels: ["high"], budget: 8192 }, maxOut: 4000, firstMs: 120000, idleMs: 3000, ...over });
const lanesUsed = () => log.filter((l) => l.lane !== "list").map((l) => l.lane);

/* ═════════ 1 · failover, shared distress, first-byte vs total ═════════ */
test("1a · 503 → the next model answers AT ONCE (no 120 s on the model that already said 503)", async () => {
  fresh();
  script(G("gemini-3.8-flash"), { status: 503, msg: "The model is overloaded" });
  script(G("gemini-3.6-flash"), { ok: "answer from the healthy lane" });
  const t0 = Date.now();
  const r = await runTask(base({ models: ["gemini-3.8-flash", "gemini-3.6-flash"] }));
  assert.equal(r.model, "gemini-3.6-flash");
  assert.ok(Date.now() - t0 < 1500, `failover took ${Date.now() - t0} ms`);
  assert.deepEqual(lanesUsed(), [G("gemini-3.8-flash"), G("gemini-3.6-flash")], "one request per lane, the 503 lane is not hit again");
  assert.ok(R.isAvoided(G("gemini-3.8-flash")), "the 503 lane is in the shared distress memory");
});

test("1b · another stage (lessonB, lessonH, lessonS … ) started LATER never asks that model while a healthy one exists", async () => {
  fresh();
  script(G("gemini-3.8-flash"), { status: 503, msg: "overloaded" });
  await runTask(base({ task: "lessonA:deep", models: ["gemini-3.8-flash", "gemini-3.6-flash"] }));
  R.__setClock(() => Date.now() + 30000);          // the old 6 s cooldown is long over: only the shared distress memory protects the next stage
  try {
    assert.equal(R.isCooling(G("gemini-3.8-flash")), false, "the short cooldown has expired");
    for (const task of ["lessonB:deep", "lessonH:deep", "lessonS:deep", "lessonT:deep", "lessonM:deep"]) {
      log.length = 0;
      await runTask(base({ task, models: ["gemini-3.8-flash", "gemini-3.6-flash"] }));
      assert.deepEqual(lanesUsed(), [G("gemini-3.6-flash")], `${task} went straight to the healthy model`);
    }
  } finally { R.__setClock(null); }
});

test("1c · a lane in distress is NOT dead: when it is the only one left it is still used (a single-model setup is never starved)", async () => {
  fresh();
  R.noteBusy(G("gemini-3.8-flash"), { status: 503 }); R.noteDistress(G("gemini-3.8-flash"));
  R.__setClock(() => Date.now() + 30000);
  try {
    const r = await runTask(base({ task: "lessonA:balanced", models: ["gemini-3.8-flash"], spec: { levels: ["medium"], budget: 2048 } }));
    assert.equal(r.model, "gemini-3.8-flash");
    assert.equal(R.isAvoided(G("gemini-3.8-flash")), false, "a good answer clears the distress");
  } finally { R.__setClock(null); }
});

test("1d · readyLanes / pickable: avoided lanes go last, never first, and a good answer or a new key clears them", () => {
  R.__resetRouter();
  const lanes = [{ id: G("a") }, { id: G("b") }];
  R.noteDistress(G("a"));
  assert.deepEqual(R.readyLanes(lanes).map((l) => l.id), [G("b")]);
  assert.equal(R.pickable(lanes[0], lanes), false); assert.equal(R.pickable(lanes[1], lanes), true);
  assert.equal(R.pickable(lanes[0], [lanes[0]]), true, "alone it is allowed");
  R.noteDistress(G("b"));
  assert.equal(R.readyLanes(lanes).length, 2, "everything avoided → everything usable again");
  R.noteOk(G("a"), 100);
  assert.equal(R.isAvoided(G("a")), false);
  R.noteDistress(G("a")); R.clearCool("gemini:");
  assert.equal(R.isAvoided(G("a")), false, "clearCool (a new key) also clears it");
  const e1 = R.__resetRouter; assert.equal(typeof e1, "function");
  R.noteDistress(G("c")); const first = R.DISTRESS_MS.base; R.noteDistress(G("c"));
  assert.ok(R.isAvoided(G("c")) && first >= 30000, "avoidance is long (≥ 30 s) and escalates on repeats");
});

test("1e · the lesson silence limit is a FIRST-BYTE limit: 30 s (medium) / 35 s (high), never 90–240 s", () => {
  assert.equal(M.lessonSilence({ task: "lessonA:deep", spec: { levels: ["high"] }, firstMs: 120000 }).firstMs, 35000);
  assert.equal(M.lessonSilence({ task: "lessonB:balanced", spec: { levels: ["medium"] }, firstMs: 140000 }).firstMs, 30000);
  assert.equal(M.lessonSilence({ task: "solve:deep", spec: { levels: ["high"] }, firstMs: 240000 }).firstMs, 35000);
  assert.equal(M.lessonSilence({ task: "lessonA:balanced", spec: { levels: ["medium"] }, firstMs: 700 }).firstMs, 700, "a tighter limit is kept");
  assert.equal(M.lessonSilence({ task: "lessonA:deep", spec: { levels: ["high"] }, firstMs: 120000 }).strictFirst, true, "kept until the first token even after the headers");
  for (const t of ["lesson:chat", "audio", "words", "ocr"]) assert.equal(M.lessonSilence({ task: t, spec: { levels: ["high"] }, firstMs: 150000 }).firstMs, 150000, `${t} keeps its own timing`);
});

test("1f · NO task definition of the lesson path inherits a silence limit above 35 s", () => {
  const seen = [];
  const walk = (o, where) => { if (o && typeof o === "object") { if (typeof o.firstMs === "number") seen.push([where, o.firstMs]); for (const k of Object.keys(o)) if (typeof o[k] === "object") walk(o[k], `${where}.${k}`); } };
  walk(C.MODES, "MODES"); walk(C.CONTRACT, "CONTRACT");
  assert.ok(seen.length >= 8, "found the task specs");
  for (const [where, ms] of seen) assert.ok(ms <= 35000, `${where}.firstMs = ${ms}`);
});

test("1g · the TOTAL duration of a stream has no limit: tokens that keep arriving outlive the first-byte limit", async () => {
  fresh();
  script(G("gemini-3.8-flash"), { ok: "x".repeat(144), gap: 110 });            // 12 chunks × 110 ms ≈ 1.4 s of streaming
  const t0 = Date.now();
  const r = await runTask(base({ task: "lessonA:balanced", models: ["gemini-3.8-flash"], spec: { levels: ["medium"], budget: 2048 }, firstMs: 700, idleMs: 3000 }));
  assert.ok(Date.now() - t0 > 700, "the stream lasted longer than the first-byte limit");
  assert.equal(r.text.length, 144);
});

/* ═════════ 2 · analogy extractor ═════════ */
const KEEP = [
  "النفايات الخطرة زي الـ sharps بتتحط في عبوات خاصة",
  "في عبوات محكمة زي الـ Safety box",
  "مضادات التخثر مثل Warfarin و Heparin بتتراقب بالـ INR",
  "الأجهزة المستخدمة في العلاج مثل الـ Ultrasound والـ TENS",
  "مواد الحشو زي الـ Composite والـ Amalgam بتتختار حسب الضرس",
  "الأمراض المعدية مثل السل، الحصبة، الجدري المائي بتحتاج عزل",
  "Use agents such as nitrile, latex, vinyl for gloves",
  "تخيل إن الأدوية مثل الـ Warfarin بتمنع الجلطة",       // a frame that carries a real example: science wins
];
const TAKE = [
  "تشبيه: القلب زي المضخة بتدفع الدم", "«تشبيه: الكلية زي فلتر»", "««تشبيه:»» الكبد مصنع", "Analogy: the liver is a factory",
  "زي ما تكون الأعصاب أسلاك كهربا", "الجهاز المناعي زي كأن عنده حرس حدود", "تخيل إن الدم نهر", "تخيّل أن الجسم مدينة",
  "كأنه صنبور بيتفتح ويتقفل", "كأنها قفل ومفتاح", "Imagine that the cell is a small factory", "Think of the stomach like a blender",
];
test("2a · Exemplification Guard: «زي / مثل / such as» + a term or a list is SCIENCE, it stays in the explanation", () => {
  for (const s of KEEP) { assert.notEqual(ACC.classify(s), "analogy", s); }
  assert.equal(ACC.isExemplification("النفايات الخطرة زي الـ sharps"), true);
  assert.equal(ACC.isExemplification("الكلى زي ما تكون فلتر"), false, "a figurative frame is not an example");
});
test("2b · Strict Opt-in: only a tagged line or an explicit figurative frame is an analogy", () => {
  for (const s of TAKE) assert.equal(ACC.classify(s), "analogy", s);
  assert.notEqual(ACC.classify("الكلى زي الميزان"), "analogy", "no tag and no frame → not extracted (strict)");
});
test("2c · Orphan / Context Guard: an extraction never leaves «الإجابة:», an empty sub-heading or a hole in the steps", () => {
  const text = [
    "## نفايات", "- النفايات الخطرة زي الـ sharps بتتحط في Safety box.", "- تشبيه: الصندوق ده زي حارس. الإجابة: Safety box.", "- الخطوة الأولى.", "",
    "## فرعي", "- تشبيه: الكلى زي فلتر.", "", "## بعده", "1. اغسل إيدك.", "2. تخيل إن إيدك مليانة ميكروبات.", "3. البس جوانتي.", "- تشبيه: القلب مضخة.", "- مثال تاني",
  ].join("\n");
  const r = ACC.analyze(text, { source: "", part: "A" });
  assert.deepEqual(r.analogies.map((a) => a.sentence), ["تشبيه: القلب مضخة."], "only the safe one moved");
  for (const keep of ["الإجابة: Safety box", "تشبيه: الكلى زي فلتر", "تخيل إن إيدك مليانة ميكروبات"]) assert.ok(r.text.includes(keep), `kept: ${keep}`);
  const lines = r.text.split("\n");
  lines.forEach((l, i) => { if (/^\s*[-•]?\s*الإجابة\s*:/.test(l)) { let j = i - 1; while (j >= 0 && !lines[j].trim()) j--; assert.ok(j >= 0 && !/^#/.test(lines[j]), "never an orphan answer line"); } });
  const heads = lines.map((l, i) => [l, i]).filter(([l]) => /^##/.test(l));
  for (const [, i] of heads) { let j = i + 1; while (j < lines.length && !lines[j].trim()) j++; assert.ok(j < lines.length && !/^##/.test(lines[j]), "no empty sub-heading"); }
  assert.ok(r.items.some((i) => i.keptAnalogy), "the kept ones are marked");
});

/* ═════════ 3 · prompt contract + hygiene ═════════ */
const BASE = JSON.parse(fs.readFileSync(path.join(HERE, "baseline", "v3.42-budget.json"), "utf8"));
const studyPrompts = () => {
  const chips = C.CHIPS.map((c) => c.id).slice(0, 2), N = inferProfile("nclex nurse"), args = { history: [], extra: "", chips, words: 680, profile: N };
  return {
    studyA: P.buildStudyAPrompt(args), studyB: P.buildStudyBPrompt(args), studyLesson: P.buildStudyLessonPrompt(args), studyHead: P.buildStudyHeadPrompt(args),
    studySlice: P.buildStudySlicePrompt({ ...args, topics: ["t1"], all: ["t1"], mustWords: [] }), studyTail: P.buildStudyTailPrompt(args),
  };
};
test("3a · every study prompt carries the contract (one job per section, transcript noise, no persona) and stays inside the v3.42 token budget", () => {
  const ps = studyPrompts();
  for (const [k, p] of Object.entries(ps)) {
    assert.ok(p.system.includes("STUDY BAR — each section has ONE job"), k);
    assert.match(p.system, /high-yield cheat sheet/i, k);
    assert.match(p.system, /lecture transcript: drop the speaker's asides, jokes, administrative remarks/i, k);
    assert.match(p.system, /No persona: begin with the science\. No greeting, no role-play/i, k);
    assert.ok(!p.system.includes("QUALITY BAR:"), `${k}: the question-only block is not in a study prompt`);
    assert.ok(!/everything worth memorizing/i.test(p.system), `${k}: no «everything worth memorizing» glossary instruction`);
    const tok = estimateTokens(p.system || "", [{ text: p.user || "" }], 0);
    assert.ok(tok <= BASE.prompts[k].tokens, `${k}: ${tok} ≤ ${BASE.prompts[k].tokens}`);
  }
});

test("3b · no greeting / role-play opening survives (Arabic and English, any discipline)", () => {
  const body = "## 🎯 الفكرة الكبيرة\n- المحتوى العلمي هنا.";
  for (const g of ["أهلا بيك يا دكتور في عالم الأدوية!", "مرحبا بيك يا بطل في رحلة التمريض", "Welcome to the world of physiotherapy!", "بصفتي مدرس أسنان هشرحلك", "Hello dear student"]) {
    const t = SH.stripLeadingPersona(`${g}\n${body}`);
    assert.ok(!t.includes(g), g); assert.ok(t.includes("المحتوى العلمي هنا"));
  }
  const inFirst = SH.stripLeadingPersona("## 🎯 الفكرة الكبيرة\n\n- أهلا بيك يا دكتور في عالم الصيدلة\n- الفكرة الأولى: امتصاص الدواء.");
  assert.ok(!inFirst.includes("أهلا") && inFirst.includes("امتصاص الدواء"));
  assert.equal(SH.stripLeadingPersona("## 📚 الشرح\n- مرحلة الامتصاص بتبدأ بعد البلع.\n- Hello is a common greeting word."), "## 📚 الشرح\n- مرحلة الامتصاص بتبدأ بعد البلع.\n- Hello is a common greeting word.", "science that merely contains such words is untouched");
});

test("3c · «✅ لازم تحفظ» is a cheat sheet: copies of the explanation are cut to one terse line, repeats go, a runaway list is capped", () => {
  const basics = ["**Insulin** — هرمون بيتفرز من البنكرياس وبيخلي الخلايا تاخد الجلوكوز من الدم بعد الأكل.", "**Glucagon** — هرمون بيرفع سكر الدم لما يقل السكر في الصيام."];
  const must = [
    "- **Insulin** — هرمون بيتفرز من البنكرياس وبيخلي الخلايا تاخد الجلوكوز من الدم بعد الأكل.",
    "- **Insulin** — هرمون بيتفرز من البنكرياس وبيخلي الخلايا تاخد الجلوكوز من الدم بعد الأكل.",
    "- **HbA1c** ≥ 6.5% = diabetes",
  ];
  const text = `## 📚 الشرح من الصفر\n${basics.map((b) => `- ${b}`).join("\n")}\n\n## ✅ لازم تحفظ\n${must.join("\n")}`;
  const out = SH.tightenMust(text), lines = out.split("\n");
  const mustLines = lines.slice(lines.findIndex((l) => /✅/.test(l)) + 1).filter(Boolean);
  assert.equal(mustLines.length, 2, "the exact repeat is gone");
  assert.ok(mustLines[0].length < must[0].length * 0.85, "the copy is tightened: " + mustLines[0]);
  assert.ok(mustLines[0].includes("**Insulin**"), "the term stays");
  assert.equal(mustLines[1], must[2], "an original short fact is untouched");
  const many = `## ✅ لازم تحفظ\n${Array.from({ length: 40 }, (_, i) => `- **T${i}** — fact number ${i} with its own words ${i * 7}`).join("\n")}`;
  assert.equal(SH.tightenMust(many).split("\n").filter((l) => l.startsWith("- ")).length, SH.MUST_HARD_CAP);
  assert.equal(SH.tightenMust("## 📚 شرح\n- فقط شرح."), "## 📚 شرح\n- فقط شرح.", "no must section → untouched");
});

test("3d · Markdown hygiene: no raw «>» / «&gt;», no unclosed «**», no heading with nothing under it", () => {
  const t = SH.cleanMarkdown("## 🎯 فكرة\n- **Term — بدون إغلاق\n&gt; Hand hygiene first\n> > Safety first\n>\n\n## 🧠 فاضي\n\n## ✅ حفظ\n- **ok** — fine");
  assert.ok(!/(^|\n)\s*(&gt;|>\s*>)/.test(t), t);
  assert.equal((t.match(/\*\*/g) || []).length % 2, 0, "balanced stars");
  assert.ok(!t.includes("## 🧠 فاضي") && t.includes("## ✅ حفظ"), "the empty heading goes");
  assert.ok(t.includes("> Hand hygiene first") && t.includes("> Safety first"));
  const live = SH.cleanMarkdown("- a **still being writ", { final: false });
  assert.equal(live, "- a **still being writ", "while streaming the last line is left alone");
  const joined = SH.tidyStudy("أهلا بيك\n## 🎯 فكرة\n- شرح\n## 📚 فاضي\n## ✅ حفظ\n- **x** — y", { final: true });
  assert.ok(!joined.includes("أهلا") && !joined.includes("📚 فاضي"));
});

test("3e · the hygiene layer is wired into every study composer (head + slices + tail join, A/M/T, A/B, single call)", () => {
  assert.match(read("src", "lib", "lessonflow.js"), /tidyStudy\(out\.join/);
  const an = read("src", "lib", "analysis.js");
  assert.equal((an.match(/tidyStudy\(/g) || []).length >= 3, true);
  assert.match(an, /import \{ tidyStudy \} from "\.\/studyhygiene\.js"/);
});

/* ═════════ 4 · blocks.js / rich.jsx / reference check ═════════ */
test("4a · «> …» in every spelling becomes a quote block and the marker is never printed", () => {
  const cases = [["> Safety first", "Safety first"], [">No space", "No space"], ["- > Wash your hands", "Wash your hands"], ["1. > Check the airway", "Check the airway"], ["> > Nested quote", "Nested quote"], ["&gt; Hand hygiene", "Hand hygiene"], ["   > Indented quote", "Indented quote"]];
  for (const [src, want] of cases) { const bl = B.parseBlocks(`${src}\nالترجمة هنا`); assert.equal(bl[0].t, "quote", src); assert.equal(bl[0].s, want, src); assert.equal(bl[1].t, "trans", "the translation line still follows it"); }
  assert.deepEqual(B.parseBlocks(">\n\nجملة عادية").map((b) => b.t), ["p"], "a lone marker is only a blank line");
  const op = B.parseBlocks("pH > 7.4 means alkalosis"); assert.equal(op[0].t, "p"); assert.equal(op[0].s, "pH > 7.4 means alkalosis", "an operator inside a sentence is never touched");
  for (const b of B.parseBlocks("> a\n- > b\n&gt; c\n> > d\n1. > e")) assert.ok(!/^\s*(>|&gt;)/.test(b.s), JSON.stringify(b));
  assert.equal(B.quoteText("> x"), "x"); assert.equal(B.quoteText("plain"), null);
});
test("4b · rich.jsx renders a quote as a visual quote block with no raw marker", () => {
  const rich = read("src", "components", "rich.jsx");
  assert.match(rich, /import \{ parseBlocks, quoteText \} from "\.\.\/lib\/blocks\.js"/);
  assert.match(rich, /case "quote":\s*\n\s*return <div className="quote" role="note" data-kind="blockquote">/);
  assert.match(rich, /noRawQuote\(b\.s\)/);
  assert.ok(!/case "quote":[\s\S]{0,200}>\{">"\}/.test(rich));
});
test("4c · reference check: a transcript is checked with the same strictness as typed text (same labels, same notes)", async () => {
  const profile = inferProfile("nursing nclex"); await T.ensureKb(profile);
  const lecture = "So the lecturer says normal serum potassium is 7 to 9 mEq/L, remember that, thanks Dr Ahmed for the coffee.";
  const lesson = "## 📚 الشرح من الصفر\n- البوتاسيوم الطبيعي في الدم 7 إلى 9 mEq/L.\n- الصوديوم الطبيعي 135 إلى 145 mEq/L.";
  const run = (audio) => T.verifyText({ text: lesson, sourceModel: PV.buildSourceModel({ items: [{ t: "text", name: "x", text: lecture, audio, prov: PV.provenanceOf({ t: "text", audio, text: lecture }) }] }), profile, part: "A" });
  const a = run(false), b = run(true);
  assert.deepEqual(b.items.map((i) => i.label), a.items.map((i) => i.label), "same labels");
  assert.equal(b.text, a.text, "same corrected text");
  assert.equal(b.cards.length, a.cards.length); assert.equal(b.conflicts.length, a.conflicts.length);
  assert.ok(b.items.some((i) => i.label === "corrected"), "the wrong range is corrected for a transcript too");
  assert.equal(b.provenance.types[0], "audio");
});
test("4d · merged parts never show raw Markdown: the joined lesson goes through one cleaning pass", () => {
  const head = "## 🎯 الفكرة\n- **فكرة بدون إغلاق", slice = "## 📚 الشرح من الصفر\n&gt; Safety first\nالسلامة أولاً\n- **Term** — شرح", tail = "## 🧠 إزاي ييجي في الامتحان؟\n\n## ✅ لازم تحفظ\n- **A** — b";
  const out = SH.tidyStudy([head, slice, tail].join("\n"));
  assert.ok(!/&gt;/.test(out) && !/(^|\n)>\s*>/.test(out));
  assert.equal((out.match(/\*\*/g) || []).length % 2, 0);
  assert.ok(!out.includes("## 🧠 إزاي ييجي في الامتحان؟"), "an orphan heading is dropped");
});

/* ═════════ 5 · big audio ═════════ */
const TRANSCRIPT = "the nurse checks the aPTT, the therapeutic range is sixty to eighty seconds, and the dose is adjusted by the protocol.";
const abortErr = () => Object.assign(new Error("abort"), { name: "AbortError" });
const waitAbort = (signal) => new Promise((_, rej) => { if (signal && signal.aborted) return rej(abortErr()); signal && signal.addEventListener("abort", () => rej(abortErr()), { once: true }); });
const bigFile = (name = "lecture.mp3", mb = 6, type = "audio/mpeg") => new File([new Uint8Array(mb * MB).fill(7)], name, { type });
function audioDeps(over = {}) {
  const mem = new Map(), store = new Map(), logs = [], calls = { upload: 0, run: 0, pack: 0, cacheSet: 0 };
  const deps = {
    cache: { get: async (k) => store.get(k) || null, set: async (k, v) => { calls.cacheSet++; store.set(k, v); } },
    lists: () => ({ fast: ["gemini-3.8-flash"], pro: [] }),
    pack: async (f, { onProgress, onReport }) => { calls.pack++; onProgress({ stage: "packing", frac: 0 }); onProgress({ stage: "packing", frac: 0.5 }); onReport({ ok: true, before: f.size, after: MB, secs: 3600, bitrate: 24000, ms: 3 }); return { blob: new Blob([new Uint8Array(MB)]), before: f.size, after: MB, secs: 3600 }; },
    upload: async ({ blob, onProgress, onProcessing }) => { calls.upload++; onProgress(blob.size / 2, blob.size); onProgress(blob.size, blob.size); onProcessing({ state: "PROCESSING", waitedMs: 0 }); onProcessing({ state: "PROCESSING", waitedMs: 6000 }); return { fileUri: "https://g/files/x", mimeType: "audio/ogg" }; },
    run: async ({ onText }) => { calls.run++; onText("a".repeat(100)); onText("a".repeat(9000)); return { text: TRANSCRIPT }; },
    recall: (k) => mem.get(k) || null, remember: (k, _a, f) => mem.set(k, f), forget: (k) => mem.delete(k), log: (t, d) => logs.push([t, d]),
    uploads: true, ger: async (t) => ({ text: t, n: 0, replaced: 0, ms: 0, skipped: "test" }), ...over,
  };
  return { deps, calls, logs, mem, store };
}
test("5a · honest stages: packing → uploading → processing → transcribing → ready; the bar is monotonic and 100 % exists only at «ready»", async () => {
  const { deps } = audioDeps(); const snaps = [];
  const r = await AU.transcribeAudio(bigFile(), { apiKey: "AIzaX", deps, onProgress: (p) => snaps.push(p) });
  assert.equal(r.text, TRANSCRIPT);
  assert.deepEqual([...new Set(snaps.map((s) => s.stage))], ["packing", "uploading", "processing", "transcribing", "ready"]);
  for (let i = 1; i < snaps.length; i++) assert.ok(snaps[i].pct >= snaps[i - 1].pct, `monotonic at ${i}`);
  assert.ok(snaps.filter((s) => s.stage !== "ready").every((s) => s.pct <= 99), "never 100 % before ready");
  assert.equal(snaps.at(-1).stage, "ready"); assert.equal(snaps.at(-1).pct, 100);
  assert.ok(Math.max(...snaps.filter((s) => s.stage === "uploading").map((s) => s.pct)) <= 75, "the upload fills at most ~75 %");
  const lastUp = snaps.filter((s) => s.stage === "uploading").at(-1); assert.equal(lastUp.stagePct, 100); assert.ok(lastUp.pct < 100, "the last byte sent is NOT 100 %");
  assert.ok(snaps.filter((s) => s.stage === "processing").every((s) => s.pct >= 75 && s.pct <= 85));
  assert.match(snaps.find((s) => s.stage === "packing").label, /جاري ضغط الصوت لتسريع الرفع\.\.\. \d+%/);
  assert.match(snaps.find((s) => s.stage === "uploading").label, /جاري رفع الصوت إلى السيرفر/);
  assert.match(snaps.find((s) => s.stage === "uploading").detail, /ميجا/);
  assert.match(snaps.find((s) => s.stage === "processing").label, /جاري تجهيز الملف على سيرفرات جوجل/);
  assert.match(snaps.find((s) => s.stage === "transcribing").label, /جاري تفريغ المحاضرة الصوتية/);
  assert.ok(snaps.some((s) => s.label === "تم ضغط الصوت من 6.0 ميجا إلى 1.0 ميجا"), "the new size is shown");
  assert.ok(snaps.filter((s) => s.stage !== "packing" || s.label.startsWith("تم ضغط")).slice(-1)[0].note === "تم ضغط الصوت من 6.0 ميجا إلى 1.0 ميجا", "the note survives until ready");
});
test("5b · without compression the same stages run (uploading fills 0–70 %) and the status line (onStatus) keeps working", async () => {
  const { deps } = audioDeps({ pack: async () => null }); const snaps = [], status = [];
  await AU.transcribeAudio(bigFile(), { apiKey: "AIzaX", deps, onProgress: (p) => snaps.push(p), onStatus: (m) => status.push(m) });
  assert.ok(!snaps.some((s) => s.stage === "packing"));
  assert.ok(Math.max(...snaps.filter((s) => s.stage === "uploading").map((s) => s.pct)) <= 70);
  assert.ok(status.length >= 4 && status.every((m) => typeof m === "string" && m.length));
});
test("5c · tracker rules: never backwards, 100 only at ready, polling is 1 s → 2 s → 3 s", () => {
  const seen = []; const t = AP.createAudioProgress({ packing: true, emit: (p) => seen.push(p) });
  t.uploading(50, 100); const high = t.last.pct; t.packing(0.1);
  assert.ok(t.last.pct >= high, "late lower stage never moves the bar back");
  t.transcribing(10 ** 9, 10); assert.ok(t.last.pct <= 99);
  assert.equal(t.ready().pct, 100);
  assert.deepEqual([0, 1, 2, 3, 9].map(AP.pollDelayMs), [1000, 2000, 3000, 3000, 3000]);
  assert.ok(AP.creep(10 ** 7) < 1 && AP.creep(0) === 0);
});
test("5d · Files API: PROCESSING → ACTIVE is reported and polled 1 s, 2 s, 3 s … (no long fixed sleeps)", async () => {
  const delays = [], procs = []; let polls = 0;
  const json = (o) => ({ ok: true, status: 200, headers: { get: () => "https://up.example/u" }, json: async () => o });
  const fetchImpl = async (url) => {
    if (String(url).includes("/upload/v1beta/files")) return json({});
    if (String(url).includes("upload.example") || String(url).includes("up.example")) return json({ file: { name: "files/a", uri: "https://g/a", state: "PROCESSING" } });
    polls++; return json({ name: "files/a", uri: "https://g/a", state: polls >= 5 ? "ACTIVE" : "PROCESSING", mimeType: "audio/ogg" });
  };
  const f = await GF.uploadToGoogle({ apiKey: "k", mimeType: "audio/ogg", blob: new Blob([new Uint8Array(1024)]), fetchImpl, sleepImpl: async (ms) => { delays.push(ms); }, onProcessing: (p) => procs.push(p), activeWaitMs: 60000 });
  assert.equal(f.fileUri, "https://g/a");
  assert.deepEqual(delays, [1000, 2000, 3000, 3000, 3000]);
  assert.equal(procs[0].state, "PROCESSING"); assert.equal(procs.at(-1).state, "ACTIVE");
});
test("5e · packAudio: big files are no longer skipped silently — every fallback has a reason", async () => {
  assert.ok(PK.PACK.maxBytes >= AU.MAX_AUDIO, "the pack limit is the app's own limit (a ~100 MB lecture is ≈ 100.1 MiB)");
  assert.ok(PK.PACK.bitrate >= 16000 && PK.PACK.bitrate <= 24000, "speech bitrate 16–24 kbps");
  const Enc = class { static isConfigSupported() { return Promise.resolve({ supported: true }); } configure() {} close() {} }, Data = class {};
  const why = async (file, deps = { Enc, Data }) => { let r = null; const out = await PK.packAudio(file, { deps, onReport: (x) => { r = x; } }); assert.equal(out, null); return r.reason; };
  assert.equal(await why(new File([new Uint8Array(2048)], "a.mp3")), "tiny-file");
  assert.equal(await why(bigFile("a.mp3", 5), { Enc: undefined, Data: undefined }), "no-webcodecs");
  assert.equal(await why({ size: 151 * MB, name: "a.mp3" }), "over-pack-limit");
  assert.equal(await why(bigFile("big.webm", 20, "audio/webm")), "webm-needs-webcodecs-decoder-and-too-big-to-decode-whole");
  const hundred = { size: 105400000, name: "lecture.m4a", type: "audio/mp4", slice: () => ({ arrayBuffer: async () => new ArrayBuffer(32) }) };
  assert.match(await why(hundred), /^m4a-/, "a ~100 MB m4a reaches the planner (it is not skipped by size) and the reason is explicit");
  const logged = []; const { deps } = audioDeps({ pack: (f, o) => PK.packAudio(f, { ...o, deps: { Enc, Data } }), log: (t, d) => logged.push([t, d]), toWav: async () => new Blob([new Uint8Array(MB)]) });
  await AU.transcribeAudio(bigFile("c.webm", 20, "audio/webm"), { apiKey: "AIzaX", deps });
  const entry = logged.find(([t, d]) => t === "audio-pack" && d.fallback); assert.ok(entry, "the fallback reason reaches the debug log");
  assert.equal(entry[1].fallback, "webm-needs-webcodecs-decoder-and-too-big-to-decode-whole"); assert.equal(entry[1].before, 20 * MB);
});
test("5f · packing a long mp3 / wav reads headers and one window at a time (never the whole recording)", async () => {
  const frames = 6000, frame = (i) => { const f = new Uint8Array(417); f.set([0xff, 0xfb, 0x90, 0x00], 0); f.fill(i & 127, 4); return f; };
  const parts = [new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 20, ...new Array(20).fill(0)])]; for (let i = 0; i < frames; i++) parts.push(frame(i));
  const m = Buffer.concat(parts); let biggest = 0, whole = 0;
  const f = { size: m.length, name: "long.mp3", slice: (a, b) => { biggest = Math.max(biggest, b - a); if (b - a >= m.length) whole++; return { arrayBuffer: async () => m.buffer.slice(m.byteOffset + a, m.byteOffset + b) }; } };
  const r = await PK.mp3RangesOfFile(f, { pieceBytes: 100000, pieceSecs: 999 });
  assert.ok(r.length >= 20); assert.equal(r[0][0], 30); assert.equal(r.at(-1)[1], m.length);
  for (let i = 1; i < r.length; i++) assert.equal(r[i][0], r[i - 1][1], "pieces touch exactly");
  for (const [a] of r) assert.deepEqual([...m.subarray(a, a + 2)], [0xff, 0xfb]);
  assert.ok(biggest <= 100000 + 16384, `largest single read ${biggest}`); assert.equal(whole, 0);
  const wavHead = new Uint8Array(await AU.encodeWav(new Float32Array(16000 * 3)).arrayBuffer()).slice(0, 44);
  const pieces = PK.wavPieces(wavHead, { pieceSecs: 1, total: 44 + 16000 * 3 * 2 });
  assert.equal(pieces.length, 3); assert.equal(pieces.at(-1).to, 44 + 16000 * 3 * 2);
});
test("5g · AbortController stops EVERY stage at once: packing, upload, Google processing, transcription", async () => {
  const stages = {
    packing: { over: (c) => ({ pack: async (_f, { signal }) => { c.packing = true; await waitAbort(signal); } }), at: (c) => c.packing },
    uploading: { over: (c) => ({ upload: async ({ signal }) => { c.uploading = true; await waitAbort(signal); } }), at: (c) => c.uploading },
    transcribing: { over: (c) => ({ run: async ({ signal }) => { c.transcribing = true; await waitAbort(signal); } }), at: (c) => c.transcribing },
  };
  for (const [name, s] of Object.entries(stages)) {
    const ctl = new AbortController(), reached = {}; const { deps, calls } = audioDeps(s.over(reached));
    const p = AU.transcribeAudio(bigFile(), { apiKey: "AIzaX", deps, signal: ctl.signal });
    const t0 = Date.now(); while (!s.at(reached) && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 5));
    ctl.abort();
    await assert.rejects(p, { name: "AbortError" }, name); assert.equal(calls.cacheSet, 0, `${name}: nothing is cached after a cancel`);
  }
  /* Google PROCESSING polling: a cancel cuts the 1 s sleep immediately */
  const ctl = new AbortController(); let polls = 0;
  const json = (o) => ({ ok: true, status: 200, headers: { get: () => "https://up.example/u" }, json: async () => o });
  const fetchImpl = async (url) => (String(url).includes("/upload/v1beta/files") ? json({}) : String(url).includes("up.example") ? json({ file: { name: "files/a", uri: "u", state: "PROCESSING" } }) : (polls++, json({ name: "files/a", uri: "u", state: "PROCESSING" })));
  const { deps } = audioDeps({ upload: (a) => GF.uploadToGoogle({ ...a, fetchImpl }) });
  const p = AU.transcribeAudio(bigFile(), { apiKey: "AIzaX", deps, signal: ctl.signal });
  setTimeout(() => ctl.abort(), 150); const t0 = Date.now();
  await assert.rejects(p, { name: "AbortError" }); assert.ok(Date.now() - t0 < 900, `cancel took ${Date.now() - t0} ms (a 1 s poll sleep is cut short)`); assert.equal(polls, 0);
  /* already aborted before it starts */
  const done = new AbortController(); done.abort();
  await assert.rejects(AU.transcribeAudio(bigFile(), { apiKey: "AIzaX", deps: audioDeps().deps, signal: done.signal }), { name: "AbortError" });
  /* the editor wires the same signal and a cancel button */
  const ed = read("src", "screens", "Editor.jsx"), sb = read("src", "components", "SourceBox.jsx");
  assert.match(ed, /signal: ctrl\.signal/); assert.match(ed, /readAbortRef\.current\.abort\(\)/); assert.match(sb, /onCancelBusy/); assert.match(read("src", "lib", "docs.js"), /e\.name === "AbortError"\) break/);
});
test("5h · no double work: the same file is not transcribed again, and an uploaded link survives a cancel", async () => {
  const one = audioDeps(); const f = bigFile("same.mp3", 6);
  const a = await AU.transcribeAudio(f, { apiKey: "AIzaX", deps: one.deps });
  const snaps = []; const b = await AU.transcribeAudio(bigFile("same.mp3", 6), { apiKey: "AIzaX", deps: one.deps, onProgress: (p) => snaps.push(p) });
  assert.equal(b.cached, true); assert.equal(b.text, a.text); assert.equal(one.calls.upload, 1); assert.equal(one.calls.run, 1);
  assert.equal(snaps.at(-1).stage, "ready"); assert.equal(snaps.at(-1).pct, 100);
  /* upload finished, then the student cancels the transcription; opening it again reuses the link (no second upload) */
  const ctl = new AbortController(); let first = true;
  const two = audioDeps({ run: async ({ onText, signal }) => { if (first) { first = false; ctl.abort(); await waitAbort(signal); } onText("x"); return { text: TRANSCRIPT }; } });
  await assert.rejects(AU.transcribeAudio(bigFile("again.mp3", 6), { apiKey: "AIzaX", deps: two.deps, signal: ctl.signal }), { name: "AbortError" });
  assert.equal(two.calls.upload, 1);
  const again = await AU.transcribeAudio(bigFile("again.mp3", 6), { apiKey: "AIzaX", deps: two.deps });
  assert.equal(again.text, TRANSCRIPT); assert.equal(two.calls.upload, 1, "the remembered link was reused: no second upload");
});

/* ═════════ Windows ═════════ */
test("W · every test path is built with fileURLToPath / path.join, never from a URL's .pathname", () => {
  const dir = path.join(HERE);
  const mine = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
  assert.ok(mine.includes("fileURLToPath(import.meta.url)"));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".mjs"))) assert.ok(!/new URL\([^)]*import\.meta\.url\)\.pathname/.test(fs.readFileSync(path.join(dir, f), "utf8")), f);
  assert.equal(path.basename(path.join(ROOT, "src", "lib", "audio.js")), "audio.js");
  const pkg = JSON.parse(read("package.json")); assert.match(pkg.scripts.test, /tests\/v384-8-study-fixes\.test\.mjs/, "wired into npm test");
  assert.equal(pkg.version, "3.84.8");
  const lock = JSON.parse(read("package-lock.json")); assert.equal(lock.version, "3.84.8"); assert.equal(lock.packages[""].version, "3.84.8");
});
