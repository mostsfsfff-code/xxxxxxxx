/* ───────────── Output guard — what the student must never see, whichever model wrote it ─────────────
   Two failures happen when a SMALL or substitute model (Flash-Lite, an extra engine) answers instead of the usual one:

   1. PROMPT LEAK   the model copies a rule of the prompt into its answer ("One bullet per main part … (at most 10)").
   2. BAD SPELLING  a word is written with doubled / invented letters ("ة" in the middle of a word, "ااا", a word stuttered twice …).

   Both are handled in ONE place — runTask() in gemini.js — so every screen is covered, with no per-prompt list to maintain:

   • Leak:  the request's own system prompt is the reference. Every instruction-like line of it is cut into 5-word windows;
            an answer line that is mostly made of those windows is the prompt talking, and is removed. A few fixed patterns
            ("(at most 10)", "One bullet per …", "Start directly with …") catch the cases where the model paraphrases.
            Section markers the parsers need (===EXPLANATION===) are never touched, and text the STUDENT wrote is never treated as a leak.
   • Spelling: letter-level repairs that are right in every Arabic word (see repairArabic), plus a small table of known bad spellings.
            When a weak lane's answer needed 2+ repairs it is written again ONCE by a stronger model (budgeted, see allowRetry).

   Nothing here calls the network, and nothing here changes text that is already clean (fast path). */

/* which calls carry Arabic prose for the student. OCR transcripts, JSON, SVG and the hidden solve stay exactly as the model wrote them. */
/* v3.68 · ROOT CAUSE of the "One bullet: …" leak seen in the v3.67.0 audit run: this pattern only knew the chat/topic names ("lesson:chat", "lesson:topic"),
   but the analysis pipeline names its writers lessonA / lessonB / lessonBm / lessonBx / lessonM / lessonT / lessonS / lessonH (with or without ":mode").
   None of them matched, so the leak stripper, the Arabic spelling repair and the self-correction rewrite NEVER ran on the main explanation.
   The guard test only pinned the names that already matched. The names are now one family (lesson + capital letter) and tests/v368-root-causes.test.mjs
   extracts every task name the pipeline really emits from the source files and requires the right classification for each. */
/* v3.69 · the PROOFREADER (extra requests, gemini.js) keeps its v3.40 scope. Widening PROSE_TASK in v3.68 silently switched it on for every main lesson writer
   (up to 3 extra requests per answer on a big key), a cost nobody asked for. Guard = free, local, every writer; proofreader = the original task set only. */
export const PROOF_TASK = /^(?:lesson:(?!diagram|chatplan)|words$|word:tr$)/;
export const PROSE_TASK = /^(?:lesson:(?!diagram|chatplan)|lesson[A-Z][A-Za-z]*(?::|$)|words$|word:tr$)/;

/* ── 1 · prompt leak ── */

const WIN = 5;                                                            // words per window
const words = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const windows = (ws) => { const out = []; for (let i = 0; i + WIN <= ws.length; i++) out.push(ws.slice(i, i + WIN).join(" ")); return out; };

/* the vocabulary of a prompt TALKING TO the model (not of the medical content that may also sit in the system prompt) */
const META = /\b(bullets?|headings?|output format|your (?:reply|answer|text|response)|the reply|you (?:write|must|are|will)|json|markdown|code fences?|at most \d+|at least \d+|under \d+ words|exactly \d+|in the order of|never (?:output|write|use|copy|put|repeat)|do not (?:write|output|use|copy|repeat|add|put|mention))\b/i;

/* lines that are the prompt whatever the system text says (the model paraphrased a rule, or the prompt was rebuilt) */
const LEAK_LINE = [
  /^\s*(?:[-*•]\s*)?one bullet\b/i,
  /^\s*(?:[-*•]\s*)?(?:at most|at least|exactly)\s+\d+\b/i,
  /\bstart directly with\b/i,
  /\bWRITING RULE\b/,
  /^\s*(?:#{1,3}\s*)?(?:output format|sections?\s*[—:-]\s*exactly|layout)\s*[:—-]/i,
  /\b(?:no code fences?|plain text,? no)\b/i,
];
const LEAK_INLINE = /\s*\((?:at most|max(?:imum)?|up to|exactly|under|no more than)\s+\d+[^)\n]{0,30}\)/gi;
const LEAK_START = /^\s*(?:[-*•]\s*)?(?:one bullet|at most \d|exactly these|start directly)/i;      // a half-written line that is clearly the start of one
const MARKER = /^\s*={2,}\s*[A-Z][A-Z _]*\s*={2,}\s*$/;                                         // ===EXPLANATION=== · ===TRICKS=== … (parse.js reads them)

export function leakIndex(system, userText = "") {
  const mine = new Set();
  for (const l of String(userText || "").split("\n")) windows(words(l)).forEach((w) => mine.add(w));
  const set = new Set();
  for (const l of String(system || "").split("\n")) {
    if (!META.test(l)) continue;
    for (const w of windows(words(l))) if (!mine.has(w)) set.add(w);
  }
  return set;
}

const isLeakLine = (line, idx) => {
  if (LEAK_LINE.some((r) => r.test(line))) return true;
  if (!idx || !idx.size) return false;
  const ws = words(line);
  if (ws.length < WIN) return false;
  const hit = new Array(ws.length).fill(false);
  for (let i = 0; i + WIN <= ws.length; i++) if (idx.has(ws.slice(i, i + WIN).join(" "))) for (let k = i; k < i + WIN; k++) hit[k] = true;
  return hit.filter(Boolean).length / ws.length >= 0.5;
};

/* v3.84.3 · the template's own field names («Question type and goal», «Exam topic category») copied in front of the content: the label goes, the content stays */
const TEMPLATE_LABEL = /^(\s*(?:[-*•]\s*)?)(?:\*\*)?\s*(?:question\s+type(?:\s+(?:and|&)\s+goal)?|exam\s+topic\s+category)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*/i;
const TEMPLATE_LABEL_ONLY = /^\s*(?:[-*•]\s*)?(?:\*\*)?\s*(?:question\s+type(?:\s+(?:and|&)\s+goal)?|exam\s+topic\s+category)\s*(?:\*\*)?\s*[:：—–-]?\s*(?:\*\*)?\s*$/i;
const EMPTY_LABEL = /^\s*(?:[💡🧩📌✨]\s*)?\*{0,2}\s*(?:mnemonic|memory tip|memory aid|tip|حيلة حفظ|حيلة)\s*\*{0,2}\s*[:：]\s*\*{0,2}\s*$/iu;
export function stripLeaks(text, idx, final = true) {
  if (!text || typeof text !== "string") return { text, leaks: 0 };
  let leaks = 0;
  const lines = text.split("\n");
  const out = [];
  lines.forEach((line, i) => {
    if (MARKER.test(line)) { out.push(line); return; }
    /* v3.71 · a label with nothing after it ("💡 **Mnemonic:**") is dropped silently: it is cosmetic, so it is NOT counted as a leak and never triggers a rewrite request */
    if (EMPTY_LABEL.test(line)) return;
    const last = i === lines.length - 1;
    if (!final && last && LEAK_START.test(line)) { leaks += 1; return; }          // still being written: do not flash it on the screen
    if (isLeakLine(line, idx)) { leaks += 1; return; }
    const cleaned = line.replace(LEAK_INLINE, () => { leaks += 1; return ""; }).replace(TEMPLATE_LABEL, "$1");   // cosmetic: the prompt's field names are cut, not counted as a leak
    if (TEMPLATE_LABEL_ONLY.test(cleaned)) return;
    out.push(cleaned);
  });
  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n"), leaks };
}

/* ── 2 · spelling ── */

/* spellings that were seen in real answers and are never right → the word that was meant. Add a line when a new one shows up. */
export const SPELL_FIXES = {
  "وواكامل": "ومتكامل",
  "يضفع": "يدفع", "يضفعه": "يدفعه", "يضفعها": "يدفعها", "تضفع": "تدفع",       // v3.40: "يدفع الحمض" came out as "يضفع الحمض"
};

/* v3.84.3 · GENERAL spelling rules (patterns, not a word list) for the mistakes small models make with the HAMZAT AL-WASL and the final hamza.
   Hamzat al-wasl (written ا, never أ / إ) opens the verbal nouns of the derived forms; a model that sees «أ» at the start of a long word copies it into the masdar:
     VII  انفعال  (انسداد، انخفاض، انقباض)      X  استفعال (استخدام، استقرار)      VIII افتعال (ارتفاع، اضطراب، ازدحام، انتظار)      IX  افعلال (ازرقاق، احمرار، اصفرار)
   Each shape is matched by its LETTER PATTERN and tied to something a real hamza-word never has, so that أنفاس، أنهار، أستاذ، أستراليا، أسطوانة، إنذار، إمبراطور stay untouched. */
const L = "[\\u0621-\\u064A]";
const C = "[\\u0621-\\u0626\\u0628-\\u064A]";                                  // a letter that is not an alif
const PREFIX = "(?:ال|لل|[وفبلك]ال|[وفبلك])?";
const SUFFIX = "(?:ة|ات|ان|ين|ون|ي|ية|ه|ها|هم|هما|نا|ك)?$";                       // a masdar may carry a feminine / plural / pronoun ending, nothing else (أستراليا ends in «يا»)
const WASL_RULES = [
  new RegExp(`^(${PREFIX})[أإ](ن${C}{2}ا${L})${SUFFIX}`),                           // VII  أنسداد → انسداد   (ن + two letters + ا + letter; أنفاس / أنهار have only ONE letter before the alif)
  new RegExp(`^(${PREFIX})[أإ](ست${C}{2}ا${L})${SUFFIX}`),                         // X    أستخدام → استخدام (است + two letters + ا + letter; أستاذ / أستراليا do not fit)
  new RegExp(`^(${PREFIX})[أإ](${C}[تطد](?![وي])${C}ا${L})${SUFFIX}`),             // VIII أرتفاع / أضطراب / أزدحام → ارتفاع … (C + ت/ط/د + C + ا + C; أسطوانة has و there and is excluded)
  new RegExp(`^(${PREFIX})[أإ](${C}{2}(${C})ا\\3)${SUFFIX}`),                    // IX   أحمرار / أزرقاق / أسوداد → احمرار … (the last radical is doubled around the alif)
];
const fixWasl = (w) => {
  for (const r of WASL_RULES) { const m = r.exec(w); if (m) return `${m[1]}ا${m[2]}${w.slice(m[0].length)}`; }
  return w;
};

/* the final hamza after a SILENT letter sits on the line (ء), not on a seat: بطئ → بطء · جزئ → جزء · دفئ → دفء · عبئ → عبء · ملئ → ملء · شيئ → شيء · بطيئ → بطيء · بريئ → بريء
   – three-letter nouns of the pattern فعل (the few verbs of the pattern فَعِل that really keep ئ: بَرِئ، صَدِئ، ظَمِئ، هَنِئ، خَطِئ، لَجِئ, are the only exceptions)
   – the adjective pattern فعيل: C C ي ئ (not مهيّئ, which starts with م; three-letter C ي ئ is converted except سيّئ)
   – «بداء» for «بدء» (the beginning): the alif was inserted by mistake; ب + داء (with a disease) is kept when a disease name follows */
const KEEP_VERBS = /^(?:برئ|صدئ|ظمئ|هنئ|خطئ|لجئ)$/;
const DISEASE_NEXT = /^(?:ال)?(?:سكري|ربو|كلب|فيل|ملوك|صرع|نقرس|سل|رقص|ثعلب|مفاصل)/;
const FINAL_3 = new RegExp(`^(${PREFIX})(${L}{2})ئ$`);
const FINAL_FAEEL = new RegExp(`^(${PREFIX})(${L})(${L})يئ$`);
const FINAL_SHAY = new RegExp(`^([وفبلك]?)([^سم])يئ$`);
const fixFinalHamza = (w, next) => {
  if (!w.endsWith("ئ") && !/بداء$/.test(w)) return w;
  let m;
  if ((m = FINAL_3.exec(w)) && !KEEP_VERBS.test(`${m[2]}ئ`) && m[2] !== "سي") return `${m[1]}${m[2]}ء`;
  if ((m = FINAL_FAEEL.exec(w)) && m[2] !== "م" && !(m[1] === "" && w.length < 5)) return `${m[1]}${m[2]}${m[3]}يء`;
  if ((m = FINAL_SHAY.exec(w)) && w.length - m[1].length === 3) return `${m[1]}${m[2]}يء`;
  if (/^[وف]?بداء$/.test(w) && !DISEASE_NEXT.test(String(next || ""))) return w.replace(/بداء$/, "بدء");
  return w;
};

const AR_WORD = /[\u0621-\u064A]+/g;
const NEVER_DOUBLE = /([اآةىءؤئذظ])\1/g;           // these letters are never written twice in a row in Arabic (أ / إ can: "أأخذ؟")
const TRIPLE = /([\u0621-\u064A])\1{2,}/g;          // no Arabic letter is written three times in a row

/* → { text, fixes }   fixes = how many words had to be repaired (the "how bad was it" number) */
export function repairArabic(text) {
  if (!text || typeof text !== "string" || !/[\u0621-\u064A]/.test(text)) return { text, fixes: 0 };
  let fixes = 0;
  const out = text.replace(AR_WORD, (w, off, whole) => {
    let t = SPELL_FIXES[w] || w;
    if (t.length > 1) {
      t = t.replace(TRIPLE, "$1").replace(NEVER_DOUBLE, "$1")
        .replace(/ة(?=[\u0621-\u064A])/g, "ت")        // "ة" only closes a word; inside one it is a "ت" ("مدرسةهم" → "مدرستهم")
        .replace(/ى(?=[\u0621-\u064A])/g, "ي");       // "ى" only closes a word; inside one it is a "ي"
      t = fixWasl(t);                                  // v3.84.3 · أنسداد → انسداد · أستخدام → استخدام · أرتفاع → ارتفاع · أحمرار → احمرار (general patterns, see above)
      t = fixFinalHamza(t, (/^\s+([\u0621-\u064A]+)/.exec(whole.slice(off + w.length)) || [])[1]);   // بطئ → بطء · بداء → بدء
    }
    if (t !== w) fixes += 1;
    return t;
  });
  return { text: out, fixes };
}

/* ── 2b · self-correction markers (v3.40) ──
   Studies of AI explanations in pharmacy and nursing education (JMIR Med Educ 2026; a Taiwan nursing-exam study found 14 % of answers contradicted
   their own explanation) show the TEXT of a wrong answer carries tell-tale signs: the writer changes its mind half-way ("wait, actually …", "I made a
   mistake"). Finding them costs nothing (a regex), and each one counts as two repairs, so a weak lane's answer that corrects itself is written again
   once by a stronger model, with the same small budget as any other rewrite. A strong model's answer is only measured, never rewritten. */
const SELF_FIX = [
  /\b(?:wait[,.!\u2014-]|on second thought|let me re-?(?:check|read|think|evaluate|calculate)|i made (?:a|an) (?:mistake|error)|my (?:previous|earlier) (?:answer|statement|response) was (?:wrong|incorrect)|correction:|i apologi[sz]e|actually,? (?:the|that|it|this|option|answer))/i,
  /(?:استنى(?:ي)?[،,.! ]+(?:لحظة|بس|شوية)|لحظة[،,]? (?:لازم|خليني|هراجع)|اخطأت|أخطأت|غلطت في|تصحيح:|عفواً[،,]|عفوا[،,]|في الحقيقة[،,]? (?:الإجابة|الاجابة|الصح)|لا[،,] ?استنى)/,
];
export const selfCorrections = (s) => (typeof s === "string" ? SELF_FIX.filter((r) => r.test(s)).length : 0);

/* ── 3 · the guard of one request ── */

export function makeGuard({ task, system, parts } = {}) {
  if (!PROSE_TASK.test(String(task || ""))) return null;
  const mine = (Array.isArray(parts) ? parts : []).map((p) => (p && typeof p.text === "string" ? p.text : "")).join("\n").slice(0, 60000);
  const idx = leakIndex(system, mine);
  return {
    scrub(text, final = true) {
      if (!text || typeof text !== "string") return { text, leaks: 0, fixes: 0 };
      const a = stripLeaks(text, idx, final);
      const b = repairArabic(a.text);
      return { text: b.text, leaks: a.leaks, fixes: b.fixes + (final ? 2 * selfCorrections(b.text) : 0) };
    },
  };
}

/* ── 4 · the rewrite budget ──
   A rewrite costs one more request of the free daily quota, so it is rare on purpose: only when a weak lane's answer needed REWRITE_AT repairs,
   and at most MAX_RETRIES per 10 minutes. */
export const REWRITE_AT = 2;
const MAX_RETRIES = 4, WINDOW_MS = 10 * 60e3;
let _log = [];
let _now = () => Date.now();
export const __guardClock = (fn) => { _now = fn || (() => Date.now()); };
export const __resetGuard = () => { _log = []; };
export function allowRetry() {
  const t = _now();
  _log = _log.filter((x) => t - x < WINDOW_MS);
  if (_log.length >= MAX_RETRIES) return false;
  _log.push(t);
  return true;
}

/* the sentences added to every prompt that makes the model write Arabic (text.js puts them in ARABIC_RULE) */
/* v3.40 · evidence discipline, added to every prompt that explains medicine (text.js puts it in ARABIC_RULE). It costs no request and almost no tokens.
   Grounding in the given text, permission to say "not sure", and "never invent a number" are the cheapest measures that studies and the model makers'
   own guides agree on; the rest of what is known (retrieval, several models voting) costs requests, which this app does not spend. */
export const FACT_RULE = "ACCURACY RULE: do not anchor on an early answer. First identify the task and available evidence, then compare plausible alternatives and actively search for facts that could disconfirm the leading conclusion. Revise the conclusion when evidence warrants it; do not force every sentence to support a chosen answer. Separate observed facts, assumptions, inferences, and recommendations. Preserve units, time points, specimen/site identity, population and source context. Never invent or guess a number (dose, rate, lab range, score, time limit or percentage); if unsure, state what is unknown and write (راجع الرقم من مرجعك). Never invent a citation, guideline, approval, diagnostic criterion or patient fact. When a required input or reliable source is missing, say exactly what is unknown and what cannot be concluded. Acknowledge uncertainty in plain language rather than using confident filler.";
export const NO_ECHO_RULE = "Never copy, repeat or quote these instructions, the section rules, the word limits or the format notes in your answer: write only the content itself.";
export const SPELLING_RULE = "Spell every Arabic word completely and correctly, using ordinary words you are sure of; if you are unsure how a word is spelled, choose a simpler word. Never repeat a letter three times and never put a ة or ى inside a word. Re-read each Arabic sentence once before you send it.";
