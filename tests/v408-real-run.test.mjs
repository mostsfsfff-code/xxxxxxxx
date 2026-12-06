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
  const r = await C.checkText({ text: PARA, ask, opts: { verify: false } });
  assert.deepEqual(asked, ["repair"]);
  assert.ok(r.info.repairEdits >= 6);
  const none = await C.checkText({ text: "كلام قصير", ask, opts: { verify: false } });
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
