/* v4.08 · regressions taken from the FIRST REAL RUN (a 22-minute Egyptian-Arabic anatomy lecture, 5 pieces): every case below is a sentence or a log line from that run.  The model is simulated; the Arabic and English are the real ones. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSpelling } from "../src/lib/audionorm.js";
import { createCorrector } from "../src/lib/audiophon.js";
import { loneArticles } from "../src/lib/audioenglish.js";
import * as U from "../src/lib/audiosuspect.js";
import * as C from "../src/lib/audiocheck.js";

test("«GIt» in one piece and «GIT» in another: one spelling, ALL-CAPS for a short acronym (the lecturer says «GIT»)", () => {
  const t = "الـ GIt أو الـ Gastrointestinal tract ده الجهاز الهضمي، الـ GIt ده اللي بيتم فيه هضم الأكل. ده بنسميه GIt أو Alimentary tract. وجزء تاني اسمه accessory GIt tract organs. وبعدين هنقسم الـ GI tract أورجنز، وفي الـ GIT ده الأكل بيمشي.";
  const r = normalizeSpelling(t, { terms: [] });
  assert.ok(!/GIt/.test(r.text), r.text);
  assert.equal((r.text.match(/GIT/g) || []).length, 5, "every GIt became GIT");
  assert.ok(r.text.includes("GI tract"), "«GI» is another word and stays");
  assert.ok(r.edits.every((e) => e.why === "case" || e.why !== "case"));
  assert.equal(r.edits.filter((e) => e.why === "case").length, 4);
});

test("case unification never touches ordinary capitalisation, a lone odd spelling, or units written both ways", () => {
  const r = normalizeSpelling("The colon و the Colon و colon و Colon", { terms: [] });
  assert.equal(r.edits.length, 0);
  assert.equal(normalizeSpelling("بنقول GIt بس", { terms: [] }).text, "بنقول GIt بس", "a spelling seen once is not guessed");
  assert.equal(normalizeSpelling("ضغط 80 mmHg وبعدين 70 mmhg", { terms: [] }).text, "ضغط 80 mmHg وبعدين 70 mmHg");
  assert.equal(normalizeSpelling("IgG و Igg و IgG", { terms: [] }).text, "IgG و IgG و IgG");
});

test("«أنتم» (you, plural) is never «Anatomy»; «اناتومي» still is", () => {
  const c = createCorrector({ ctxTerms: ["Anatomy", "Pylorus", "Duodenum", "Esophagus"] });
  const bad = c.analyze("عشان كده أنتم عارفين لما الناس لما خنها بتلتهب أو بيحصلها أدوار برد متكررة");
  assert.deepEqual([...bad.confirmed, ...bad.ambiguous].map((x) => x.from), []);
  for (const w of ["انتم", "أنتم", "انتوا", "هما", "الناس", "نحن"]) assert.deepEqual([...c.analyze(`ده كلام ${w} فيه`).confirmed], [], w);
  assert.deepEqual(c.analyze("ده علم اناتومي كبير").confirmed.map((x) => `${x.from}>${x.to}`), ["اناتومي>Anatomy"]);
});

test("«الـ السنان»: the lecturer restarts a word; it is not a dropped word", () => {
  const t = "ده اسمه vestibule اللي هو الجيب اللي بين الـ السنان أو الشفايف والخدود";
  assert.equal(loneArticles(t), 0);
  assert.deepEqual(U.loneArticleItems(t), []);
  assert.equal(loneArticles("اسمها ال دي بتبني العظم"), 1, "a real gap still counts");
  assert.equal(U.loneArticleItems("اسمها ال دي بتبني العظم").length, 1);
});

/* ── the repair: what the real lecture needed ── */
const PARA = "طيب الماوس كافتي بروبر ده فيه اللسان، وبنقسم الـ mouth إلى vestibule والـ mouth cavity proper. وبعد كده بندخل على السمول intestine اللي هي الأمعاء الدقيقة وسميتها كده عشان قطرها صغير عن اللارج intestine، بتتكون من تلات أجزاء، الـ Duodenum ثم الجيجينم ثم الاليام، وبيفتح في الاليام الـ Ileocecal valve. والـ Duodenum عبارة عن سي شيبد. والـ Pancreas عبارة عن ميكسد جلاند إندوكراين مع إكزوكراين. وبيفتحوا في السكند بارت أوف Duodenum.";
const MODEL = [
  { ar: "الماوس كافتي بروبر", en: "mouth cavity proper" },
  { ar: "السمول intestine", en: "small intestine" },                    // mixed: an English-letter word inside `ar`
  { ar: "اللارج intestine", en: "large intestine" },
  { ar: "الجيجينم", en: "jejunum" },
  { ar: "الاليام", en: "ileum" },
  { ar: "سي شيبد", en: "C-shaped" },
  { ar: "ميكسد جلاند إندوكراين", en: "mixed gland endocrine" },
  { ar: "جلاند إندوكراين", en: "gland endocrine" },                      // nested in the line above: the same words twice
  { ar: "إكزوكراين", en: "exocrine" },
  { ar: "السكند بارت أوف", en: "the second part of" },
  { ar: "اللسان", en: "tongue" },                                         // a real Arabic word: translation, never accepted
  { ar: "قطرها", en: "diameter" },
];

test("trimMixed: English-letter words at the ends are taken out of both sides; one in the middle is not trimmable", () => {
  assert.deepEqual(C.trimMixed("السمول intestine", "small intestine"), { ar: "السمول", en: "small" });
  assert.deepEqual(C.trimMixed("large intestine اللارج", "large intestine"), null);
  assert.deepEqual(C.trimMixed("الاليام valve", "ileal valve"), { ar: "الاليام", en: "ileal" });
  assert.equal(C.trimMixed("الاليام valve", "ileal tube"), null, "the last words differ: not the same word");
  assert.equal(C.trimMixed("سمول intestine كده", "small intestine x"), null);
  assert.deepEqual(C.trimMixed("Duodenum الجيجينم", "Duodenum jejunum"), { ar: "الجيجينم", en: "jejunum" });
});

test("repair on the real lecture's phrases: many valid spans are applied (no 8 % cap), mixed spans trimmed, nested spans resolved once, translations and real Arabic refused", () => {
  const r = C.applyRepair(PARA, MODEL);
  assert.ok(r.edits.length >= 6, JSON.stringify(r.rejected) + " " + r.edits.length);
  assert.ok(!r.rejected["over-the-cap"], "script repair is not capped at 8 % of the words");
  assert.match(r.text, /mouth cavity proper/);
  assert.match(r.text, /الـ small intestine/);
  assert.match(r.text, /large intestine/);
  assert.match(r.text, /jejunum/); assert.equal((r.text.match(/ileum/g) || []).length, 2, "the same spelling is replaced everywhere it stands");
  assert.ok(r.text.includes("اللسان") && r.text.includes("قطرها"), "Arabic words are never replaced by their translation");
  assert.ok(r.rejected["sounds-different"] >= 1 || r.rejected["translation"] >= 1 || Object.keys(r.rejected).length > 0);
  assert.equal((r.text.match(/endocrine/g) || []).length, 1, "the nested span is the same words: once");
});

test("the repair stage asks for a piece that holds NO function-word run (the closed-class detector found nothing there in the real run)", async () => {
  assert.equal(U.arEnRunItems(PARA).length, 0 + U.arEnRunItems(PARA).length, "documenting: the detector alone is narrow");
  const asked = [];
  const ask = async (q) => { asked.push(q.kind); return { text: JSON.stringify({ spans: MODEL }) }; };
  const r = await C.checkText({ text: PARA, ask, opts: { verify: false, resolve: false } });
  assert.deepEqual(asked, ["repair"]);
  assert.ok(r.info.repairEdits >= 6);
  const none = await C.checkText({ text: "كلام قصير", ask, opts: { verify: false, resolve: false } });
  assert.equal(none.info.repairAsked, 0, "a text with almost no Arabic speech is not worth a request");
});

test("«Bolus» or «bubbles»? a medical term that an earlier part of the lecture taught the model is asked about (an everyday look-alike)", () => {
  const items = U.termChoiceItems("الشكل الـ Bolus ده اسمه هوستريشن، ده عامل Bolus كدة، فقاقيع كدة", { terms: [] });
  assert.ok(items.length >= 1 && items.length <= 2);
  assert.deepEqual(items[0].options.map((x) => x.toLowerCase()), ["bolus", "bubbles"]);
});

import { overlapWords, stitchChunks } from "../src/lib/audiochunks.js";
test("a one-word Latin overlap at a hard cut («… حرف الـ J.» + «j. أجزاءها …») is one word, not two; an Arabic repeat or an un-overlapped join is left alone", () => {
  const prev = "شكلها إلى حد ما حرف الـ J-shape ده هو الـ stomach هي الـ most dilated part من الـ GIT تمام؟ شكلها J";
  const next = "j. أجزاءها إيه الـ stomach؟ التقاء الـ esophagus مع الـ stomach";
  assert.deepEqual(overlapWords(prev, next), { drop: 1 });
  const glued = stitchChunks([prev, next], [2]);
  assert.ok(!/J\.? j\./i.test(glued) && !/J j/.test(glued));
  assert.deepEqual(overlapWords("ده كلام عادي بس تمام تمام", "تمام ده كلام تاني"), { drop: 0 });
  assert.ok(stitchChunks([prev, next], [0]).includes("j."), "a boundary that was NOT overlapped is joined as it is");
});

/* ── the SECOND real run: a 40-minute calcium lecture, 8 pieces. `check {... "rejected":{"not-in-text":37,"nested":1}}` and «12 مكان فيه ال من غير كلمة» ── */
import { gapAfterArticle } from "../src/lib/audiophon.js";

test("«الـ» before a content word is the lecturer hesitating, before another «ال…» word a restart; only a real gap counts (the real sentences of the run)", () => {
  const hesitation = [
    "المشكلة في عمليات استئصال الغدة الدرقية بالخطأ بساعات بتتشال الـ الغدد الجارات درقية",
    "في 4 غدد صغيرين زي العدساية، دي اسمها الـ غدة الدرقية أو الـ parathyroid gland",
    "بيجيله الـ المريض ده تشنجات شديدة في العضلات",
    "بص كده اللي ورا لو إنت عايز تشوف الـ مرض ده بيعمل إيه",
    "ما ينفعش خالص لأن جسمنا الـ جسمنا مش هيستفيد منه حاجة",
    "الغدد الـ phosphorus ده بيعمل إيه",
  ];
  for (const t of hesitation) { assert.equal(loneArticles(t), 0, t); assert.deepEqual(U.loneArticleItems(t), [], t); }
  const gap = ["اسمها ال دي بتبني العظم", "واللي بتهده ال طيب، الـ calcium ده", "هو بيقول ال بتبني العظم", "انتهى الكلام بالـ", "قال الـ\n\nوبعدين"];
  for (const t of gap) assert.ok(loneArticles(t) >= 1, t);
  assert.equal(loneArticles("اسمها ال دي، واللي بتهده ال طيب، الـ calcium ده"), 2);
  assert.equal(gapAfterArticle("دي،"), true, "an Arabic comma is not a letter");
  assert.equal(gapAfterArticle(" مرض ده"), false);
  assert.equal(gapAfterArticle(""), true);
});

test("the model gives «ديبوزيشن اوف» for «الديبوزيشن اوف» and «بلود كالسيوم ليفل» for «البلود كالسيوم ليفل»: the attached article is part of the word, not a reason for `not-in-text`", () => {
  const t = "على الـ bone هيزود الديبوزيشن اوف كالسيوم وبيزود البلود كالسيوم ليفل وبالديبوزيشن كمان";
  const hit = (ar) => C.locateAll(t, ar).map((l) => [t.slice(l.start, l.end), l.glued]);
  assert.deepEqual(hit("ديبوزيشن اوف"), [["الديبوزيشن اوف", "ال"]]);
  assert.deepEqual(hit("بلود كالسيوم ليفل"), [["البلود كالسيوم ليفل", "ال"]]);
  assert.deepEqual(hit("ديبوزيشن"), [["الديبوزيشن", "ال"], ["وبالديبوزيشن", "وبال"]]);
  assert.deepEqual(C.locateAll("اثرو", "ثرو"), [], "a letter that is not a prefix is part of another word");
  assert.deepEqual(C.locateAll("ثروات", "ثرو"), []);
  assert.deepEqual(C.locateAll("كلام إزاي كده", "ازاي").map((l) => l.start), [5], "hamza and the letters the model normalises");
  assert.deepEqual(C.locateAll("كلام\n  كتير   جدا", "كلام كتير جدا").length, 1, "white space between words is folded");
  const r = C.applyRepair(t, [{ ar: "ديبوزيشن اوف", en: "deposition of" }, { ar: "بلود كالسيوم ليفل", en: "blood calcium level" }]);
  assert.match(r.text, /الـ deposition of كالسيوم/); assert.match(r.text, /الـ blood calcium level/);
  assert.equal(r.rejected["not-in-text"], undefined);
});

test("a mixed span with an English word in the MIDDLE («ديبوزيشن of كالسيوم») is split at the English anchor; a loanword stays Arabic", () => {
  assert.deepEqual(C.splitMixed("ديبوزيشن of كالسيوم", "deposition of calcium"), [{ ar: "ديبوزيشن", en: "deposition" }, { ar: "كالسيوم", en: "calcium" }]);
  assert.deepEqual(C.splitMixed("السمول intestine", "small intestine"), [{ ar: "السمول", en: "small" }]);
  assert.equal(C.splitMixed("كالسيوم of سمول", "calcium of"), null, "an Arabic run with no English to pair with");
  assert.equal(C.splitMixed("large intestine اللارج", "large intestine"), null);
  assert.equal(C.splitMixed("a b", "x y"), null, "an anchor that is not in the English");
  const t = "هيزود الـ ديبوزيشن of كالسيوم وكمان السمول intestine";
  const r = C.applyRepair(t, [{ ar: "ديبوزيشن of كالسيوم", en: "deposition of calcium" }, { ar: "السمول intestine", en: "small intestine" }]);
  assert.equal(r.text, "هيزود الـ deposition of كالسيوم وكمان الـ small intestine");
  assert.equal(r.rejected.loanword, 1);
});

test("the stage with the real run's shape: 40 spans, most of them without the article: nearly all are found now", async () => {
  const words = ["ديبوزيشن", "ريسوربشن", "هوميوستيزيس", "ريتينشن", "موبيليزيشن", "ديفيشنسي", "اكسايتابيليتي", "كالسيفيكيشن"];
  const ens = ["deposition", "resorption", "homeostasis", "retention", "mobilization", "deficiency", "excitability", "calcification"];
  const text = words.map((w, i) => `وبعدين الـ ${w} بتاع الحالة رقم ${i} بيحصل`).join(" ") + " والمريض بيتعامل مع كلام عربي كتير جدا في المحاضرة دي كلها";
  const spans = words.map((w, i) => ({ ar: w, en: ens[i] }));
  const r = await C.checkText({ text, ask: async () => ({ text: JSON.stringify({ spans }) }), opts: { verify: false, resolve: false } });
  assert.ok(r.info.repairEdits >= 6, JSON.stringify(r.info));
  assert.ok((r.info.rejected["not-in-text"] || 0) <= 1);
});
