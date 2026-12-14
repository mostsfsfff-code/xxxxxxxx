/* v5.0 · ordinary Arabic is decided by a CORPUS, not by a hand list.  src/data/arcommon.js = the most frequent dialect words (CAMeL Arabic Frequency Lists, DA, CC BY-SA 4.0). */
import test from "node:test";
import assert from "node:assert/strict";
import { createCorrector, isOrdinaryArabic, setOrdinaryGate, applyEdits } from "../src/lib/audiophon.js";
import { ARCOMMON, ARCOMMON_MIN } from "../src/data/arcommon.js";

const fix = (t, ctx = []) => { const c = createCorrector({ ctxTerms: ctx }).analyze(t); return { text: applyEdits(t, c.confirmed.map((x) => ({ start: x.start, end: x.end, to: x.to }))).text, c }; };

test("the list: thousands of normalised words, no duplicates, only Arabic letters", () => {
  const w = ARCOMMON.split(" ");
  assert.ok(w.length > 10000 && ARCOMMON_MIN === 50000);
  assert.equal(new Set(w).size, w.length);
  assert.ok(w.every((x) => /^[\u0621-\u064A]{2,20}$/.test(x)));
});

test("isOrdinaryArabic: frequent words and their clitic forms are ordinary; English written in Arabic letters is not", () => {
  for (const w of ["ثلث", "أنتم", "بلد", "الناس", "والبلد", "بلدنا", "ثلثه", "الثلث", "بالناس", "ماشي"]) assert.equal(isOrdinaryArabic(w), true, w);
  for (const w of ["ثرومبين", "الفايبنوجين", "بيتنق", "سومنولينس", "ميوكوبورتين", "الثايرويد", "مينتال", "", "ا"]) assert.equal(isOrdinaryArabic(w), false, w);
  setOrdinaryGate(false); assert.equal(isOrdinaryArabic("ثلث"), false); setOrdinaryGate(true);
});

test("«ثلث» (one third) sounds like «cells» (key SLS), «أنتم» like «Anatomy» (NTM): neither is English, whatever the files of the student contain", () => {
  const ctx = ["Cells", "Anatomy", "Thyroid cells"];
  const t = "الجفن العلوي يغطي ثلث القرنية ثلث عين سدس عين وأنتم متأخرين أصلا والبلد كلها محتاجة توعية";
  assert.equal(fix(t, ctx).text, t);
  const g = createCorrector({ ctxTerms: ctx }).analyze(t);
  assert.deepEqual([...g.confirmed, ...g.ambiguous], []);
});

test("an English word next to it still turns an ordinary-looking word into English («بلد deoxygenated»), and an explicit dictionary alias still wins", () => {
  assert.ok(/blood\s+deoxygenated/.test(fix("الـ blood بلد deoxygenated وبعدين heart").text));
  assert.ok(fix("ده علم اناتومي كبير", ["Anatomy"]).text.includes("Anatomy"));
});

test("over the 13 000 most frequent Arabic words (chunks of twelve): before the gate the corrector put English words on 104 of them, after it on at most 1", () => {
  const words = ARCOMMON.split(" ").filter((w) => w.length >= 3), run = () => {
    const c = createCorrector({ ctxTerms: ["Anatomy", "Cells", "Calcium", "Blood", "Bone"] }); let n = 0;
    for (let i = 0; i < words.length; i += 12) { const r = c.analyze(words.slice(i, i + 12).join(" ")); n += r.confirmed.length + r.ambiguous.length; }
    return n;
  };
  setOrdinaryGate(false); const before = run(); setOrdinaryGate(true); const after = run();
  assert.ok(before >= 50, `without the gate: ${before}`);
  assert.ok(after <= 1, `with the gate: ${after}`);
});
