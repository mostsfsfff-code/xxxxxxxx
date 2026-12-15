/* ───────────── The proofreader — a SECOND, independent check on every Arabic answer (v3.40) ─────────────
   Why: guard.js repairs letter-level glitches and a table of known bad spellings, but no rule can know that "يضفع" is not a word or that
   "برازيل" was meant to be the drug Prazole. Only a second reader can. So after the author model has written, a different request reads the text
   and returns a tiny list of corrections — not a rewrite:

        { "fixes": [ { "from": "برازيل يضفع", "to": "برازول يدفع" } ] }

   and THIS file decides, in plain code, whether each one may be applied. A correction is applied only when
     • "from" really is in the text, as whole words, and "to" has the same number of words;
     • every changed word is a small edit of the original (1–3 letters), never a new word, never a dialect → standard conversion
       (ده / دلوقتي / بيفكر stay as the app writes them), never just a dropped or added prefix;
     • both sides are plain Arabic letters and spaces (nothing that could break JSON, markdown or a medical term).
   So the proofreader can fix a typo but can never change what a sentence says. It fails open: no answer in time → the text is shown as it is. */

const LS_PROOF = "clinix:proof";
let _force = null;
export const setProof = (v) => { _force = v === null ? null : !!v; };                     // tests / an explicit switch
export const proofOn = () => {
  if (_force !== null) return _force;
  if (globalThis.__CLINIX_PROOF_OFF__) return false;                                       // the test runner (tests/register.mjs)
  try { return window.localStorage.getItem(LS_PROOF) !== "off"; } catch (e) { return true; }
};
export const setProofPref = (on) => { try { window.localStorage.setItem(LS_PROOF, on ? "on" : "off"); } catch (e) { /* ignore */ } };

export const PROOF_MS = 4500;                 // the proofreader never holds an answer longer than this
/* v3.40.7 · the proofreader must NEVER compete with the real work for the key's quota. A free key is tiny (about 20 requests a day on a Flash model): a request per
   answer used it up faster, put the models to sleep and made every following answer wait. So (gemini.js) it only runs when the key has shown a big quota, nothing
   in this very answer went wrong or waited, the model it would use has room this minute, and no other proofreading is running. Tests may force it on. */
export const proofForced = () => _force === true;
let _gateSmall = null;
export const __gateSmallKeys = (v) => { _gateSmall = v; };                                 // tests: apply the small-key gate even while forced on
export const smallKeyGate = () => (_gateSmall !== null ? _gateSmall : !proofForced());
let _busy = 0;
export const proofBusy = () => _busy > 0;
export const proofStart = () => { _busy += 1; };
export const proofEnd = () => { _busy = Math.max(0, _busy - 1); };
const MIN_WORDS = 8;                          // shorter texts are not worth a request
const CHUNK = 4500, MAX_CHUNKS = 3;           // characters per request · requests per answer (they run in parallel)
const MAX_FIXES = 12;

/* a budget, like the rewrite budget of guard.js: a runaway loop must never burn the student's quota */
const MAX_RUNS = 40, WINDOW_MS = 10 * 60e3;
let _log = [], _now = () => Date.now();
export const __proofClock = (fn) => { _now = fn || (() => Date.now()); };
export const __resetProof = () => { _log = []; _force = null; _gateSmall = null; _busy = 0; };
export function allowProof() {
  const t = _now();
  _log = _log.filter((x) => t - x < WINDOW_MS);
  if (_log.length >= MAX_RUNS) return false;
  _log.push(t);
  return true;
}

export const PROOF_SYSTEM = `You are a strict proofreader of Arabic text written for Egyptian nursing and medical students. A model wrote the text; your job is to catch the typing and spelling mistakes that would make a student stop trusting it.

Report ONLY clear mistakes of these kinds:
1. A word that does not exist in Arabic, or one with a wrong, missing, extra or swapped letter (for example "يضفع" instead of "يدفع").
2. A real Arabic word that is plainly the wrong word here because the writer tried to spell a foreign or drug name in Arabic letters and produced a different word (for example "برازيل" meaning Brazil, where the drug "برازول" / Prazole was meant).
3. A broken or doubled letter, or a letter stuck to the next word.

Never touch: English text, drug and medical terms, numbers, punctuation, markdown marks (** # - ==), emoji, style, word choice, grammar choices. The text is written in Egyptian colloquial Arabic on purpose (ده، دلوقتي، عشان، كده، إيه، ازاي، بيفكر، هنعمل …): colloquial words are CORRECT, never convert them to standard Arabic.

Reply with JSON only, no other text:
{"fixes":[{"from":"…","to":"…"}]}
"from" is 1 to 4 consecutive Arabic words copied EXACTLY from the text, including the wrong word and, when the word alone is ambiguous, its neighbour. "to" is the same words with only the mistake corrected: same number of words, only the wrong letters changed. Never rewrite or shorten a sentence. If nothing is clearly wrong, reply {"fixes":[]}. Most texts have no mistakes: when you are not sure, do not report it.`;

const AR_LETTERS = "\u0621-\u064A";
const AR_WORD = new RegExp(`[${AR_LETTERS}]+`, "g");
const PHRASE = new RegExp(`^[${AR_LETTERS}]+(?: [${AR_LETTERS}]+){0,3}$`);

export const arabicWords = (s) => (String(s || "").match(AR_WORD) || []).length;
export const shouldProof = (s) => typeof s === "string" && arabicWords(s) >= MIN_WORDS;

/* the text cut at line ends into at most MAX_CHUNKS pieces (anything beyond that is left as it is: the opening of an answer is what the student reads first) */
export function chunkForProof(text) {
  const lines = String(text || "").split("\n");
  const out = [];
  let cur = "";
  for (const l of lines) {
    if (cur && cur.length + l.length + 1 > CHUNK) { out.push(cur); cur = ""; if (out.length >= MAX_CHUNKS) break; }
    cur += (cur ? "\n" : "") + l;
  }
  if (cur && out.length < MAX_CHUNKS) out.push(cur.slice(0, CHUNK * 1.5));
  return out.filter(shouldProof);
}

/* v5.07 · the same second reader also checks the SCIENCE of a lesson (every subject, every source). It never rewrites: it puts a visible note beside the line,
   so a wrong «correction» can never silently replace what the lecture said. */
export const MED_ADD = `

SECOND JOB, separate from "fixes" (English and numbers included): check the medical and scientific content, even when the text faithfully repeats a lecturer or a source. Look for: a reversed direction (increase/decrease, absorption/excretion), a wrong translation of a term, a false "all/none" generalisation, a wrong or imprecise definition, an English term or phrase written wrongly (give the correct form), a wrong dose, value or mechanism, a percentage, ratio or sum that disagrees with the values in the same text (recompute it), and a clinical action that would be unsafe or ineffective. Add to the same JSON: "med":[{"at":"3 to 10 consecutive words copied EXACTLY from the wrong line","right":"the correct fact in one short Arabic sentence, English terms in English"}]. Only errors you are sure of by established science; a simplification is not an error. None → "med":[].`;

/* v5.12 · the second reader also holds the LECTURE (input tokens only: same request, same time cap). It can now see what the sheet changed, misstated or dropped. */
export const SRC_CAP = 24000;
export const MED_SRC = `

The LECTURE TRANSCRIPT comes first, as reference (never rewrite it). With the same "med" key also report any line of the TEXT that contradicts or misstates what the lecture says: a number, a direction, a definition, an example given to a different concept. The transcript itself can be garbled or wrong: when it disagrees with established science, judge by science and say what the lecturer said.`;
export const MED_REF = `

REFERENCE EXTRACTS (official US label, NLM MedlinePlus, Europe PMC, Wikipedia) follow the transcript. They are a sanity check, never a source for the sheet. Report with "med" only a clear scientific conflict between the TEXT and an extract, and start "right" with «المرجع (name of the source):» then what the reference says. A US label may differ from local practice; a missing topic proves nothing.`;
export function proofParts(source, chunk, refs) {
  const s = String(source || "").trim().slice(0, SRC_CAP), r = String(refs || "").trim();
  return [...(s ? [{ text: `LECTURE TRANSCRIPT:\n${s}` }] : []), ...(r ? [{ text: `REFERENCE EXTRACTS:\n${r}` }] : []), { text: chunk }];
}

export function parseMed(raw) {
  const s = String(raw || "").replace(/```[a-z]*\n?|```/gi, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    return (Array.isArray(j.med) ? j.med : []).filter((m) => m && typeof m.at === "string" && typeof m.right === "string"
      && m.at.trim().length >= 8 && m.right.trim().length >= 8 && m.right.length <= 240 && !/[\n|]/.test(m.right)).slice(0, 6);
  } catch (e) { return []; }
}

/* the note goes at the END of the offending line: headings, lists, cards and tables keep their shape */
export function annotateMed(text, notes) {
  const src = String(text || "");
  if (!notes || !notes.length || /^\s*[\[{]/.test(src)) return { text: src, noted: 0 };
  const bare = (x) => String(x).replace(/[*=`#_]+/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const lines = src.split("\n");
  let noted = 0;
  for (const n of notes) {
    const at = bare(n.at);
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*#/.test(lines[i]) || lines[i].includes("⚠️") || !bare(lines[i]).includes(at)) continue;
      const note = ` (⚠️ تنبيه علمي، راجعه: ${n.right.trim()})`;
      lines[i] = /\|\s*$/.test(lines[i]) ? lines[i].replace(/\|\s*$/, `${note} |`) : lines[i] + note;
      noted++;      // every place the same wrong line is repeated (explanation, checklist, cards) carries the note
    }
  }
  return { text: lines.join("\n"), noted };
}

export function parseProof(raw) {
  const s = String(raw || "").replace(/```[a-z]*\n?|```/gi, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    return Array.isArray(j.fixes) ? j.fixes.filter((f) => f && typeof f.from === "string" && typeof f.to === "string").slice(0, MAX_FIXES) : [];
  } catch (e) { return []; }
}

/* colloquial words the app writes on purpose: a "correction" that changes one of them is a conversion to standard Arabic, not a spelling fix */
const DIALECT = new Set(["ده", "دي", "دول", "دلوقتي", "دلوقت", "عشان", "علشان", "كده", "كدة", "ايه", "إيه", "ازاي", "إزاي", "فين", "مين", "امتى", "إمتى", "ليه", "مش", "لسه", "لسة", "بتاع", "بتاعت", "بتاعة", "عايز", "عايزة", "عاوز", "عاوزة", "اللي", "الي", "هنا", "هناك", "برضه", "برضو", "بس", "اوي", "أوي", "خالص", "كمان", "يعني", "طب", "لو", "ممكن", "كتير", "شوية", "شويه", "قوي", "حاجة", "حاجه", "حاجات", "بيفكر", "بيشرح", "بيحل", "بيقول", "هيجي", "هنعمل", "بنعمل", "بتعمل", "بيعمل", "عامل", "زي", "ياه", "اه", "آه", "لأ", "لا"]);

function lev(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 9;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const maxEdit = (len) => (len <= 4 ? 1 : len <= 7 ? 2 : 3);
const prefixOnly = (a, b) => a.slice(1) === b || b.slice(1) === a || a.slice(2) === b || b.slice(2) === a;     // a dropped / added leading letter or two: dialect ↔ standard

/* → true when the correction is a spelling fix of the same words and nothing more */
export function acceptable(fix, text) {
  const from = String(fix.from || "").replace(/\s+/g, " ").trim(), to = String(fix.to || "").replace(/\s+/g, " ").trim();
  if (!from || from === to || !PHRASE.test(from) || !PHRASE.test(to)) return false;
  const a = from.split(" "), b = to.split(" ");
  if (a.length !== b.length) return false;
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    changed += 1;
    if (DIALECT.has(a[i]) || prefixOnly(a[i], b[i])) return false;
    if (lev(a[i], b[i]) > maxEdit(Math.max(a[i].length, b[i].length))) return false;
  }
  if (!changed) return false;
  return new RegExp(`(?<![${AR_LETTERS}])${from}(?![${AR_LETTERS}])`).test(text);
}

/* → { text, applied:[{from,to}] } */
export function applyProof(text, fixes) {
  let out = String(text || "");
  const applied = [];
  for (const f of fixes || []) {
    if (!acceptable(f, out)) continue;
    const from = f.from.replace(/\s+/g, " ").trim(), to = f.to.replace(/\s+/g, " ").trim();
    out = out.replace(new RegExp(`(?<![${AR_LETTERS}])${from}(?![${AR_LETTERS}])`, "g"), to);
    applied.push({ from, to });
    if (applied.length >= MAX_FIXES) break;
  }
  return { text: out, applied };
}

/* ───────────── v3.43 · F3: unresolved high-risk claims ride inside THIS request ─────────────
   No new request. The claims take room FROM the text chunk (its tail is simply left unproofed, as it already is beyond MAX_CHUNKS), so the request is never
   bigger than the one v3.42 sent for the same text. Small keys never reach here (smallKeyGate). Output: {"fixes":[…],"v":[[n,"T|F|U","correction only when F"]]}. */
let _ground = false;
export const setClaimsGrounding = (v) => { _ground = !!v; };     // OFF by default: whether grounding is free for the student's key was not testable in the build
export const claimsGrounding = () => _ground;
export const CLAIMS_SYSTEM_ADD = `\nSECOND TASK: after the text comes CLAIMS, numbered standalone sentences. Judge each from medical knowledge: T (true), F (false) or U (cannot tell; always allowed). Add "v":[[n,"T"|"F"|"U","corrected sentence, only for F",sourceIndex]] to the JSON. sourceIndex MUST be the 1-based index of a specific Google-grounded source that directly supports THIS claim; use 0 if no specific source supports it. Never reuse a source merely because it is reputable, and never invent a source index.`;
const MAX_CLAIM_CHARS = 1100, MAX_CLAIMS = 25;

export function foldClaims(chunks, claims) {
  const none = { chunks, claims: [], systemAdd: "" };
  if (!claims || !claims.length || !chunks.length) return none;
  const take = [];
  let block = "\n\nCLAIMS:";
  for (const c of claims.slice(0, MAX_CLAIMS)) {
    const line = `\n${take.length + 1}. ${c.text}`;
    if (block.length + line.length > MAX_CLAIM_CHARS) break;
    block += line; take.push(c);
  }
  if (!take.length) return none;
  const cost = block.length + CLAIMS_SYSTEM_ADD.length;
  const c0 = chunks[0];
  if (c0.length - cost < 400) return none;                                  // no room: the claims wait (verification is cut, the request never grows)
  let cut = c0.slice(0, c0.length - cost);
  const nl = cut.lastIndexOf("\n");
  if (nl > 200) cut = cut.slice(0, nl);
  return { chunks: [cut + block, ...chunks.slice(1)], claims: take, systemAdd: CLAIMS_SYSTEM_ADD };
}

export function parseVerdicts(raw) {
  const s = String(raw || "").replace(/```[a-z]*\n?|```/gi, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    return (Array.isArray(j.v) ? j.v : []).filter((x) => Array.isArray(x) && Number.isInteger(x[0]) && /^[TFU]$/.test(String(x[1]))).map((x) => ({ n: x[0], v: x[1], fix: typeof x[2] === "string" ? x[2].slice(0, 300) : "", sourceIndex: Number.isInteger(x[3]) && x[3] > 0 ? x[3] : null }));
  } catch (e) { return []; }
}
