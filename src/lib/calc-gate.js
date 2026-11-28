/* ───────────── lib/calc-gate.js · does this item REALLY involve a calculation? ─────────────
   The calculation checker (CALC line recomputation + the clinical calculation audit) and its «راجع الإجابة دي كويس» banner must run ONLY when
     (a) the question itself asks for a calculation, or
     (b) the reply contains an explicit numeric operation with a result («15 mg/kg × 70 kg = 1050 mg»).
   A standard dose quoted as a fact («give 1 mg over 1 minute», «infuse over 30 minutes») is NOT a calculation: nothing is computed, so nothing can be "wrong". */

/* the question asks the student to compute something */
const ASK_VERB = /\b(?:calculate|compute|calculation|work out|how (?:many|much) (?:ml|mL|milliliters?|mg|mcg|g|grams?|units?|tablets?|capsules?|drops?|gtt|liters?|l)\b|what (?:is|are|would be|should be) the (?:(?:correct|total|hourly|daily|maximum|initial|loading|maintenance) )?(?:dose|dosage|infusion rate|flow rate|drip rate|rate|volume|bmi|gfr|map|anion gap|osmolal(?:ity|ar)? gap|corrected (?:calcium|sodium|anion gap)|creatinine clearance|crcl|ibw|bsa)|how fast|(?:drops?|gtt)\s*(?:\/|per)\s*min|ml\s*\/\s*h(?:r|our)?\b.{0,40}\?|set the (?:pump|infusion|rate)|convert|titrat\w+ (?:to|rate))/i;
const ASK_AR = /(?:احسب|احسبي|حساب\s+(?:الجرعة|المعدل|السرعة|الكمية|الحجم)|كام\s+(?:مل|ملجم|ملغ|ميكروجرام|قرص|نقطة)|كم\s+(?:مل|ملجم|ملغ|ميكروجرام|قرص|نقطة)|معدل\s+(?:التنقيط|السريان|التسريب)|سرعة\s+(?:التنقيط|المحلول|الحقن))/;

/* an explicit equation: number op number … = result  (an «over», «for», «in» between a dose and a time is NOT an operator) */
const NUM = String.raw`-?\d[\d.,]*`;
const OP = String.raw`[×x*÷/+\-−–]`;
const EQUATION = new RegExp(String.raw`(?:^|[^\w.])\(?\s*${NUM}\s*[a-zA-Zµμ%/²³⁵]{0,10}\s*(?:${OP}\s*\(?\s*${NUM}\s*[a-zA-Zµμ%/²³⁵]{0,10}\s*\)?\s*)+(?:=|≈|⇒|=>|→)\s*${NUM}`);
const EQUATION_ASCII_DIGITS = (s) => String(s || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/٫/g, ".");

/* a DERIVED quantity reported with its number («AG = 129 mmol/L», «the anion gap is 129», «MAP 65»): the model computed it, so the computation can be checked.
   A dose quoted as a fact («1 mg over 1 minute») names no derived quantity and has no «name = number». */
const DERIVED = /\b(?:anion gap|AG|osmolal(?:ity|ar)? gap|OG|corrected (?:calcium|sodium|anion gap)|MAP|mean arterial pressure|SVR|PVR|BMI|BSA|IBW|GFR|eGFR|CrCl|creatinine clearance|Winter(?:'s|’s)?(?: formula)?|expected PaCO[2₂]|delta gap|A-?a gradient|infusion rate|drip rate|flow rate|cardiac output|stroke volume|fractional excretion|FeNa|R0)\b[^.\n;]{0,40}?(?:=|:|\bis\b|\bof\b|≈)?\s*-?\d/i;
const ASSIGNMENT = /(?:^|[;\n]\s*)[A-Za-z][A-Za-z0-9 ()₂₃⁺\-]{0,40}?\s*(?:=|≈)\s*-?\d/;
export const claimsDerivedValue = (text) => DERIVED.test(String(text || ""));
export const explicitArithmetic = (text) => EQUATION.test(EQUATION_ASCII_DIGITS(text));
export const questionAsksCalculation = (text) => ASK_VERB.test(String(text || "")) || ASK_AR.test(String(text || ""));

/* → true when the calculation checker may run. `question` = the stem (or its final directive), `type` = the solver's TYPE line, `calc` = the CALC line, `reply` = what the model wrote */
export function needsCalculation({ question = "", type = "", calc = "", reply = "" } = {}) {
  if (/\bcalc/i.test(String(type || ""))) return true;
  if (questionAsksCalculation(question)) return true;
  return explicitArithmetic(calc) || explicitArithmetic(reply) || ASSIGNMENT.test(String(calc || "")) || claimsDerivedValue(calc) || claimsDerivedValue(reply);
}
