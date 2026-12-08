/* v4.09 · classroom talk is not the lecture.  The three corpora are SENTENCES FROM THE REAL RUNS (an anatomy lecture, a calcium lecture, a thyroid lecture): the lines marked "teaching" must NEVER be touched,
   the lines marked "management" (taking names, «اطلع بره», a quarrel with a student, the platform and the exam dates) should go.  The heuristic is honest about its limit: it removes most, not all. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as O from "../src/lib/audiooffTopic.js";
import * as F from "../src/lib/audioflags.js";
import * as A from "../src/lib/audio.js";
import * as S from "../src/lib/audiosched.js";
import * as Q from "../src/lib/quota.js";
import * as R from "../src/lib/router.js";

const load = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
const nz = (s) => s.replace(/[.،؟?!]/g, " ").replace(/\s+/g, " ").trim();
const words = (s) => (s.match(/\S+/g) || []).length;
const GI = load("v409-lecture-gi"), CA = load("v409-lecture-calcium"), TH = load("v409-lecture-thyroid"), CV = load("v409-lecture-cardio");

/* where the talk stood in the real lectures: interleaved with teaching (GI, calcium), a block at the start, the middle and the end (thyroid) */
const interleave = (c) => { const parts = []; c.teaching.forEach((t, i) => { parts.push(t); if (i % 3 === 1 && c.management[Math.floor(i / 3)]) parts.push(c.management[Math.floor(i / 3)]); }); return parts; };
const thyroid = () => [TH.management[0], TH.management[1], TH.management[2], TH.management[3], ...TH.teaching.slice(0, 12), TH.management[4], ...TH.teaching.slice(12), TH.management[5], TH.management[6]];

const cardio = () => [CV.management[0], CV.teaching[0], CV.management[1], ...CV.teaching.slice(1, 4), CV.management[2], CV.management[3], ...CV.teaching.slice(4, 10), CV.management[4], ...CV.teaching.slice(10, 15), CV.management[5], CV.management[6], CV.management[7], ...CV.teaching.slice(15, 20), CV.management[8], ...CV.teaching.slice(20, 22), CV.management[9], CV.management[10], ...CV.teaching.slice(22)];
for (const [name, corpus, build, minShare] of [["anatomy", GI, () => interleave(GI), 0.5], ["calcium", CA, () => interleave(CA), 0.2], ["thyroid", TH, thyroid, 0.55], ["cardiology", CV, cardio, 0.6]]) {
  test(`${name}: most of the classroom talk goes, not one teaching sentence is touched`, () => {
    const parts = build(), r = O.filterOffTopic(parts.join(" "), { terms: [] }), left = nz(r.text);
    assert.deepEqual(corpus.teaching.filter((t) => !left.includes(nz(t))), [], "a teaching sentence was damaged");
    const mgmtWords = words(corpus.management.join(" "));
    assert.ok(r.words >= mgmtWords * minShare, `removed ${r.words} of ${mgmtWords} (expected ≥ ${Math.round(minShare * 100)} %)`);
    assert.ok(r.words <= mgmtWords, "never more than the talk itself");
    assert.ok(r.removed.length >= 1 && r.removed.every((x) => x.text && x.words > 0));
  });
}

test("a lecture with NO classroom talk comes back byte for byte (all the teaching lines of the four lectures together)", () => {
  const text = [...GI.teaching, ...CA.teaching, ...TH.teaching, ...CV.teaching].join(" ");
  const r = O.filterOffTopic(text, { terms: [] });
  assert.equal(r.text, text);
  assert.deepEqual(r.removed, []);
});

test("nursing procedures are teaching, not orders to the class: «قوم المريض», «اقعد المريض», «اطلع النبض», «روح الحمام» about a patient", () => {
  const pad = "الـ blood pressure بيتقاس بجهاز وبنسجل القراءة في الملف وبعدين نراجع الجرعة ونشوف النبض والتنفس والحرارة كل ساعة. ".repeat(4);
  const t = pad + "قوم المريض على جنبه الأيمن واطلع النبض من الرسغ. اقعد المريض على السرير وارفع راسه. " + pad;
  assert.equal(O.filterOffTopic(t, { terms: [] }).text, t);
});

test("an exam HINT is study material and stays; exam logistics (two administrative cues) go", () => {
  const lecture = "الـ thyroid hormone بيزود الـ BMR في كل الأنسجة وده بيخلي الحرارة تزيد والجلوكوز يزيد في الدم ويبدأ يحرق بعد كده. ".repeat(4);
  const hint = "ده هيجي في الامتحان ركزوا في الكلمة دي. ";
  assert.equal(O.filterOffTopic(lecture + hint + lecture, { terms: [] }).text, lecture + hint + lecture);
  const logistics = "امتحان الميد تيرم بتاعكم يوم الأحد من 6 ل 7 على المنصة. الامتحان من الكلية على المنصة ساعة. ";
  const r = O.filterOffTopic(lecture + logistics + lecture, { terms: [] });
  assert.ok(!r.text.includes("المنصة") && r.removed.length >= 1);
  assert.ok(r.text.includes("الـ thyroid hormone"));
});

test("a clause that holds a term from the student's files is never removed, even next to a management cue", () => {
  const lecture = "الـ pituitary gland بتفرز هرمونات كتير بتتحكم في باقي الغدد في الجسم وده مهم جدا للنمو والتمثيل الغذائي. ".repeat(4);
  const mixed = "اطلع بره يا أوستيوبلاست. ";
  const t = lecture + mixed + lecture;
  assert.ok(O.filterOffTopic(`${lecture} اطلع بره يا Osteoblast ${lecture}`, { terms: ["Osteoblast"] }).text.includes("Osteoblast"), "a word of the files carries the lecture");
});

test("paragraph breaks survive, a removed paragraph leaves no hole, and nothing starts with a stray comma", () => {
  const lecture = "الـ stomach هي الـ most dilated part من الـ GIT أكبر جزء قطره واسع وشكلها J-shape تمام. ".repeat(3);
  const t = lecture + "\n\nاطلع بره. اسكت يا ولد. ما أسمعش صوت.\n\n" + lecture;
  const r = O.filterOffTopic(t, { terms: [] });
  assert.ok(!/اطلع|اسكت/.test(r.text));
  assert.ok(!/\n{3,}/.test(r.text) && !/^[\s.،,؟?!]/.test(r.text));
  assert.ok(r.text.includes("\n\n"), "the two paragraphs of the lecture are still two paragraphs");
});

test("guards: a short text is never touched; if more than 30 % would go nothing goes; null and empty never throw", () => {
  assert.equal(O.filterOffTopic("اطلع بره", { terms: [] }).text, "اطلع بره");
  assert.equal(O.filterOffTopic("اطلع بره", { terms: [] }).skipped, "short");
  const chatter = "اطلع بره يا واد. اسكتوا. ما أسمعش صوت. قوم ياض. هاخد اسمكم. ".repeat(14);
  const r = O.filterOffTopic(chatter + "الـ stomach جزء من الـ GIT. ".repeat(3), { terms: [] });
  assert.equal(r.skipped, "too-much"); assert.deepEqual(r.removed, []);
  assert.deepEqual(O.filterOffTopic(null).removed, []); assert.equal(O.filterOffTopic("").text, "");
});

test("classify: the cue types", () => {
  const c = (t) => O.classify(t, new Set());
  assert.ok(c("اطلع بره").seed); assert.ok(c("ما أسمعش صوت").seed); assert.ok(c("هاخد اسمكم").seed); assert.ok(c("الواد اللي قاعد ورا").seed);
  assert.ok(c("المنصة من الكلية").admin); assert.ok(!c("الامتحان").admin);
  assert.ok(!c("الـ Kidney بتزود الامتصاص").seed); assert.ok(!c("هتلاقي الدم قليل").seed);
  assert.ok(!c("اللي ورا سناني وأنا قافل بقي كدة").seed, "«ورا» alone is a place, not a cue");
  assert.ok(c("قوم ياض").seed && !c("قوم المريض على جنبه").seed);
});

/* ── through transcribeAudio ── */
let seq = 0;
function env({ text, over = {} } = {}) {
  window.localStorage.clear(); Q.__resetQuota(); R.__resetRouter();
  const key = `AIzaV409_SECRET_${String(++seq).padStart(6, "0")}`;
  let t = Date.UTC(2026, 11, 7, 12);
  const sched = S.createScheduler({ now: () => t, sleep: async (ms) => { t += ms; }, dead: () => 0 });
  const deps = {
    sched, tmodel: "", keys: () => [], uploads: false, verify: false, staggerMs: 0, log: (a, b) => logs.push([a, b]), pack: async () => null, checkOn: false, stream: false,
    cache: { get: async () => null, set: async () => {} }, parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
    lists: () => ({ fast: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"], pro: [] }), ger: async (x) => ({ text: x, n: 0, skipped: "test" }),
    run: async (a) => ({ text, model: a.models[0], finish: "STOP" }), ...over,
  };
  const logs = [];
  const file = new File([new Uint8Array(5000).map((_, i) => (i * 43 + seq) & 255)], "Thyroid.mp3", { type: "audio/mpeg" });
  return { logs, go: (opts = {}) => A.transcribeAudio(file, { apiKey: key, deps, ...opts }) };
}
const LECTURE = thyroid().join(" ");

test("end to end: with the switch on the talk is out of the text, the first hearing keeps it, each removal is an edit, the student is told how many sentences went", async () => {
  const e = env({ text: LECTURE, over: { offTopic: true } }), r = await e.go();
  assert.ok(!r.text.includes("اطلع") && !r.text.includes("المنصة"));
  assert.ok(r.text.includes("isthmus") && r.text.includes("Myxedema") && r.text.includes("Fontanelle"));
  assert.ok(r.heard.includes("المنصة"), "the first hearing keeps what was said");
  assert.ok(r.edits.filter((x) => x.why === "off-topic").length >= 2);
  assert.ok(r.checks.offTopic.n >= 2 && r.checks.offTopic.words >= 100);
  assert.ok(!JSON.stringify(r.report).includes("المنصة"), "the report holds no lecture text");
  assert.ok(e.logs.some(([a, b]) => a === "audio-offtopic" && b.n >= 2));
});

test("end to end: the switch off, or the legacy seam → nothing is removed and no hint is made", async () => {
  const off = env({ text: LECTURE, over: { offTopic: false } }), r = await off.go();
  assert.ok(r.text.includes("المنصة")); assert.equal(r.checks.offTopic, undefined);
  const seam = env({ text: LECTURE }), r2 = await seam.go();        // the legacy test seam: the default is OFF here
  assert.ok(r2.text.includes("المنصة"));
});

test("the switch: ON in production, off with \"0\", off under the legacy seam", () => {
  window.localStorage.clear();
  assert.equal(F.offTopicFlag(), false, "the legacy seam of this test run");
  globalThis.__CLINIX_ASR_LEGACY__ = false;
  try {
    assert.equal(F.offTopicFlag(), true); assert.equal(O.offTopicOn(), true);
    window.localStorage.setItem(F.FLAG_KEYS.offtopic, "0"); assert.equal(F.offTopicFlag(), false);
    window.localStorage.setItem(F.FLAG_KEYS.offtopic, "garbage"); assert.equal(F.offTopicFlag(), true);
  } finally { globalThis.__CLINIX_ASR_LEGACY__ = true; window.localStorage.clear(); }
});
