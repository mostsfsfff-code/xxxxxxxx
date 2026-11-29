/* ───────────── lib/solvecheck.js · is the AI's own answer to a question trustworthy? (v3.43 · Part B) ─────────────
   Part B has NO reference: the model is the only author. So nothing here "asks again". Everything is read from the ONE solve request that already exists:
     B2  free confidence from the ANSWER tokens (logprobs): top-1 probability and margin, renormalised over the valid option letters; tiers HIGH / MEDIUM / LOW
     B3  format + logic checks in code (answer letters exist, ✅ set = ANSWER, "select N", every part answered, polarity, answer shape of the exam item type)
     B4  KB checks on the option verdicts + CALC recomputed in code (units, conversions, rounding)
     B5  DATA: what the model read from the image, shown to the student; low-probability digits / units raise "check this"
     B6  honest display model (banner, runner-up, per-option confidence only where the exam penalises wrong picks)
   Tier thresholds come from calibration.js (tuned per profile on its golden set). A profile with NO calibrated golden set is capped at MEDIUM. */
import { norm } from "./accuracy.js";
import { profileKey, examOf, penalizesWrongPicks } from "./profile.js";
import { CAL, DEFAULT_THRESHOLDS } from "./calibration.js";
import { rangeInfo, rangeContradiction, patientOf, describeRange } from "./kb/ranges.js";
import { auditClinicalCalculations, maskOptionsWhenCalculationConflicts, isBlockingConflict, GENERIC_CALCULATION_CONFLICT_AR, FORMULA_WITHHELD_AR, INPUTS_UNCONFIRMED_AR, calcConflictAr } from "./clinical-calculations.js";
import { debugLog, studentSafeLine } from "./debuglog.js";
import { evalExpr } from "./arith.js";
import { needsCalculation } from "./calc-gate.js";

export const TIERS = ["LOW", "MEDIUM", "HIGH"];
const tierMin = (a, b) => TIERS[Math.min(TIERS.indexOf(a), TIERS.indexOf(b))];
const tierDown = (t) => TIERS[Math.max(0, TIERS.indexOf(t) - 1)];

/* ── parse the brief ── */
const LETTER = /\b([A-H])\b/g;
export const PREMISE_MAX_WORDS = 24;      // hard cut for display; the prompt asks for ≤ 20 words (≈ 26 tokens of output): 1-2 short clauses, written BEFORE the answer
export function parseBrief(raw) {
  const t = String(raw || "").replace(/\r/g, "").replace(/```[a-z]*\n?|```/gi, "");
  const get = (name) => { const m = new RegExp(`^\\s*${name}\\s*:\\s*(.*)$`, "im").exec(t); return m ? m[1].trim() : ""; };
  // ANSWER can span several lines for Next-Gen items (one per blank / row / part): everything up to the next KEY:
  const am = /^\s*ANSWER\s*:\s*([\s\S]*?)(?=^\s*(?:PREMISE|TYPE|KEYWORD|CONCEPTS|DATA|OPTIONS|CALC|CONFIDENCE|RATIONALE)\s*:|$(?![\s\S]))/im.exec(t);
  const premiseRaw = get("PREMISE");
  const premiseWords = premiseRaw.split(/\s+/).filter(Boolean);
  const premise = premiseWords.slice(0, PREMISE_MAX_WORDS).join(" ");
  const premiseFirst = !!premiseRaw && t.search(/^\s*PREMISE\s*:/im) < t.search(/^\s*ANSWER\s*:/im);
  const answerRaw = am ? am[1].trim() : "";
  const answerLines = answerRaw.split("\n").map((l) => l.trim()).filter(Boolean);
  const letters = [...new Set([...(answerLines.length ? answerLines[0] : "").matchAll(LETTER)].map((m) => m[1]))];
  const options = [];
  const om = /^\s*OPTIONS\s*:\s*$([\s\S]*?)(?=^\s*(?:RATIONALE|CALC|CONFIDENCE)\s*:|$(?![\s\S]))/im.exec(t);
  if (om) for (const l of om[1].split("\n")) {
    const m = /^\s*([A-H])\s*[).:]\s*(✅|❌|✔|✓|✗|✘)?\s*(.*)$/.exec(l);
    if (m) options.push({ letter: m[1], mark: /✅|✔|✓/.test(m[2] || "") ? "yes" : m[2] ? "no" : "?", why: m[3].trim() });
  }
  const conf = get("CONFIDENCE");
  return {
    premise, premiseLong: premiseWords.length > 20, premiseFirst, answerRaw, answerLines, letters, type: get("TYPE"), keyword: get("KEYWORD"), concepts: get("CONCEPTS"), data: get("DATA"), calc: get("CALC"), options,
    confidence: /^(high|medium|low)/i.test(conf) ? conf.match(/^(high|medium|low)/i)[1].toLowerCase() : "", confidenceReason: conf.replace(/^(high|medium|low)\W*/i, "").trim(),
  };
}

/* Detect structured exam formats only when the source, solver type, or real option list supports it. */
function sourceHasAnswerOptions(source = "") {
  const labels = [...String(source || "").matchAll(/^\s*([A-H])\s*[).:]\s+\S/gim)].map((m) => m[1].toUpperCase());
  return new Set(labels).size >= 2;
}

export function itemFormat(type, stem, hasOptions = false, profile) {
  const typeText = String(type || "").toLowerCase();
  const source = String(stem || "");
  const t = `${typeText} ${source}`.toLowerCase();
  if (/\b(?:sata|select all|all that apply|multiple response)\b/.test(t)) return "sata";
  if (/matrix/.test(t)) return "matrix";
  if (/bow[- ]?tie/.test(t)) return "bowtie";
  if (/cloze|drop[- ]?down/.test(t)) return "cloze";
  if (/highlight/.test(t)) return "highlight";
  if (/drag/.test(t)) return "dragdrop";
  if (/order|rank|sequence/.test(typeText)) return "ordered";

  // The source itself takes precedence over a broad label such as "priority".
  // In particular, "NOT a multiple-choice examination" is an explicit open-task
  // statement, not evidence that the source contains answer choices.
  const sourceOptions = sourceHasAnswerOptions(source);
  const explicitOpen = /\b(?:open[- ]ended|open question|open case|clinical reasoning|case analysis|essay|free response)\b/i.test(typeText)
    || (!sourceOptions && /\b(?:open[- ]ended|open clinical|open case|clinical reasoning|free response)\b/i.test(source));
  if (explicitOpen && !sourceOptions) return "open";

  const positiveChoiceCue = /\b(?:multiple[- ]choice|single[- ]best[- ]answer|single[- ]answer|MCQ|SBA|which of the following|choose one|select one|pick one|most appropriate option)\b/i.test(source);
  const negatedChoiceCue = /\b(?:not|is not|isn't|never|rather than|not intended as|not designed as)\s+(?:an?\s+)?(?:multiple[- ]choice|single[- ]best[- ]answer|single[- ]answer|MCQ|SBA)\b/i.test(source);
  if (sourceOptions || (hasOptions && !explicitOpen) || (positiveChoiceCue && !negatedChoiceCue) || /\b(?:mcq|multiple[- ]choice|single[- ]best[- ]answer|single[- ]answer|sba)\b/.test(typeText)) return "mcq";
  // Preserve the exam module's default only for an explicitly selected exam profile.
  if (examOf(profile)) return "mcq";
  return "open";
}

function finalQuestionDirective(stem = "") {
  const lines = String(stem || "").replace(/\r/g, "").split("\n").map((x) => x.trim()).filter(Boolean);
  // A negative keyword counts only when it belongs to an actual question directive,
  // not to general safety instructions such as "Do NOT invent missing data".
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes("?") && lines[i].length <= 700) return lines[i];
    if (/^(?:please\s+)?(?:select|choose|pick)\s+(?:\d+|one|two|three|four|five|six)\b/i.test(lines[i])) return lines[i];
  }
  return "";
}

/* ── B3 · format and logic checks (zero tokens) ── */
const NEG_STEM = /\b(?:EXCEPT|NOT|LEAST|further teaching|needs? further|requires? follow[- ]?up|incorrect|false|unsafe)\b/i;
const NEG_BRIEF = /\b(?:negative|EXCEPT|NOT|LEAST|further teaching|incorrect|false|wrong statement)\b/i;
const NUMWORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function formatChecks(b, { stem = "", profile } = {}) {
  const flags = [];
  const add = (code, msg) => flags.push({ code, msg });
  const fmt = itemFormat(b.type, stem, (b.options || []).length > 0, profile);
  const ex = examOf(profile);
  const directive = finalQuestionDirective(stem);
  if (!b.answerRaw) { add("no-answer", "no ANSWER line"); return flags; }
  // Ignore model-invented OPTIONS for an open task; only the original source can establish choices.
  if (fmt === "open") return flags;
  const optLetters = b.options.map((o) => o.letter);
  const multiPart = b.answerLines.length > 1 && !/^[A-H](?:\s*[,&]\s*[A-H])*\.?$/.test(b.answerLines[0]);
  // answer letters exist among the options
  if (optLetters.length && !multiPart) for (const l of b.letters) if (!optLetters.includes(l)) add("letter-missing", `ANSWER names ${l}, which is not an option`);
  // options marked ✅ equal ANSWER (single-part items)
  if (optLetters.length && !multiPart && b.letters.length) {
    const yes = b.options.filter((o) => o.mark === "yes").map((o) => o.letter).sort().join(",");
    const ans = [...b.letters].sort().join(",");
    if (yes !== ans) add("marks-mismatch", `options marked ✅ (${yes || "none"}) differ from ANSWER (${ans})`);
  }
  // an option verdict that contradicts itself
  const seen = new Map();
  for (const o of b.options) { if (seen.has(o.letter) && seen.get(o.letter) !== o.mark) add("option-contradiction", `option ${o.letter} judged both ways`); seen.set(o.letter, o.mark); }
  // "select N" must match the number of answers in the actual question directive,
  // never a generic instruction elsewhere in a long case.
  const sel = /\b(?:select|choose|pick)\s+(\d+|one|two|three|four|five|six)\b(?!\s+of\s+the\s+following\s+(?:is|are)\s+correct)/i.exec(directive);
  if (sel && !multiPart) {
    const n = /^\d+$/.test(sel[1]) ? parseInt(sel[1], 10) : NUMWORD[sel[1].toLowerCase()];
    if (n && b.letters.length !== n) add("select-count", `the stem says select ${n}, ANSWER has ${b.letters.length}`);
  }
  if (fmt === "sata" && !multiPart && b.letters.length === 0) add("sata-empty", "select-all item with no answer");
  // every blank / row / part answered
  if (["cloze", "matrix", "bowtie", "dragdrop", "highlight"].includes(fmt) && b.answerLines.length < 2 && !/,|;/.test(b.answerRaw)) add("parts-missing", `a ${fmt} item needs one answer per blank, row or part`);
  // polarity
  const stemNeg = !!directive && NEG_STEM.test(directive), briefNeg = NEG_BRIEF.test(`${b.keyword} ${b.type}`);
  if (directive && stemNeg !== briefNeg && (stemNeg || /EXCEPT|NOT|LEAST/i.test(b.keyword))) add("polarity", stemNeg ? "the actual question directive has negative polarity but the analysis does not" : "the analysis assumes negative polarity not present in the question directive");
  if (ex && ex.negativeKeywords && directive) for (const k of ex.negativeKeywords) if (new RegExp(`\\b${k}\\b`, k === k.toUpperCase() ? "" : "i").test(directive) && !briefNeg) { add("polarity", `"${k}" in the question directive`); break; }
  // answer shape vs the profile's exam item types
  if (ex && fmt !== "open" && !ex.itemFormats.includes(fmt)) add("shape", `item type "${fmt}" is not in the ${ex.label} module`);
  if (fmt === "mcq" && b.letters.length > 1 && !multiPart) add("shape", "a single-answer item has several answers");
  return flags;
}

/* ── B4 · CALC recomputed in code ── */
const CONV = { // [from, to, factor]  value_to = value_from × factor
  "mg>g": 0.001, "g>mg": 1000, "mcg>mg": 0.001, "mg>mcg": 1000, "µg>mg": 0.001, "mg>µg": 1000, "g>kg": 0.001, "kg>g": 1000, "kg>lb": 2.20462, "lb>kg": 0.453592,
  "l>ml": 1000, "ml>l": 0.001, "h>min": 60, "min>h": 1 / 60, "min>s": 60, "s>min": 1 / 60, "cm>mm": 10, "mm>cm": 0.1, "m>cm": 100, "cm>m": 0.01, "in>cm": 2.54, "cm>in": 1 / 2.54,
  "mmol>mol": 0.001, "mol>mmol": 1000, "dl>ml": 100, "ml>dl": 0.01, "gtt>ml": null,
};
const UNIT_RX = "mcg|µg|μg|mg|kg|g|lb|ml|mL|dl|dL|l|L|h|hr|hrs|min|s|cm|mm|m|in|mmol|mol|gtt";
const normUnit = (u) => String(u || "").toLowerCase().replace("μ", "µ").replace(/^hrs?$/, "h");

/* evaluate "15 mg/kg × 70 kg ÷ 3" → number. v3.67: the implementation now lives in arith.js (shared with the clinical verifier). */
export { evalExpr };
const decimalsOf = (x) => { const m = /\.(\d+)/.exec(String(x)); return m ? m[1].length : 0; };

/* → { ok, steps:[{text, ok, why}], final: number|null } ;  CALC: <step>; <step> => <final>   a step is  "expression = result unit"  or  "N unitA = M unitB" */
export function checkCalc(calc, { yesWhy = "" } = {}) {
  const out = { ok: true, steps: [], final: null };
  if (!calc) return out;
  const parts = String(calc).split(/\s*(?:;|⇒|=>)\s*/).map((x) => x.trim()).filter(Boolean);
  for (const p of parts) {
    const sides = p.split("=").map((x) => x.trim()).filter(Boolean);
    if (sides.length < 2) { const v = evalExpr(p); if (v != null && /[\d]/.test(p) && parts[parts.length - 1] === p) out.final = v; continue; }
    const rhsTxt = sides[sides.length - 1];
    const rn = /(-?\d+(?:[.,]\d+)?)/.exec(rhsTxt);
    if (!rn) continue;
    const rhs = parseFloat(rn[1].replace(",", "."));
    const step = { text: p, ok: true, why: "" };
    // a pure unit conversion  "500 mg = 0.5 g"
    const a = new RegExp(`^(-?\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RX})\\s*$`, "i").exec(sides[0]);
    const b2 = new RegExp(`^(-?\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RX})\\b`, "i").exec(rhsTxt);
    if (sides.length === 2 && a && b2 && normUnit(a[2]) !== normUnit(b2[2])) {
      const f = CONV[`${normUnit(a[2])}>${normUnit(b2[2])}`];
      if (f == null) { step.ok = false; step.why = `unknown conversion ${a[2]} → ${b2[2]}`; }
      else { const want = parseFloat(a[1].replace(",", ".")) * f; if (Math.abs(want - rhs) > Math.max(1e-9, Math.abs(want) * 0.005)) { step.ok = false; step.why = `${a[1]} ${a[2]} = ${Math.round(want * 1e6) / 1e6} ${b2[2]}, not ${rhs}`; } }
    } else {
      const lhs = evalExpr(sides[0]);
      if (lhs == null) { step.why = "not an arithmetic step"; }
      else {
        const d = decimalsOf(rn[1]);
        const rounded = Math.round(lhs * 10 ** d) / 10 ** d;
        const tol = Math.max(1e-9, Math.abs(lhs) * 0.005);
        if (Math.abs(lhs - rhs) > tol && Math.abs(rounded - rhs) > 1e-9) { step.ok = false; step.why = `${sides[0]} = ${Math.round(lhs * 1e6) / 1e6}, not ${rhs}`; }
      }
    }
    if (!step.ok) out.ok = false;
    out.steps.push(step);
    out.final = rhs;
  }
  // the final value must appear in the ✅ option's text (when that text carries a number)
  if (out.final != null && yesWhy) {
    const nums = [...yesWhy.matchAll(/-?\d+(?:[.,]\d+)?/g)].map((m) => parseFloat(m[0].replace(",", ".")));
    if (nums.length && !nums.some((n) => Math.abs(n - out.final) <= Math.max(1e-9, Math.abs(out.final) * 0.01))) { out.ok = false; out.steps.push({ text: "final value", ok: false, why: `CALC ends at ${out.final} but the ✅ option says ${nums.join(" / ")}` }); }
  }
  return out;
}

/* ── B2 · confidence from the answer tokens ── */
const lp = (x) => (typeof x === "number" ? Math.exp(x) : 0);
/* logprobsResult → { chosen:[{token, p}], top:[[{token,p}]] } */
export function normLogprobs(r) {
  if (!r) return null;
  const chosen = (r.chosenCandidates || []).map((c) => ({ token: c.token, p: lp(c.logProbability) }));
  const top = (r.topCandidates || []).map((t) => (t.candidates || []).map((c) => ({ token: c.token, p: lp(c.logProbability) })));
  return chosen.length ? { chosen, top } : null;
}

/* the tokens of the "ANSWER:" line → the position of every option letter that was chosen */
export function answerPositions(L) {
  if (!L) return [];
  let acc = "", start = -1;
  for (let i = 0; i < L.chosen.length; i++) {
    acc += L.chosen[i].token;
    if (start < 0 && /(?:^|\n)\s*ANSWER\s*:\s*$/i.test(acc)) { start = i + 1; break; }
  }
  if (start < 0) return [];
  const pos = [];
  for (let i = start; i < L.chosen.length; i++) {
    const tk = L.chosen[i].token;
    if (/\n/.test(tk) && pos.length) break;
    const m = /^\s*([A-H])\s*$/.exec(tk);
    if (m) pos.push({ i, letter: m[1] });
    if (pos.length >= 8) break;
  }
  return pos;
}

/* → { p1, margin, runnerUp, per:[{letter, p}], missed:[{letter,p}], digitsLow } renormalised over the valid option letters */
export function answerConfidence(L, validLetters) {
  const pos = answerPositions(L);
  if (!pos.length) return null;
  const valid = new Set(validLetters && validLetters.length ? validLetters : "ABCDEFGH".split(""));
  const per = [];
  let runnerUp = null, p1 = null, margin = null;
  pos.forEach((ps, k) => {
    const alts = (L.top[ps.i] || []).map((c) => ({ letter: (/^\s*([A-H])\s*$/.exec(c.token) || [])[1], p: c.p })).filter((c) => c.letter && valid.has(c.letter));
    if (!alts.some((a) => a.letter === ps.letter)) alts.push({ letter: ps.letter, p: L.chosen[ps.i].p });
    const sum = alts.reduce((a, c) => a + c.p, 0) || 1;
    const sorted = alts.map((c) => ({ letter: c.letter, p: c.p / sum })).sort((a, b) => b.p - a.p);
    const mine = sorted.find((c) => c.letter === ps.letter);
    per.push({ letter: ps.letter, p: mine ? mine.p : 0 });
    if (k === 0) { p1 = sorted[0].p; margin = sorted.length > 1 ? sorted[0].p - sorted[1].p : sorted[0].p; runnerUp = sorted.find((c) => c.letter !== ps.letter) || null; if (runnerUp && sorted[0].letter !== ps.letter) runnerUp = sorted[0]; }
  });
  // option letters that were NOT chosen but carried real probability at some answer position (a select-all item may be missing them)
  const chosenSet = new Set(per.map((x) => x.letter));
  const missed = [];
  for (const ps of pos) for (const c of L.top[ps.i] || []) { const l = (/^\s*([A-H])\s*$/.exec(c.token) || [])[1]; if (l && valid.has(l) && !chosenSet.has(l) && c.p >= 0.15 && !missed.some((m) => m.letter === l)) missed.push({ letter: l, p: c.p }); }
  return { p1: p1 == null ? per[0].p : p1, margin: margin == null ? 1 : margin, runnerUp: runnerUp && runnerUp.letter !== (per[0] && per[0].letter) ? runnerUp : runnerUp, per, missed };
}

/* the digits and unit tokens inside the DATA line: any with a low probability → "check this" */
export function dataDoubts(L, minP = 0.7) {
  if (!L) return [];
  let acc = "", from = -1, to = L.chosen.length;
  for (let i = 0; i < L.chosen.length; i++) {
    acc += L.chosen[i].token;
    if (from < 0 && /(?:^|\n)\s*DATA\s*:\s*$/i.test(acc)) from = i + 1;
    else if (from >= 0 && /\n/.test(L.chosen[i].token)) { to = i; break; }
  }
  if (from < 0) return [];
  const out = [];
  for (let i = from; i < to; i++) {
    const c = L.chosen[i];
    if (/\d|mg|mmol|mEq|g\/dL|mmHg|°|%/.test(c.token) && c.p < minP) out.push({ token: c.token.trim(), p: Math.round(c.p * 100) / 100 });
  }
  return out;
}

/* the thresholds of this profile (calibration.js) */
export const thresholdsFor = (profile) => { const k = profileKey(profile || {}); const c = CAL[k] || CAL[(profile && profile.discipline) || ""] || null; return c ? { ...DEFAULT_THRESHOLDS, ...c.thresholds, calibrated: !!c.calibrated, n: c.n || 0, highErr: c.highErr } : { ...DEFAULT_THRESHOLDS, calibrated: false, n: 0 }; };

/* ── the one function: raw brief + logprobs + stem + profile → the assessment ── */
export function assessSolve({ raw, logprobs, stem = "", profile, kbFlags = [], sourceDataText = "", sourceIsDirectText = false } = {}) {
  const b = parseBrief(raw);
  const th = thresholdsFor(profile);
  const L = normLogprobs(logprobs);
  const flags = [...formatChecks(b, { stem, profile })];
  const reasons = [];
  const concerns = [];                                       // v3.45: the CONCRETE risks only (what a student may be told); `issues` stays the fuller internal list
  const issues = [];                                         // audit fix #1: SPECIFIC problems with THIS answer (the only things that justify a MEDIUM banner); bookkeeping reasons (uncalibrated, no logprobs, premise order) never go here
  const sourceOptions = sourceHasAnswerOptions(stem);
  const fmt = itemFormat(b.type, stem, sourceOptions, profile);
  const usableOptions = fmt === "open" ? [] : b.options;

  // B5 · what the model read from the image: KB range check of every lab in DATA, with the patient's sex / age from DATA + stem
  const dataFlags = [];
  if (b.data) {
    const patient = patientOf(`${stem}\n${b.data}`);
    for (const part of b.data.split(/[;\n]|,(?=\s*[A-Za-z\u0621-\u064A])/)) {
      const info = rangeInfo(part, patient, profile);
      if (!info) continue;
      dataFlags.push({ text: part.trim(), analyte: info.analyte, status: info.noStratum ? "no-range" : [...info.statuses].join("/"), range: info.noStratum ? "" : describeRange(info) });
    }
    // an option verdict that calls a lab normal / abnormal against the code's reading
    for (const o of usableOptions) {
      const rc = rangeContradiction(o.why, patient, profile);
      if (rc) flags.push({ code: "kb-range", msg: `option ${o.letter}: ${rc.text}` });
    }
  }
  for (const f of kbFlags) flags.push(f);

  // B4 · CALC
  const yes = usableOptions.find((o) => o.mark === "yes");
  // A numerical CALC result may only be compared with a selected answer when the
  // original source contains real answer options. Open cases have no "✅ option".
  // v3.84.3 · the calculation checker runs only for an item that really involves a calculation (the question asks for one, or the reply shows an explicit equation):
  // a standard dose quoted as a fact («X mg over Y minutes») is not a calculation and must never raise «راجع الإجابة دي كويس».
  const calcNeeded = needsCalculation({ question: `${finalQuestionDirective(stem)}\n${stem}`, type: b.type, calc: b.calc, reply: [b.answerRaw, ...usableOptions.map((o) => o.why)].join("\n") });
  const calc = b.calc && calcNeeded ? checkCalc(b.calc, { yesWhy: sourceOptions && fmt !== "open" && yes ? yes.why : "" }) : null;
  if (calc && !calc.ok) flags.push({ code: "calc", msg: calc.steps.filter((s) => !s.ok).map((s) => s.why).join("; ") });
  const clinicalCalculationAudit = auditClinicalCalculations({
    dataText: b.data,
    secondaryDataText: sourceDataText,
    authorityDataText: sourceDataText,
    sourceText: stem,
    modelDataText: b.data,
    requireAuthorityInputs: true,
    narrative: b.calc || "",
    answerText: yes ? `${yes.letter}) ${yes.why}` : b.answerRaw || "",
    calcText: b.calc || "",
    contextText: `${stem} ${b.type} ${b.keyword} ${b.concepts}`,
    optionText: yes ? `${yes.letter}) ${yes.why}` : "",
    requiresCalculation: calcNeeded,
    sourceIsDirectText,   // v3.84.4 · direct text: the cleaned stem is itself enough to confirm the calculation inputs
  });
  for (const c of clinicalCalculationAudit.conflicts) {
    if (!isBlockingConflict(c)) {
      // v3.84.4 GRACEFUL DEGRADATION: a formula withheld / an input that could not be confirmed is a calm note, never a flag, never LOW, never a cleared answer.
      // The English diagnostic goes to the debug log; the student gets one short Arabic line (a purely informational difference is not shown at all).
      debugLog("calc-advisory", `${c.code}: ${c.message}`);
      issues.push(c.message);
      if (c.severity === "low") continue;
      if (!concerns.some((x) => x.code === "formula-inputs-unconfirmed")) concerns.push({ code: "formula-inputs-unconfirmed", en: "some calculation inputs could not be fully confirmed from the question: double-check the numbers", ar: c.impact === "advisory" ? INPUTS_UNCONFIRMED_AR : FORMULA_WITHHELD_AR });
      continue;
    }
    flags.push({ code: "clinical-calculation", msg: c.message });
    issues.push(c.message);
    concerns.push({ code: c.code, en: c.message, ar: calcConflictAr(c) });
  }
  if (/\b(?:calculat|dose|dosage|mL\/h|drip|rate|conversion)\w*/i.test(`${b.type} ${stem}`) && !b.calc) { reasons.push("a calculation item without a CALC line"); issues.push("a calculation item without a CALC line"); }   // bookkeeping: internal only

  // B2 · confidence
  const conf = L ? answerConfidence(L, usableOptions.map((o) => o.letter)) : null;
  const doubts = dataDoubts(L);
  let tier;
  if (conf) {
    tier = conf.p1 >= th.high && conf.margin >= th.margin ? "HIGH" : conf.p1 >= th.medium ? "MEDIUM" : "LOW";
    if (b.confidence === "low") tier = tierDown(tier);                                    // the verbalised line is only a tie-breaker / a brake
    else if (Math.abs(conf.p1 - th.high) < 0.03 && b.confidence === "high" && tier === "MEDIUM") tier = "HIGH";
    // the MEASURED tier (before any cap below): a real probability that is not high is a concrete reason to warn; the caps are not
    const pct = Math.round(conf.p1 * 100);
    if (tier === "LOW") issues.push(`the model's probability for this answer is low (${pct}%)`);
    else if (tier === "MEDIUM") issues.push(`the model's probability for this answer is moderate, not high (${pct}%)`);
    if (tier === "LOW") concerns.push({ code: "low-probability", en: "the AI's own measured confidence in this answer is low", ar: "ثقة الـ AI في الإجابة دي ضعيفة" });
    if (fmt === "sata" && conf.missed.length) { issues.push(`option ${conf.missed.map((m) => m.letter).join(", ")} may also be correct`); concerns.push({ code: "sata-missed", en: `option ${conf.missed.map((m) => m.letter).join(", ")} may also be correct`, ar: `ممكن الاختيار ${conf.missed.map((m) => m.letter).join("، ")} كمان يكون صح` }); }
  } else {
    tier = b.confidence === "low" ? "LOW" : "MEDIUM";                                      // no logprobs: code checks + the verbalised line, capped at MEDIUM
    reasons.push("answer probabilities were not available");
  }
  if (!th.calibrated) { tier = tierMin(tier, "MEDIUM"); reasons.push("not calibrated for this subject"); }
  // the model must reason BEFORE it commits: no premise, or a premise written after the answer, is not the reasoning order this analysis was designed for
  if (b.answerRaw && (!b.premise || !b.premiseFirst)) { tier = tierMin(tier, "MEDIUM"); reasons.push(!b.premise ? "no clinical premise before the answer" : "the premise came after the answer"); }
  if (!b.answerRaw) tier = "LOW";
  if (flags.length) tier = "LOW";
  if (/blur|crop|cut off|unreadable|illegible|ambiguous|missing information|can.?t read/i.test(b.confidenceReason)) { tier = "LOW"; reasons.push(b.confidenceReason); issues.push(b.confidenceReason); concerns.push({ code: "unreadable", en: "part of the question may not have been read correctly from the image", ar: "ممكن جزء من السؤال اتقرا غلط من الصورة" }); }
  if (b.confidence && b.confidence !== "high" && b.confidenceReason) { reasons.push(b.confidenceReason); issues.push(b.confidenceReason); }
  else if (b.confidence === "low") { issues.push("the model itself reported low confidence"); concerns.push({ code: "model-low", en: "the AI reported low confidence in this answer", ar: "الـ AI نفسه قال إنه مش واثق من الإجابة دي" }); }
  if (doubts.length) { reasons.push("a number or unit in what I read from the image is uncertain"); issues.push("a number or unit in what I read from the image is uncertain"); concerns.push({ code: "data-doubt", en: "a number in the image may have been misread: double-check it", ar: "في رقم في الصورة ممكن يكون اتقرا غلط: راجعه بنفسك" }); }
  if (!b.answerRaw) { reasons.push("no answer was produced"); issues.push("no answer was produced"); concerns.push({ code: "no-answer", en: "no answer was produced", ar: "ما طلعش جواب للسؤال ده" }); }

  const per = conf ? conf.per : [];
  return {
    tier, calibrated: th.calibrated, premise: b.premise, premiseFirst: b.premiseFirst, premiseLong: b.premiseLong, answer: b.answerRaw, letters: b.letters, format: fmt, type: b.type, keyword: b.keyword,
    p1: conf ? Math.round(conf.p1 * 1000) / 1000 : null, margin: conf ? Math.round(conf.margin * 1000) / 1000 : null,
    runnerUp: conf && conf.runnerUp ? { letter: conf.runnerUp.letter, p: Math.round(conf.runnerUp.p * 1000) / 1000 } : null,
    perOption: per.map((x) => ({ letter: x.letter, p: Math.round(x.p * 100) / 100, high: x.p >= th.high })), missed: conf ? conf.missed : [],
    data: b.data, dataFlags, dataDoubts: doubts, flags, reasons: [...new Set(reasons)], issues: [...new Set(issues)], concerns, calc, clinicalCalculationAudit, verbalized: b.confidence,
    hasLogprobs: !!conf, eligible: tier === "HIGH" && !flags.length,
    perOptionAdvice: penalizesWrongPicks(profile, fmt),          // only for exams that really penalise a wrong pick (never invented for the others)
  };
}

/* ── B6 · what the screen says ──
   audit fix #1: the banner is a WARNING about this answer, not a standing disclaimer. It shows only for
     · LOW, or
     · MEDIUM with at least one CONCRETE concern (assess.concerns: a flagged check, an uncertain number read from the image, a SATA option that may also be right…).
   v3.45: a merely moderate probability, a verbalised "medium", a calc without a CALC line, an uncalibrated subject or missing logprobs are NOT concerns: they never produce a banner (they stay in assess.issues / assess.reasons for developers).
   A MEDIUM that is only a cap (no calibrated golden set, no logprobs on this key, premise order) is NOT shown: the tier itself is unchanged and stays honest, it just is not repeated on every answer. */
export const warnsAbout = (a) => !!a && (a.tier === "LOW" || ((a.tier === "MEDIUM") && ((a.concerns && a.concerns.length) > 0 || (a.flags && a.flags.length) > 0)));
export function banner(a, lang = "ar") {
  if (!warnsAbout(a)) return null;
  const ar = lang !== "en";
  /* v3.45: only CONCRETE reasons reach the student (a failed check, a measured low probability, a number that may be misread, a SATA option that may also be right).
     Bookkeeping (uncalibrated subject, no probabilities, premise order, a moderate-but-not-low probability, no CALC line) stays in `a.reasons` / `a.issues` for the developer. */
  // v3.67: a finding reaches the student ONCE. Flags and concerns are two views of the same finding (the English flag message and its localized concern),
  // so lines are de-duplicated on normalised text before the list is cut.
  const seenWhy = new Set();
  // v3.84.4 · raw English diagnostics («ag: source complete; solver na, hco3», «non-equivalent readings …») never reach an Arabic screen: they are logged, and the localized concern is shown instead
  const concernCodes = new Set((a.concerns || []).map((c) => c.code));
  const flagLines = (a.flags || []).filter((f) => !concernCodes.has(f.code)).map((f) => studentSafeLine(f.msg, ar, "banner-flag"));
  const concernLines = (a.concerns || []).map((c) => studentSafeLine(ar ? c.ar : c.en, ar, "banner-concern"));
  const why = [...flagLines, ...concernLines].filter(Boolean)
    .filter((line) => { const k = String(line).replace(/\s+/g, " ").trim().toLowerCase(); if (seenWhy.has(k)) return false; seenWhy.add(k); return true; }).slice(0, 4);
  if (!why.length && (a.clinicalSafetyAudit?.conflicts || []).length) why.push(ar ? "فحص السلامة السريرية لقى نقطة محتاجة مراجعة قبل ما تعتمد الإجابة." : "The clinical-safety check found a point that needs review before you rely on this answer.");
  const head = ar ? (a.tier === "LOW" ? "الذكاء الاصطناعي مش متأكد من الإجابة دي" : "راجع الإجابة دي كويس") : (a.tier === "LOW" ? "AI is not sure about this answer" : "Double-check this answer");
  const guardConflicts = [
    ...(a.clinicalCalculationAudit?.conflicts || []).filter(isBlockingConflict),
    ...(a.clinicalSafetyAudit?.conflicts || []),
  ];
  const calculationConflict = guardConflicts.length > 0;
  const openTask = a.format === "open";
  const likely = calculationConflict
    ? (openTask
      ? (ar ? "لا يمكن اعتماد الاستنتاج أو الخطة السريرية قبل حل تعارض الحساب أو السلامة." : "The clinical conclusion or plan cannot be cleared until the calculation or safety conflict is resolved.")
      : (ar ? "لا يمكن اعتماد الاختيار قبل حل تعارض الحساب أو السلامة السريرية." : "No option can be confirmed until the calculation or clinical-safety conflict is resolved."))
    : a.answer ? (ar ? `${openTask ? "الخلاصة المبدئية" : "الأرجح"}: ${a.answer.split("\n")[0]}` : `${openTask ? "Preliminary synthesis" : "Most likely"}: ${a.answer.split("\n")[0]}`) : "";
  const ru = a.runnerUp ? (ar ? `البديل الأقرب: ${a.runnerUp.letter}` : `Runner-up: ${a.runnerUp.letter}`) : "";
  const adv = a.perOptionAdvice && a.perOption.length ? (ar ? "الامتحان ده بيخصم على الاختيار الغلط: اختار بس الاختيارات اللي ثقتها عالية." : "This exam penalises wrong picks: select only the high-confidence options.") : "";
  return { tier: a.tier, head, likely, runnerUp: ru, why, advice: adv, perOption: a.perOptionAdvice ? a.perOption : [] };
}

/* ── B8 · lesson consistency ──
   The correct-answer section must equal the brief's ANSWER. Mismatch → that section's first line is replaced by the brief's answer, and the flag is reported.
   audit fix #1: the "AI is not sure" bullet is added BY CODE only for LOW. MEDIUM (including a MEDIUM that is just the uncalibrated cap) adds nothing to the lesson text. */
const ANSWER_HEAD = /^##\s*(?:✅\s*)?(?:الإجابة الصح|The correct answer)\s*$/m;
function maskCalculationConflictsInLesson(text, lang, conflicts) {
  let t = maskOptionsWhenCalculationConflicts(text);
  const m = ANSWER_HEAD.exec(t);
  if (!m) return t;
  const start = m.index + m[0].length;
  const rest = t.slice(start);
  const nextH = /\n##\s/.exec(rest);
  const tail = nextH ? rest.slice(nextH.index) : "";
  const details = (lang === "en" ? conflicts.slice(0, 3).map((c) => `- ${c.message}`) : [...new Set(conflicts.slice(0, 3).map((c) => (/^[\u0600-\u06FF]/.test(String(c.message || "")) ? c.message : calcConflictAr(c))))].map((x) => `- ${x}`)).join("\n");
  const body = lang === "en"
    ? `\n- **No answer choice is confirmed.** An independent calculation found a numerical or formula conflict. Do not memorize a selected option until the inputs and equation are reconciled.\n${details}\n`
    : `\n- **مينفعش نعتمد اختيار صحيح حاليًا.** الحساب المستقل كشف تعارضًا في المعادلة أو النتيجة الرقمية. ما تحفظش اختيارًا قبل مراجعة المدخلات والمعادلة.\n${details}\n`;
  return `${t.slice(0, start)}${body}${tail}`;
}
export function reconcileLesson(text, a, lang = "ar") {
  if (!a) return { text, mismatch: false, replaced: false };
  const t = String(text || "");
  const calcConflicts = (a.clinicalCalculationAudit && a.clinicalCalculationAudit.conflicts || []).filter(isBlockingConflict);
  const safetyConflicts = a.clinicalSafetyAudit && a.clinicalSafetyAudit.conflicts || [];
  const guardConflicts = [...calcConflicts, ...safetyConflicts];
  if (guardConflicts.length) {
    const safeText = maskCalculationConflictsInLesson(t, lang, guardConflicts);
    return { text: safeText, mismatch: true, replaced: true, calculationConflict: true };
  }
  if (!a.answer) return { text: t, mismatch: false, replaced: false };
  const m = ANSWER_HEAD.exec(t);
  if (!m) return { text: t, mismatch: false, replaced: false };
  const start = m.index + m[0].length;
  const rest = t.slice(start);
  const nextH = /\n##\s/.exec(rest);
  const body = nextH ? rest.slice(0, nextH.index) : rest;
  const tail = nextH ? rest.slice(nextH.index) : "";
  const first = body.split("\n").find((l) => l.trim()) || "";
  const bold = [...first.matchAll(/\*\*\s*([A-H])\s*\)?\s*\*\*/g)].map((x) => x[1]);
  const wrote = [...new Set(bold.length ? bold : [...first.matchAll(LETTER)].map((x) => x[1]))].sort().join(",");
  const want = [...a.letters].sort().join(",");
  let mismatch = false, newBody = body;
  if (want && wrote && wrote !== want) {
    mismatch = true;
    const label = a.answer.split("\n")[0].replace(/\*+/g, "");
    newBody = `\n- **${label}** — ${lang === "en" ? "(corrected to match the verified analysis)" : "(اتصحّحت عشان تطابق التحليل المتحقق منه)"}\n`;
  }
  let warn = "";
  if (a.tier === "LOW") warn = `\n- ⚠️ ${lang === "en" ? "The AI is not sure of this answer; treat it as the most likely one" : "الذكاء الاصطناعي مش متأكد من الإجابة دي؛ اعتبرها الأرجح مش المؤكدة"}${a.runnerUp ? ` (${lang === "en" ? "runner-up" : "البديل"}: ${a.runnerUp.letter})` : ""}.`;
  const out = t.slice(0, start) + warn + newBody + tail;
  return { text: out, mismatch, replaced: mismatch || !!warn };
}
