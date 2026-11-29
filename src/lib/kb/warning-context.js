/* ───────────── kb/warning-context.js · v3.84.6 ─────────────
   ROOT CAUSE (live break test on v3.84.5, TCA / amitriptyline overdose): the three correct TRAPS of the «التريكات» section («Procainamide trap», «Physostigmine trap», «Dialysis trap»)
   named a forbidden drug next to the word «TCA» and said so with «ممنوع / غلط / بيموت المريض». The antidote rule only looked for English negations and for a drug name near the subject,
   read each trap as «the antidote is procainamide», and replaced the WHOLE paragraph by «The antidote for tricyclic antidepressant is sodium bicarbonate.».
   A sentence that WARNS against something is the opposite of a claim that recommends it, so:
     1 · hasWarningContext(s)  a negation / warning / trap word in the sentence → the auto-corrector never rewrites it
     2 · clauses(s) / conflictClause()  when a long sentence does contain a real conflict, the fix goes on the offending CLAUSE only, never on the block
   Pure functions, no imports: the tests and kb/check.js share them. */

const AR = "\\u0621-\\u064A";
const DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
/* Arabic words need their own boundaries (JS \b is ASCII-only): «فخ» must not fire inside «فخذ» (thigh) */
const arWord = (alts) => `(?<![${AR}])(?:ال)?(?:${alts})(?:ة|ه|ان|ين)?(?![${AR}])`;
const WARN = new RegExp([
  arWord("ممنوع|يمنع|بيمنع|تمنع|تجنب|تجنبوا|يتجنب|غلط|غلطه|خطا|خطأ|خاطئ|خاطيء|فخ|فخاخ|محظور|مضاد استطباب|بيموت|هيموت|يموت|خطير|قاتل"),
  `(?<![${AR}])لا\\s+(?:ي|ت|ن)?(?:ستخدم|استخدم|ستعمل|عطي|عطى|عط|نصح|ُستخدم)`,
  `(?<![${AR}])(?:ما|مش)\\s+(?:ي|ت)?(?:تستخدمش|ستخدمش|تعطيش|عطيش)`,
  `(?<![${AR}])(?:ما|لا)\\s+(?:ي|ت)?(?:ينفعش|نفعش)`,
  "\\b(?:trap|traps|avoid(?:s|ed|ing)?|contraindicat\\w*|wrong(?:ly)?|incorrect(?:ly)?|mistake|pitfall|harmful|dangerous|fatal|deadly|lethal)\\b",
  "\\b(?:do(?:es)?\\s+not|don'?t|doesn'?t|should\\s+not|shouldn'?t|must\\s+not|mustn'?t|never|cannot|can'?t|not\\s+(?:be\\s+)?(?:used|given|recommended|indicated))\\b",
].join("|"), "iu");

/* ASCII-folded copy so «يُستخدم» / «تجنَّب» match the plain forms */
export const stripDiacritics = (s) => String(s == null ? "" : s).replace(DIACRITICS, "").replace(/[إأآ]/g, "ا");
const WARN_FOLDED = new RegExp(WARN.source.replace(/ُستخدم/g, "").replace(/خطأ/g, "خطا"), "iu");

export function hasWarningContext(sentence) {
  const s = stripDiacritics(sentence);
  return WARN_FOLDED.test(s) || WARN.test(String(sentence == null ? "" : sentence));
}

/* clause boundaries inside one long sentence: Arabic / Latin comma, semicolon, dash, line break */
export function clauses(sentence) {
  return String(sentence == null ? "" : sentence).split(/(?<=[،,;؛])\s+|\s+[-–—]\s+|\s*\n\s*/).map((x) => x.trim()).filter(Boolean);
}

/* a sentence this long (or with this many clauses) is a paragraph, not a claim: a correction may touch one clause, never all of it */
export const LONG_SENTENCE = 240;
export const isBlock = (sentence) => String(sentence || "").length > LONG_SENTENCE;

/* → { clause, index, rest } for the first clause where `test(clause)` is true and the clause itself carries no warning, else null */
export function conflictClause(sentence, test) {
  const cs = clauses(sentence);
  if (cs.length < 2) return null;
  for (let i = 0; i < cs.length; i++) {
    if (hasWarningContext(cs[i])) continue;
    if (test(cs[i])) return { clause: cs[i], index: i, clauses: cs };
  }
  return null;
}
/* the sentence with ONE clause replaced */
export const replaceClause = (found, replacement) => found.clauses.map((c, i) => (i === found.index ? replacement : c)).join(" ");
