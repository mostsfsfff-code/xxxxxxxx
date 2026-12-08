/* v4.10 · the FOURTH real run (a cardiovascular lecture): «الهارت», «رايت atrium», «ليفت atrium», «تو لانجس», «بلد deoxygenated» (blood!), «أوفر لود», «كافيتي» … everyday English that the lecturer says in Arabic letters, and that the
   local corrector never touched because short common words collide with ordinary Arabic.  SIMULATED model; the sentences are the real ones. */
import test from "node:test";
import assert from "node:assert/strict";
import { createCorrector, applyEdits, HOMOGRAPH, nearLatin } from "../src/lib/audiophon.js";
import { gerCorrect } from "../src/lib/audioger.js";

const fix = (t, ctx = []) => { const c = createCorrector({ ctxTerms: ctx }).analyze(t); return { text: applyEdits(t, c.confirmed.map((x) => ({ start: x.start, end: x.end, to: x.to }))).text, c }; };
const ENG = "الـ heart والـ blood vessels. الـ right atrium والـ left atrium. الـ lung بتعمل gas exchange. mediastinum between the two lungs. ";

test("everyday lecture English in Arabic letters is confirmed on sight, in the lower case the lecture uses (not «Heart»)", () => {
  const { text } = fix(ENG + "ده شكل الهارت بتاعنا وليفت atrium والبوزيشن بتاعه ولانجس وكافيتي والاوتر والاينر ولاير وأوفر لود والفالف والبمبينج.");
  for (const w of ["الـ heart بتاعنا", "و left atrium", "والـ position", "و lungs", "و cavity", "والـ outer", "والـ inner", "و layer", "و overload", "والـ valve", "والـ pumping"]) assert.ok(text.includes(w), `${w} :: ${text.slice(-160)}`);
  assert.ok(!/Heart|Position|Valve/.test(text.replace(ENG, "")), "the lower case of the lecture");
});

test("«بلد» (a country), «رايت» (I saw), «تو» (just now) are English ONLY next to an English word", () => {
  const near = fix(ENG + "الـ blood بلد deoxygenated وبعدين رايت atrium ولانجس والتو لانجس.").text;
  assert.ok(near.includes("blood deoxygenated") || /blood\s+deoxygenated/.test(near), near.slice(-120));
  assert.ok(near.includes("right atrium"));
  assert.ok(near.includes("two lungs"), "«التو لانجس» → two lungs");
  const far = fix(ENG + "في بلد زي مصر كلنا شفنا رايت ودخل تو ناس بعدها.").text;
  assert.ok(far.includes("في بلد زي مصر") && far.includes("رايت ودخل") && far.includes("تو ناس"), far.slice(-90));
  assert.ok(HOMOGRAPH.has("بلد") && HOMOGRAPH.has("رايت") && HOMOGRAPH.has("تو"));
  assert.equal(nearLatin("هي بلد deoxygenated", 3, 6), true); assert.equal(nearLatin("في بلد زي مصر", 3, 6), false);
});

test("the pieces of the real sentences: «يوصل البلد deoxygenated», «النص اليمين جاي له بلد deoxygenated», «دخل بلد في الـ pulmonary artery»", () => {
  const t = ENG + "النص اليمين ده جاي له بلد deoxygenated. وصلها بلد deoxygenated. لو استقبل البلد ودخل بلد في الـ pulmonary artery هيجي بعد كدة.";
  const out = fix(t).text;
  assert.equal((out.match(/blood deoxygenated/g) || []).length, 2, out.slice(-200));
  assert.ok(!/بلد في الـ pulmonary/.test(out), "«دخل بلد في الـ pulmonary artery» is blood too: an English word is right behind it");
});

test("a country is still a country in a lecture that never says an English word next to it", () => {
  const t = "الدكتور بيقول إن البلد دي فيها مشكلة كبيرة في الصحة العامة وبلدنا محتاجة توعية والناس في كل بلد بتحتاج رعاية صحية أحسن من كده بكتير. ".repeat(3);
  assert.equal(fix(t).text, t);
});

test("through the corrector of the pipeline (gerCorrect, no model needed): the transcript's everyday English is repaired", async () => {
  const t = ENG + "ده شكل الهارت بتاعنا. النص اليمين جاي له بلد deoxygenated. رايت atrium وليفت atrium. التو لانجس.";
  const r = await gerCorrect(t, { apiKey: "AIzaV410_SECRET_000001", models: [], terms: [] });
  assert.match(r.text, /الـ heart بتاعنا/); assert.match(r.text, /blood deoxygenated/); assert.match(r.text, /right atrium/); assert.match(r.text, /two lungs/);
  assert.ok(!JSON.stringify(r).includes("AIzaV410_SECRET"));
});

test("older behaviour is intact: a term of the student's files still wins, an ordinary word is never touched", () => {
  const t = ENG + "هو علم اناتومي كبير وأنتم عارفين الدم والقلب والكلى والكبد والجسم كله.";
  const { text } = fix(t, ["Anatomy"]);
  assert.ok(text.includes("Anatomy") && text.includes("أنتم عارفين") && text.includes("الدم والقلب والكلى والكبد"));
});
