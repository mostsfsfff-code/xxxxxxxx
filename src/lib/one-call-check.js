/* ───────────── v3.84 · what is done with the reply of the one request ─────────────
   1. composeLesson   the flat parts → the same markdown the screen already renders (headings from prompts.js) + the tricks text
   2. makeBrief       the parts → the PREMISE / ANSWER / … brief that solvecheck.js, the calculation audit and the safety audit already read
   3. postCheck       deterministic checks in code (no request): the letter, the option marks, the numbers, the glossary's bad renderings.
                      A bad rendering is repaired in code; a contradiction asks for ONE escalation (analysis.js) or shows the «راجع» badge. */

import { normalizeVisual } from "./visual.js";
import { fixBadForms, hasBadForm } from "./nursing-dict.js";
import { stripLangTag } from "./text.js";
import { STD_ACR } from "./accuracy.js";
import { optionTexts } from "./stem-split.js";

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export const normDigits = (s) => String(s || "").replace(/[٠-٩]/g, (d) => AR_DIGITS.indexOf(d)).replace(/٫/g, ".").replace(/٬/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");   // 25,000 → 25000
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ── the check / cross marks are the APP's, never the model's ──
   v3.84.0 on a phone: the instructions showed the pattern "<option> ✅ or ❌", the model copied it onto EVERY option, the check read "all options are correct", raised a false
   contradiction, paid an escalation request (2.4 s became 27 s) and showed «not sure». Now the prompt names no mark at all, any mark the model still writes is removed,
   and the marks are put on the options by CODE: ✅ on the option(s) of answer_letter, ❌ on the others. */
const M = "(?:✅|✔️?|✓|☑️?|❌|✗|✘|✖️?|❎)";
const MARK_RUN = new RegExp(`\\s*${M}(?:\\s*(?:or|and|\\/|\\||,|،|أو|و)\\s*${M})*\\s*`, "gu");
const TEMPLATE_PAIR = new RegExp(`${M}\\s*(?:or|\\/|\\||أو)\\s*${M}`, "gu");
export const stripMarks = (s) => String(s == null ? "" : s).replace(MARK_RUN, " ").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "");
export const stripTemplateMarks = (s) => String(s == null ? "" : s).replace(TEMPLATE_PAIR, "").replace(/[ \t]{2,}/g, " ");

const OPT_START = /^([\s>*•\-]*)(\**)\s*([A-H])\s*(?:[):]|\.(?=\s*[A-Z0-9*\u0621-\u064A]))/;
const BULLET = /^\s*(?:>\s*|[-•]\s+|\*(?!\*)\s+)?/;
export function markOptions(optionsText, letters) {
  const lines = String(optionsText == null ? "" : optionsText).replace(/\r/g, "").split("\n");
  const right = new Set(letters || []);
  return lines.map((raw) => {
    if (!OPT_START.test(raw)) return stripMarks(raw);
    const lead = BULLET.exec(raw)[0], bullet = lead.trim(), body = stripMarks(raw.slice(lead.length)).trim();
    const L = /([A-H])\s*[).:]/.exec(body)[1];
    const mark = !(letters && letters.length) ? "" : right.has(L) ? "✅" : "❌";
    const head = bullet ? bullet + " " : "";
    if (!mark) return `${head}${body}`;
    const bold = /^(\*\*[A-H]\s*[).:][^*]*\*\*)([\s\S]*)$/.exec(body);                       // **A) text** — reason
    let out;
    if (bold) out = `${bold[1]} ${mark}${bold[2] && !bold[2].startsWith(" ") ? " " : ""}${bold[2]}`;
    else { const dash = body.search(/\s[—–]\s/); out = dash > 0 ? `${body.slice(0, dash)} ${mark}${body.slice(dash)}` : `${body} ${mark}`; }
    return `${head}${out}`.replace(/[ \t]{2,}/g, " ").trim();
  }).join("\n");
}

/* v3.84.3 · the prompt's own template words must never reach the screen: «Question type and goal:» / «Exam topic category:» (with or without bold, bullet or dash) are cut, the content after them stays */
const TEMPLATE_LABEL = /(?:\*\*)?\s*(?:question\s+type(?:\s*(?:and|&|\/|,)\s*(?:the\s+)?(?:goal|what\s+the\s+examiner\s+wants?))?|exam\s+topic(?:\s+category)?|topic\s+category)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*/gi;
const TEMPLATE_LABEL_BARE = /^\s*(?:[-*•]\s*)?(?:\*\*)?\s*(?:question\s+type(?:\s+and\s+goal)?|exam\s+topic\s+category)\s*(?:\*\*)?\s*[:：—–-]?\s*(?:\*\*)?\s*$/i;
export const stripTemplateLabels = (s) => String(s == null ? "" : s).split("\n").filter((l) => !TEMPLATE_LABEL_BARE.test(l)).map((l) => l.replace(TEMPLATE_LABEL, (m, off) => (off === 0 || /^\s*(?:[-*•]\s*)?$/.test(l.slice(0, off)) ? "" : m))).join("\n").replace(/^(\s*-)(?=[^\s-])/gm, "$1 ");

/* a part written by the model: no code fences, no heading line of its own (the app adds the headings), no template leftovers */
export function cleanField(s) {
  return stripLangTag(stripTemplateMarks(stripTemplateLabels(s))).replace(/\r/g, "").replace(/```[a-z]*\n?|```/gi, "").split("\n").filter((l) => !/^\s*#{1,4}\s/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const LETTERS_RE = /^[A-H](?:\s*[,،&/]\s*[A-H]|\s+and\s+[A-H])*$/i;
export function answerLetters(raw) {
  const t = String(raw || "").trim().replace(/[().*]/g, "").trim();
  if (!t || !LETTERS_RE.test(t)) return [];
  return [...new Set((t.toUpperCase().match(/[A-H]/g) || []))];
}

/* ✅ / ❌ per option, read from the "options" part:  - **A) text** ✅ — why */
export function parseOptionMarks(optionsText) {
  const out = [];
  for (const line of String(optionsText || "").split("\n")) {
    const m = /(?:^|[\s*-])\**([A-H])\s*[).:]\**.*?(✅|✔|✓|❌|✗|✘)\s*[—–-]?\s*(.*)$/u.exec(line.trim());
    if (m && !out.some((o) => o.letter === m[1])) out.push({ letter: m[1], mark: /✅|✔|✓/.test(m[2]) ? "yes" : "no", why: m[3].replace(/\*+/g, "").split(/\s+/).slice(0, 15).join(" ") });
  }
  return out;
}

/* a numbered line is always "N. text": «2Check the airway» and «2.Check» come out as «2. Check the airway» */
export const numberLines = (t) => String(t || "").split("\n").map((l) => l.replace(/^(\s*)(\d{1,2})\s*[.)\-:]?\s*(?=[A-Za-z\u0621-\u064A*])/, "$1$2. ")).join("\n");

/* ───────── 1 · the screen text ───────── */
/* the memorization part is kept ONLY when it holds a real mnemonic / acronym (or the item is not easy), is short, and is not just the answer again */
const ACRONYM = /(?:\b[A-Z]{3,}\b|\b(?:[A-Z]\s*[-–=]\s*){2,}[A-Z]\b|mnemonic)/;
const wordSet = (t) => new Set((String(t || "").toLowerCase().match(/[a-z]{3,}/g) || []));
/* an acronym of 3-7 capital letters that is neither a standard published mnemonic / abbreviation nor written in the question itself was INVENTED by the model
   (v3.84.1 on a phone: «MAB — Methylene And Benzocaine», built from the two drugs of one question). */
const CAPS = /\b[A-Z]{3,7}\b/g;
export function inventedAcronyms(text, stem = "") {
  const known = new Set(String(stem || "").match(CAPS) || []);
  return [...new Set(String(text || "").replace(/\*\*/g, "").match(CAPS) || [])].filter((a) => !STD_ACR.has(a) && !known.has(a) && !/^(?:ICU|IV|NPO|ECG|EKG|BUN|WBC|RBC|INR|PTT|ABG|MRI|COPD|DKA|SATA|MCQ|NCLEX|FIRST|NOT|EXCEPT|AND|THE|PRN|STAT|HIV|AIDS|DVT|CPR|AED|BMI|GFR|PCA)$/.test(a));
}
/* a memory-aid line the model put in the tricks («💡 …», «mnemonic: …», «حيلة حفظ: …») */
const TIP_LINE = /^\s*(?:[-*•]\s*)?(?:\*\*)?\s*(?:💡|🗣️|🧠|حيلة\s+حفظ|نصيحة\s+للحفظ|memory\s+(?:tip|aid)|mnemonic)/i;
export function gateMemo(out, tier = "medium", { stem = "" } = {}) {
  let memo = cleanField(out.memo);
  if (!memo) return "";
  const lines = memo.split("\n").filter((l) => l.trim());
  if (lines.length > 4) memo = lines.slice(0, 4).join("\n");
  if (inventedAcronyms(memo, stem).length) return "";                            // an acronym nobody published: never shown, never memorized
  if (tier === "easy" && !ACRONYM.test(memo)) return "";                       // an easy item rarely needs a mnemonic: no filler
  const a = wordSet(memo), b = wordSet(`${out.short_rationale || ""}`);
  if (a.size && b.size) { let common = 0; for (const w of a) if (b.has(w)) common++; if (common / a.size >= 0.7) return ""; }   // it only restates the answer
  return memo;
}
/* ONE memory section per lesson: when the memo part is shown, the tricks carry no memory-tip line; when it is not, a tip line survives only if it holds no invented acronym */
export function gateTricks(tricks, memoShown, { stem = "" } = {}) {
  const t = cleanField(tricks);
  if (!t) return "";
  return t.split("\n").filter((l) => !TIP_LINE.test(l) || (!memoShown && !inventedAcronyms(l, stem).length)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* «EN — AR — EN»: the English sentence must appear ONCE. The Arabic part may already carry it (the writer copied it before or after the Arabic): any copy is cut out, and when the
   Arabic part IS the English sentence (or the two are the same text) only one is kept. */
const flat = (x) => String(x || "").replace(/\*\*/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function mergeReason(why, ar) {
  why = String(why || "").trim(); ar = String(ar || "").trim();
  if (!why || !ar) return why || ar;
  const fw = flat(why), fa = flat(ar);
  if (!fw) return ar;
  if (fa === fw || fa.includes(fw) && !/[\u0621-\u064A]/.test(fa.replace(fw, ""))) return why;       // the "Arabic" part is only the English again
  if (fw.includes(fa)) return why;
  let rest = ar;
  const sentence = why.replace(/[.!?؟\s]+$/, "");
  if (sentence.length >= 12) {
    const rx = new RegExp(`\\s*(?:[—–-]\\s*)?${sentence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}[.!?؟]?`, "gi");
    rest = ar.replace(rx, " ").replace(/\s*[—–-]\s*$/, "").replace(/^\s*[—–-]\s*/, "").replace(/\s{2,}/g, " ").trim();
  }
  return rest ? `${why} — ${rest}` : why;
}

/* ───────── v3.84.7 · «✅ الإجابة الصح»: ONE English line, then ONE Arabic line ─────────
   ROOT CAUSE (salicylate break test): the reason arrived as «EN — AR — EN — AR — EN» in ONE bullet: the Arabic reason, then its English translation, twice. mergeReason only removed an exact
   copy of the short English sentence, and the join with « — » stacked whatever was left. Now every piece (split at « — » and at sentence ends) is classified Arabic / English, near-duplicates are dropped
   (same words, or one inside the other), and the survivors go on TWO lines: all the English first, all the Arabic after. */
const AR_L = /[\u0621-\u064A]/;
const tok = (x) => String(x || "").replace(/\*\*/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
function nearDup(a, b) {
  const A = new Set(tok(a)), B = new Set(tok(b));
  if (!A.size || !B.size) return false;
  let c = 0; for (const w of A) if (B.has(w)) c++;
  const small = Math.min(A.size, B.size);
  if (small >= 4 && c / small >= 0.9) return true;                  // one is (almost) inside the other
  return c / (A.size + B.size - c) >= 0.8;                          // or they are the same words
}
export function reasonPieces(text) {
  const raw = String(text || "").split(/\s+[—–]\s+|(?<=[.!?؟])\s+(?=[A-Z\u0621-\u064A*"«(\d])/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const p of raw) {                                           // a fragment of fewer than 3 Latin words and no Arabic («QRS complex») belongs to the piece before it
    const ar = AR_L.test(p);
    if (!ar && out.length && (p.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length < 3) { out[out.length - 1].text += ` ${p}`; continue; }
    out.push({ k: ar ? "ar" : "en", text: p });
  }
  return out;
}
export function splitReason(why, ar) {
  const kept = { en: [], ar: [] };
  for (const piece of [...reasonPieces(why), ...reasonPieces(ar)]) {
    const list = kept[piece.k];
    const i = list.findIndex((x) => nearDup(x, piece.text));
    if (i < 0) list.push(piece.text);
    else if (tok(piece.text).length > tok(list[i]).length) list[i] = piece.text;     // the longer copy wins
  }
  return { en: kept.en.join(" ").trim(), ar: kept.ar.join(" ").trim() };
}


/* v3.84.5 · OPTION HYDRATION. In «كل اختيار لوحده» the model re-types each option inside **A) …**; that retyping is where «mL» vanished and a dose changed.
   The text inside the bold is replaced by the LITERAL option text of the source (stem-split.js optionTexts); the verdict, the Arabic reason and the quote line stay the model's.
   A line whose letter is not an option of the source, or a source with no options, is left exactly as written. */
const HYDRATE_LINE = /^(\s*(?:>\s*|[-•]\s+|\*(?!\*)\s+)?)\*\*\s*([A-H])\s*([).:])\s*([^*]*?)\s*\*\*([\s\S]*)$/;
export function hydrateOptions(optionsText, source) {
  const src = optionTexts(source);
  if (!Object.keys(src).length) return String(optionsText == null ? "" : optionsText);
  return String(optionsText == null ? "" : optionsText).split("\n").map((line) => {
    const m = HYDRATE_LINE.exec(line);
    if (!m || !(m[2] in src)) return line;
    return `${m[1]}**${m[2]}${m[3]} ${src[m[2]].replace(/\*+/g, "")}**${m[5]}`;
  }).join("\n");
}

export function composeLesson(out, H, { tier = "medium", stem = "" } = {}) {
  out = { ...out, memo: gateMemo(out, tier, { stem }) };
  const raw = cleanField(out.answer_letter), letters = answerLetters(raw);
  const optionsText = markOptions(hydrateOptions(cleanField(out.options), stem), letters);   // the option text is the source's own (v3.84.5) · ✅ / ❌ put by code from answer_letter
  const view = { ...out, options: optionsText, steps: numberLines(cleanField(out.steps)) };
  const part = (heading, key) => { const t = key === "options" ? optionsText.trim() : cleanField(view[key]); return t ? `${heading}\n${t}` : ""; };
  const why = cleanField(out.short_rationale), ar = cleanField(out.why_ar).replace(/\s*\n\s*/g, " ");
  const rs = splitReason(why, ar);                                                   // v3.84.7 · one English line, then one Arabic line: no « — » stack, no sentence twice
  const reasonLines = [rs.en, rs.ar].filter(Boolean);
  const answer = !raw ? "" : letters.length
    ? `${H.answer}\n- **${letters.join(", ")})**${reasonLines.length ? ` ${reasonLines[0]}` : ""}${reasonLines[1] ? `\n${reasonLines[1]}` : ""}`
    : `${H.answer}\n- **${raw}**${reasonLines[0] ? `\n- ${reasonLines[0]}` : ""}${reasonLines[1] ? `\n${reasonLines[1]}` : ""}`;
  /* v3.92 · the optional visual (a comparison table / a concept map): kept only when it passes the lean worth gate of lib/visual.js, else dropped silently */
  const vz = normalizeVisual(out.visual);
  const VH = { table: H.compare || "## 📊", map: H.map || "## 🗺️", flow: H.flow || "## 🔀", timeline: H.timeline || "## ⏱️", chart: H.chart || "## 📈" };
  const visual = vz ? `${VH[vz.kind]}\n${vz.text}` : "";
  const explanation = [part(H.ask, "ask"), part(H.decode, "decode"), part(H.basics, "basics"), part(H.steps, "steps"), part(H.options, "options"), answer, part(H.vary, "vary"), visual, part(H.memo, "memo")].filter(Boolean).join("\n\n");
  return { explanation, tricks: gateTricks(out.tricks, !!out.memo, { stem }), options: optionsText, memoShown: !!out.memo, visual: vz ? vz.kind : null };
}

/* ───────── 2 · the brief the trust layer reads ───────── */
export function makeBrief(out) {
  const one = (s) => cleanField(s).replace(/\s*\n\s*/g, " ").trim();
  const raw = one(out.answer_letter), letters = answerLetters(raw);
  const marks = parseOptionMarks(markOptions(cleanField(out.options), letters));
  const lines = [
    `PREMISE: ${one(out.short_rationale).split(/\s+/).slice(0, 20).join(" ")}`,
    `ANSWER: ${letters.length ? letters.join(", ") : raw}`,
    `TYPE: ${one(out.type) || "MCQ"}`,
    `KEYWORD: ${one(out.keyword) || "NOT APPLICABLE"}`,
    `CONCEPTS: ${one(out.concepts)}`,
    `DATA: ${one(out.data)}`,
    "OPTIONS:",
    ...(marks.length ? marks.map((o) => `${o.letter}) ${o.mark === "yes" ? "✅" : "❌"} ${o.why}`) : [letters.length ? "NONE — option verdicts were not written" : "NONE — no answer choices supplied"]),
  ];
  const calc = one(out.calc); if (calc) lines.push(`CALC: ${calc}`);
  lines.push(`CONFIDENCE: ${one(out.conf) || "medium"}`);
  return lines.join("\n");
}

/* ───────── 3 · deterministic checks ───────── */
const LETTER_STATEMENT = /(?:correct\s+(?:answer|option|choice)\s*(?:is|:)?|the\s+answer\s+is|answer\s*:|الإجابة\s+الصح(?:يحة|ة)?(?:\s+هي)?|الإجابة\s+هي|الاختيار\s+الصح(?:يح)?(?:\s+هو)?|الخيار\s+الصح(?:يح)?(?:\s+هو)?)\s*[:：]?\s*\(?\s*\**\s*([A-Ha-h])\b/gi;

export function parseData(s) {
  return String(s || "").split(/[;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = normDigits(x).match(/^(.+?)\s*[=:]\s*(-?\d+(?:\.\d+)?)\s*(.*)$/);
    return m ? { name: m[1].trim(), value: m[2], unit: m[3].trim() } : null;
  }).filter(Boolean);
}

const DERIVED_NAME = /^(?:anion\s*gap|AG|(?:corrected|adjusted)\s+\w+|delta\s*gap|delta[-\s]?delta|(?:calc(?:ulated)?\s+)?(?:serum\s+)?osmolal(?:ity|ar)?(?:\s*gap)?|OG|winter\w*|expected\s+pa?co[2₂]\w*|MAP|mean\s+arterial\s+pressure|BMI|BSA|IBW|eGFR|GFR|CrCl|creatinine\s+clearance|SVR|PVR|cardiac\s+output|A-?a\s+gradient|FeNa|infusion\s+rate|drip\s+rate|flow\s+rate)\b/i;
export function postCheck(out, { stem = "", dict, language = null } = {}) {
  const fixed = { ...out }; const issues = []; let fixes = 0;
  const textKeys = ["short_rationale", "why_ar", "ask", "decode", "basics", "steps", "options", "vary", "memo", "tricks", "concepts"];
  /* repair: an observed bad rendering becomes the glossary rendering (safe string replacement) */
  const dopts = dict ? { dict } : undefined;
  for (const k of textKeys) { const r = fixBadForms(fixed[k], dopts); if (r.fixes) { fixed[k] = r.text; fixes += r.fixes; } }
  const left = textKeys.flatMap((k) => hasBadForm(fixed[k], dopts));
  if (left.length) issues.push({ code: "bad-rendering", severity: "low", detail: left.join(", ") });

  const raw = cleanField(fixed.answer_letter), letters = answerLetters(raw), srcText = normDigits(stem);
  const lettered = /(?:^|[\s(])A[.)]\s+\S[\s\S]*?(?:^|[\s(])B[.)]\s+\S/m.test(stem);
  if (!raw) issues.push({ code: "no-answer", severity: "high", detail: "answer_letter is empty" });
  else if (lettered && !letters.length && !/open|source-only/i.test(String(fixed.type || ""))) issues.push({ code: "no-letter", severity: "high", detail: `the source has lettered options but the answer is "${raw}"` });

  /* (v3.84.1) the ✅ / ❌ marks are put by code from answer_letter, so they cannot disagree with it: the old "marks vs letter" check is gone with the false alarms it raised */
  /* an explicit "the correct answer is X" anywhere else must name the same letter */
  if (letters.length === 1) {
    const prose = normDigits(["short_rationale", "basics", "steps", "vary", "memo", "tricks"].map((k) => fixed[k] || "").join("\n"));
    for (const m of prose.matchAll(LETTER_STATEMENT)) { const L = m[1]; if (L !== L.toUpperCase()) continue; if (L !== letters[0]) { issues.push({ code: "letter-conflict", severity: "high", detail: `says ${L}, answer is ${letters[0]}` }); break; } }
  }
  /* decisive inputs: each must come from the source, and the same name must not carry another value in the prose */
  if (srcText.trim().length > 30) {
    /* only the places that restate the patient's value AS A FACT: the reason and the calculation. The other parts legitimately quote other numbers
       (normal ranges, "if the stem said 55 instead …"), so scanning them would raise false alarms and waste the one escalation request. */
    const prose = normDigits([fixed.short_rationale, fixed.calc].join("\n"));
    for (const d of parseData(fixed.data)) {
      if (DERIVED_NAME.test(d.name)) continue;   // v3.84.4 · a value the model COMPUTED (anion gap, Winter's, osmolality …) is not a source reading: the calculation audit checks it, it must not buy an escalation
      if (!new RegExp(`(?<![\\d.])${esc(d.value)}(?!\\d|\\.\\d)`).test(srcText)) { issues.push({ code: "data-not-in-source", severity: "high", detail: `${d.name}=${d.value}` }); continue; }
      if (d.name.length < 3) continue;
      /* only a value stated for that very name ("aPTT is 69", "weight = 82", "K: 3.1"): a bare word like "units" next to some other number is not a restatement */
      for (const m of prose.matchAll(new RegExp(`(?<![A-Za-z])${esc(d.name)}\\s*(?:=|:|\\bis\\b|\\bwas\\b|\\bof\\b)\\s*(-?\\d+(?:\\.\\d+)?)`, "gi"))) if (parseFloat(m[1]) !== parseFloat(d.value)) { issues.push({ code: "num-conflict", severity: "high", detail: `${d.name}: ${d.value} vs ${m[1]}` }); break; }
    }
  }
  /* language quality (the output guard's own "how bad was it" number): a lot of repairs means the small model wrote badly → ONE rewrite by the stronger model, within the guard's budget */
  if (language && language.rewrite) issues.push({ code: "language-quality", severity: "high", detail: `${language.badness} points (${language.fixes} spelling, ${language.leaks} leaks, ${language.glitched} glitches, ${language.englishOnly || 0} English lines without Arabic)` });
  if (/calc/i.test(String(fixed.type || "")) && !cleanField(fixed.calc)) issues.push({ code: "calc-missing", severity: "medium", detail: "a calculation item without its calculation" });
  return { out: fixed, issues, fixes, escalate: issues.some((i) => i.severity === "high") };
}

export const reviewConcern = { code: "one-call-review", en: "An automatic consistency check found a contradiction in this answer and could not settle it: verify it against your source.", ar: "فحص الاتساق التلقائي لقى تعارض في الإجابة دي ومقدرش يحسمه: راجعها مع مصدرك قبل ما تعتمد عليها." };
