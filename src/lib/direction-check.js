/* ───────────── lib/direction-check.js · v3.84.6 · the English line and the Arabic line must say the SAME DIRECTION ─────────────
   ROOT CAUSE (TCA / amitriptyline break test): «الإجابة الصح» wrote «sodium bicarbonate narrows the wide QRS complex» and, right under it, «ويوسع QRS complex»: the Arabic
   said the OPPOSITE of the English (sodium bicarbonate narrows a wide QRS). A reversed verb is the most dangerous kind of translation slip, and nothing compared the two sides.
   The critical direction pairs (English ↔ Arabic):
     narrows            ↔ يضيّق / تضييق         never يوسّع       |  widens              ↔ يوسّع / اتساع   never يضيّق
     lowers / decreases ↔ يخفض / يقلل / انخفاض  never يرفع / يزيد |  raises / increases  ↔ يرفع / يزيد / ارتفاع  never يخفض / يقلل
   Scope of one comparison = one «unit»: an English line and the Arabic line that follows it (or ONE line holding both languages). Only when both sides carry the SAME number of
   direction verbs, in the same axis, are they compared pairwise; a negated verb («لا يوسّع», «does not narrow») is skipped, and anything unclear stays untouched.
   The correction is quiet: the Arabic verb is swapped for the English one's direction (the English side is the term the exam uses), and a warning {en, ar, fixed} is returned.
   Pure functions, no imports. */

const DIA = "[\\u064B-\\u0652\\u0670\\u0640]*";
const AR = "\\u0621-\\u064A";
const strip = (s) => String(s == null ? "" : s).replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[إأآ]/g, "ا");

/* English: 3rd-person / -ing forms only («narrow» alone is mostly an adjective: «narrow QRS») */
const EN = [
  ["narrow", /\b(?:narrows|narrowing|narrowed)\b/gi, "width"],
  ["widen", /\b(?:widens|widening|widened)\b/gi, "width"],
  ["down", /\b(?:lowers|lowering|decreases|decreasing|reduces|reducing)\b/gi, "mag"],
  ["up", /\b(?:raises|raising|increases|increasing|elevates|elevating)\b/gi, "mag"],
];
/* Arabic (matched on the diacritic-free text): prefixes و ف ب ل + ي/ت, optional object suffix */
const P = `(?<![${AR}])(?:[وفل]|وب|فب|ب)?`, SUF = `(?:ه|ها|هم|ون|وا)?(?![${AR}])`;
const AR_DIR = {
  narrow: new RegExp(`${P}(?:[يت]ضيق|تضييق|ضيق(?=\\s+(?:ال)?QRS))${SUF}`, "g"),
  widen: new RegExp(`${P}(?:[يتن]وسع|[يتن]تسع|توسيع|توسع|اتساع)${SUF}`, "g"),
  down: new RegExp(`${P}(?:[يت]خفض|[يت]قلل|[يت]نقص|تخفيض|تقليل|انخفاض|خفض)${SUF}`, "g"),
  up: new RegExp(`${P}(?:[يت]رفع|[يت]زيد|[يت]زود|رفع|ارتفاع|زيادة)${SUF}`, "g"),
};
const AXIS = { narrow: "width", widen: "width", down: "mag", up: "mag" };
const OPP = { narrow: "widen", widen: "narrow", down: "up", up: "down" };
const NEG_AR = /(?:^|\s)(?:لا|مش|ما|ليس|مفيش)\s+(?:ال)?\S{0,12}$/;
const NEG_EN = /\b(?:not|never|no|doesn'?t|don'?t|cannot|can'?t|without)\s+(?:\w+\s+){0,2}$/i;

function enVerbs(text) {
  const out = [];
  for (const [dir, re, axis] of EN) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { if (!NEG_EN.test(text.slice(Math.max(0, m.index - 30), m.index))) out.push({ dir, axis, at: m.index }); } }
  return out.sort((a, b) => a.at - b.at);
}
function arVerbs(folded) {
  const out = [];
  for (const dir of Object.keys(AR_DIR)) { const re = AR_DIR[dir]; re.lastIndex = 0; let m; while ((m = re.exec(folded))) { if (!NEG_AR.test(folded.slice(Math.max(0, m.index - 20), m.index + 1).replace(/\S*$/, ""))) out.push({ dir, axis: AXIS[dir], at: m.index, len: m[0].length }); } }
  return out.sort((a, b) => a.at - b.at);
}

/* the Arabic word of a direction, in the shape of the wrong one it replaces (verb → verb, noun → noun) */
function opposite(folded, found, want) {
  const w = folded.slice(found.at, found.at + found.len);
  const m = new RegExp(`^(${"(?:[وفل]|وب|فب|ب)?"})(.*?)(ه|ها|هم|ون|وا)?$`).exec(w) || [];
  const pre = m[1] || "", suf = m[3] || "";
  const noun = /^(?:ا?تضييق|توسيع|اتساع|تخفيض|تقليل|انخفاض|خفض|رفع|ارتفاع|زيادة|توسع)/.test(w.slice(pre.length));
  const lead = /^(?:[وفل]|وب|فب|ب)?([يتن])/.exec(w); const p = lead ? lead[1] === "ن" ? "ي" : lead[1] : "ي";
  const verb = { narrow: `${p}ضيّق`, widen: `${p}وسّع`, down: `${p}خفض`, up: `${p}رفع` };
  const nounForm = { narrow: "تضييق", widen: "توسيع", down: "خفض", up: "رفع" };
  return pre + (noun ? nounForm[want] : verb[want]) + suf;
}

/* one unit (English text + its Arabic text) → [{ en, ar, fixed }] ; `arText` is returned corrected when `fix` */
export function compareUnit(enText, arText, { fix = true } = {}) {
  const folded = strip(arText);
  const e = enVerbs(String(enText || "")), a = arVerbs(folded);
  const warnings = [];
  if (!e.length || e.length !== a.length) return { text: arText, warnings };
  /* where each Arabic verb sits in the ORIGINAL text (diacritics shift offsets): rebuild by walking the folded→original map */
  const map = []; { const orig = String(arText); for (let i = 0; i < orig.length; i++) { if (strip(orig[i]) !== "" || /[ء-ي]/.test(orig[i])) { map.push(i); } } }
  let out = String(arText), shift = 0;
  for (let i = 0; i < e.length; i++) {
    if (e[i].axis !== a[i].axis || e[i].dir === a[i].dir) continue;
    const orig = String(arText);
    const start = map[a[i].at] === undefined ? a[i].at : map[a[i].at];
    const endIdx = a[i].at + a[i].len - 1;
    const end = (map[endIdx] === undefined ? endIdx : map[endIdx]) + 1;
    const bad = orig.slice(start, end);
    const good = opposite(folded, a[i], e[i].dir);
    warnings.push({ en: e[i].dir, ar: a[i].dir, bad, fixed: fix ? good : null });
    if (fix) { out = out.slice(0, start + shift) + good + out.slice(end + shift); shift += good.length - (end - start); }
  }
  return { text: out, warnings };
}

const hasAr = (s) => /[\u0621-\u064A]/.test(s), hasEn = (s) => /[A-Za-z]{3,}/.test(s);
/* a whole text: every line that holds both languages is its own unit; an English-only line pairs with the next non-empty Arabic-only line */
export function checkDirections(text, { fix = true } = {}) {
  const lines = String(text == null ? "" : text).split("\n");
  const warnings = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (hasAr(L) && hasEn(L)) {
      const r = compareUnit(L, L, { fix: false });                 // both languages on one line: the English words and the Arabic words are read from the same line
      if (r.warnings.length) { const f = compareUnit(L, L, { fix }); lines[i] = f.text; warnings.push(...f.warnings.map((w) => ({ ...w, line: i }))); }
      continue;
    }
    if (hasEn(L) && !hasAr(L)) {
      let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
      if (j < lines.length && hasAr(lines[j]) && !(hasEn(lines[j]) && enVerbs(lines[j]).length)) {
        const f = compareUnit(L, lines[j], { fix });
        if (f.warnings.length) { lines[j] = f.text; warnings.push(...f.warnings.map((w) => ({ ...w, line: j }))); }
      }
    }
  }
  return { text: lines.join("\n"), warnings, fixes: warnings.filter((w) => w.fixed).length };
}
