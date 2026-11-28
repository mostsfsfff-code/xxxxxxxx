/* ───────────── v3.84.2 · adaptive thinking level (deterministic, local, no request) ─────────────
   HARD FLOOR: the level is "medium" or "high", never "low" / "minimal" (see models.js). A phone test of a double-trap item (methemoglobinemia + a documented G6PD deficiency)
   answered in 0.9 s at "low": the model rushed to methylene blue and wrote a dangerous justification. "medium" costs about 3 s and stops that rush.
     medium  every ordinary question (the default)
     high    a clinical calculation · a select-all (SATA) item · a complex / multi-condition / safety-critical item · «أقوى تحليل» (deep mode)
   A regex, not a model call. `deep` keeps its old meaning (a clinical calculation: difficulty.js reads it); `high` is the broader reason to think hard. */

const STRONG = [
  /\bparkland\b/i, /\bholliday[\s-]*segar\b/i, /\banion\s+gap\b/i, /\bcorrected\s+(?:ca\b|calcium)/i, /\bosmolality\b/i, /\bosmolarity\b/i,
  /\bcerebral\s+perfusion\s+pressure\b/i, /\bCPP\b/, /\bmean\s+arterial\s+pressure\b.{0,60}\b(?:calculate|compute|determine)/i, /\b(?:calculate|compute)\b.{0,60}\b(?:MAP|mean\s+arterial)/i,
  /\bcreatinine\s+clearance\b/i, /\bcockcroft\b/i, /\bbody\s+surface\s+area\b/i, /\bBSA\b/, /\bdrip\s+rate\b/i, /\binfusion\s+rate\b/i, /\bflow\s+rate\b/i, /\bdrop\s+factor\b/i,
  /\bpercent(?:age)?\s+(?:of\s+)?(?:TBSA|total\s+body\s+surface)/i, /\bTBSA\b/, /\brule\s+of\s+nines\b/i,
];
const RATE_UNITS = [
  /\b(?:mL|ml)\s*\/\s*(?:hr|h|hour|min|minute)\b/i, /\bmL\s+per\s+(?:hour|minute)\b/i,
  /\b(?:mcg|µg|μg|mg|units?|mEq|mmol|g)\s*\/\s*kg(?:\s*\/\s*(?:min|hr|h|day|dose|minute|hour))?\b/i,
  /\b(?:mcg|µg|μg|mg|units?|mEq|g)\s*\/\s*(?:min|hr|h|minute|hour)\b/i,
  /\b(?:gtt|drops?)\s*\/\s*min\b/i, /\bdrops?\s+per\s+minute\b/i, /\bgtts?\b/i,
];
const ASK = /\b(?:calculate|compute|determine\s+the\s+(?:rate|dose|amount|volume)|how\s+(?:many|much)|what\s+(?:rate|dose|amount|volume)|set\s+the\s+(?:pump|rate)|program\s+the\s+pump|should\s+(?:the\s+nurse\s+)?(?:set|infuse|administer|program|give)|nearest\s+(?:tenth|whole|hundredth)|round(?:ed)?\s+to|per\s+(?:hour|minute|day|kg|dose)|mL\s+per|mg\s+per|units\s+per)\b|(?:احسب|كم\s+(?:مل|ملي|جرعة|معدل)|معدل\s+(?:التنقيط|الضخ|التسريب))/i;
const WEIGHT = /\b\d+(?:[.,]\d+)?\s*(?:lbs?|pounds?|kg|kilograms?)\b/i;
const BIGNUMS = /\d[\d,]*(?:\.\d+)?\s*(?:mL|ml|units?|mg|mcg|g|mEq|L)\b/gi;

/* select-all-that-apply items: every option is judged on its own, one slip costs the item */
const SATA = [
  /\bselect\s+all\b/i, /\bchoose\s+all\b/i, /\ball\s+that\s+apply\b/i, /\bSATA\b/, /\bselect\s+(?:\d+|two|three|four|five)\b/i, /\bchoose\s+(?:\d+|two|three|four|five)\b/i,
  /\bwhich\s+(?:\w+\s+){0,4}(?:are|is)\s+correct\b.{0,40}\bselect\b/i, /اختر\s+كل|اختار\s+كل|حدد\s+كل|اختر\s+(?:اثنين|ثلاث|أربع|\d)/,
];
/* safety-critical context: a patient factor that CHANGES the usual answer (a contraindication, an allergy, an enzyme deficiency, pregnancy, an antidote / toxicity item) */
const SAFETY = [
  /\bG6PD\b/i, /\bcontraindicat/i, /\ballerg(?:y|ic)\b/i, /\banaphyla/i, /\bpregnan/i, /\bbreast-?feeding|lactating\b/i, /\bMAOI\b/, /\bantidote\b/i, /\b(?:toxicity|overdose|poisoning|intoxication)\b/i,
  /\bdrug\s+(?:–|-)?\s*(?:drug\s+)?interaction/i, /\bblack\s*box\b/i, /\bdeficiency\s+(?:of|in)\s+\w+/i, /\b(?:hemolysis|hemolytic|methemoglobin)/i, /\bQT\s+prolong/i,
  /حساسية\s+من|موانع\s+الاستخدام|مضاد\s+استطباب|حامل|رضاعة|نقص\s+(?:إنزيم|انزيم)|ترياق|تسمم|جرعة\s+زائدة/,
];
/* patient / situation factors: two or more in one item = a multi-condition case */
const FACTORS = [
  /\b(?:renal|kidney|hepatic|liver)\s+(?:failure|impairment|insufficiency|disease)\b/i, /\bCKD\b|\bdialysis\b|\bcirrhosis\b/i, /\bheart\s+failure\b|\bCHF\b|\bmyocardial\b/i, /\bCOPD\b|\basthma\b/i,
  /\bdiabet|\bDKA\b|\bhypoglyc/i, /\bhypertens|\bhypotens/i, /\banticoagula|\bwarfarin|\bheparin\b|\bantiplatelet/i, /\bimmunocompromised|\bchemotherapy|\bneutropeni/i,
  /\b(?:newborn|neonate|infant|toddler|pediatric|elderly|older\s+adult)\b/i, /\bsepsis\b|\bshock\b|\bARDS\b|\brespiratory\s+failure\b/i, /\bseizure|\bstroke\b|\bhead\s+injury\b/i,
  /\b(?:also|history\s+of|has\s+a\s+history|currently\s+(?:taking|on)|takes|taking)\b/i,
  /فشل\s+(?:كلوي|كبدي|قلب)|سكر|ضغط|سيولة|أطفال|مسن/,
];
const NEGATED = /\b(?:EXCEPT|NOT|LEAST|INCORRECT|FALSE|AVOID|UNSAFE)\b/;       // the question asks for the wrong one: easy to slip
const LONG_STEM = 900;

export function needsDeepThinking(text) {
  const t = String(text || "");
  const reasons = [];
  if (!t.trim()) return { deep: false, high: false, level: "medium", reasons };
  for (const re of STRONG) if (re.test(t)) { reasons.push(`keyword:${re.source.slice(0, 24)}`); break; }
  const rate = RATE_UNITS.some((re) => re.test(t)), ask = ASK.test(t), weight = WEIGHT.test(t);
  if (rate && ask) reasons.push("rate/dose unit + a numeric ask");
  if (weight && ask && rate) reasons.push("weight + dose/rate ask");
  else if (weight && ask && /\b(?:dose|dosage|mg|mcg|units?|mL|ml|rate)\b/i.test(t) && (t.match(BIGNUMS) || []).length >= 2) reasons.push("weight + quantities + numeric ask");
  const deep = reasons.length > 0;                                             // a clinical calculation
  const why = [];
  if (deep) why.push("calculation");
  if (SATA.some((re) => re.test(t))) why.push("select-all");
  const safety = SAFETY.find((re) => re.test(t)); if (safety) why.push(`safety:${safety.source.slice(0, 20)}`);
  const factors = FACTORS.filter((re) => re.test(t)).length; if (factors >= 2) why.push(`multi-condition:${factors}`);
  if (NEGATED.test(t) && (factors >= 1 || t.length > 500)) why.push("negated question in a case");
  if (t.length > LONG_STEM) why.push("long case");
  if (((t.match(BIGNUMS) || []).length) >= 4) why.push("many measurements");
  const high = why.length > 0;
  return { deep, high, level: high ? "high" : "medium", reasons: [...reasons, ...why.filter((w) => w !== "calculation")] };
}

/* the level for one analysis: «أقوى تحليل» (deep mode) always thinks at "high"; otherwise "high" for the reasons above and "medium" for everything else */
export function levelFor(text, { deepMode = false } = {}) {
  const r = needsDeepThinking(text);
  if (deepMode) return { ...r, high: true, level: "high" };
  return r;
}
