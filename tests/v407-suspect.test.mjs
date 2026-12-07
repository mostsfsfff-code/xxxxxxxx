/* v4.07 · local detectors: they point at places, they never edit. */
import test from "node:test";
import assert from "node:assert/strict";
import * as U from "../src/lib/audiosuspect.js";

test("lonely article: «ال» with no noun is found; «الـ Calcitonin», a glued «العظم» and a normal sentence are not", () => {
  const hit = U.loneArticleItems("اسمها ال دي بتبني العظم");
  assert.equal(hit.length, 1); assert.equal(hit[0].span, "ال"); assert.equal(hit[0].kind, "lone_al");
  assert.equal(U.loneArticleItems("بيزود الـ Calcitonin في الدم").length, 0);
  assert.equal(U.loneArticleItems("بتبني العظم والكالسيوم").length, 0);
  assert.equal(U.loneArticleItems("").length, 0);
});

test("English written in Arabic letters: a run of ≥ 2 English-sounding words (one gap allowed); one word or plain Arabic is not", () => {
  const r = U.arEnRunItems("هو بيقول إز إنديوس ثرو ذا أكشن وبعدين بيشرح");
  assert.equal(r.length, 1); assert.match(r[0].span, /ثرو ذا/); assert.ok(r[0].hits >= 3);
  assert.equal(U.arEnRunItems("ذا").length, 0);
  assert.equal(U.arEnRunItems("هو بيقول إن الكالسيوم في الدم وأن فور وذي ذات").length, 0, "words that are also ordinary Arabic are never in the list");
  assert.equal(U.arEnRunItems("والديبوزيشن بتاع الكالسيوم").length, 0, "one suffix hit alone is not a run");
  assert.equal(U.arEnRunItems("الديبوزيشن اوف كالسيوم").length, 1, "suffix word + function word is a run");
});

test("term look-alikes: the student's own word wins (priority 0); a high-stake pair is asked alone; a medium pair needs the files", () => {
  const a = U.termChoiceItems("بيحصل Tetanus لما الكالسيوم يقل", { terms: ["Tetany"] });
  assert.equal(a.length, 1); assert.equal(a[0].pri, 0); assert.deepEqual(a[0].options.map((x) => x.toLowerCase()), ["tetanus", "tetany"]);
  const b = U.termChoiceItems("بيحصل Tetanus لما الكالسيوم يقل", { terms: [] });
  assert.equal(b.length, 1); assert.equal(b[0].pri, 1, "high stake: asked even without the files");
  assert.equal(U.termChoiceItems("الـ Hypoxia بتحصل", { terms: [] }).length, 0, "medium stake and the other word is not in the files");
  assert.equal(U.termChoiceItems("الـ Hypoxia بتحصل", { terms: ["Hypoxemia"] }).length, 1);
  assert.equal(U.termChoiceItems("بيحصل Tetany لما الكالسيوم يقل", { terms: ["Tetany"] }).length, 0, "the student's files already agree with the draft and do not mention the look-alike: nothing to ask");
  assert.equal(U.termChoiceItems("بيحصل Tetany", { terms: ["Tetany", "Tetanus"] }).length, 1, "both words are in the files: it is ambiguous, so it is asked");
});

test("near-miss against the files: an edit distance ≤ 2 from a word of the files that the draft does not use", () => {
  const r = U.termChoiceItems("بتتكون Calcitonine في الغدة", { terms: ["Calcitonin"] });
  assert.equal(r.length, 1); assert.equal(r[0].why, "near");
  assert.equal(U.termChoiceItems("بتتكون Calcitonin في الغدة", { terms: ["Calcitonin"] }).length, 0, "an exact match is fine");
  assert.equal(U.termChoiceItems("هو Thyroxine", { terms: ["Aldosterone"] }).length, 0);
});

test("the same pair is asked at most twice per text; the case of the draft is kept in the option", () => {
  const t = "Tetanus و Tetanus و Tetanus و Tetanus";
  assert.equal(U.termChoiceItems(t, { terms: ["Tetany"] }).length, 2);
  assert.equal(U.termChoiceItems("TETANUS", { terms: ["Tetany"] })[0].options[1], "TETANY");
  assert.equal(U.termChoiceItems("Tetanus", { terms: ["Tetany"] })[0].options[1], "Tetany");
});

test("the pair list: ≥ 150 acoustically close pairs, no word paired with itself, every entry well formed", () => {
  assert.ok(U.PAIRS.length >= 150, String(U.PAIRS.length));
  for (const p of U.PAIRS) { assert.ok(p.a && p.b && p.a !== p.b, `${p.a}|${p.b}`); assert.ok(p.stake === "h" || p.stake === "m", p.a); assert.ok(/^[a-z]+$/.test(p.a + p.b), `${p.a}|${p.b}`); }
});

test("edit distance and the lexicon", () => {
  assert.equal(U.editDistance("tetanus", "tetany"), 2);
  assert.equal(U.editDistance("abc", "abc"), 0);
  assert.ok(U.editDistance("abcdefgh", "xyz", 2) > 2);
  assert.deepEqual([...U.lexiconWords(["Tetany", "Cell membrane | x", "ab"])].sort(), ["cell", "membrane", "tetany"]);
});

test("sparse pieces: a piece far below the lecture's median density, with a real number of missing words, is flagged; fewer than 3 pieces never are", () => {
  const ok = (w) => ({ words: w, secs: 300 });
  assert.deepEqual(U.sparsePieces([ok(750), ok(760), ok(300), ok(740)]).map((x) => x.piece), [2]);
  assert.deepEqual(U.sparsePieces([ok(750), ok(300)]), []);
  assert.deepEqual(U.sparsePieces([ok(750), ok(760), ok(700), ok(740)]), []);
  assert.deepEqual(U.sparsePieces([ok(750), ok(760), { words: 0, secs: 2 }, ok(740)]), [], "a piece with no speech seconds is not judged");
  assert.equal(U.countWords("a b  c"), 3);
});

test("suspectItems: strongest first, no overlaps, capped, kinds selectable, positions inside the text", () => {
  const t = "اسمها ال دي بتبني وبيحصل Tetanus وإز إنديوس ثرو ذا أكشن";
  const all = U.suspectItems(t, { terms: ["Tetany"] });
  assert.deepEqual(all.map((x) => x.kind), ["lone_al", "term_choice", "ar_en_run"]);
  all.forEach((x, i) => { assert.equal(x.id, i); assert.ok(x.start >= 0 && x.end <= t.length && x.end > x.start - 1); });
  assert.deepEqual(U.suspectItems(t, { terms: ["Tetany"], kinds: ["term_choice"] }).map((x) => x.kind), ["term_choice"]);
  assert.equal(U.suspectItems("ال دي بتبني ".repeat(40), { maxItems: 5 }).length, 5);
  assert.deepEqual(U.suspectItems("", {}), []);
});

test("speechSecs: the length when nothing is known, the speech seconds when they are", () => {
  assert.equal(U.speechSecs(10, 70), 60);
  const v = new Float32Array(100).fill(1); for (let i = 0; i < 20; i++) v[i] = 0;
  assert.equal(U.speechSecs(0, 100, v), 80);
  assert.equal(U.speechSecs(10, 30, v), 10);
  assert.equal(U.speechSecs(5, 5, v), 0);
});
