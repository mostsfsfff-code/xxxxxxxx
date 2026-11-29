/* ───────────── lib/cardtitle.js · a library card is titled by its SUBJECT, never by the prompt's own template (v3.84.5) ─────────────
   ROOT CAUSE: a saved question no longer stores a transcript of itself (text.js bodyLine), so its card title was cut from the first line of the explanation.
   That line is the FIRST bullet of «السؤال بيسأل عن إيه؟» = the item type + what the examiner wants («MCQ … and what the examiner wants»).
   The SECOND bullet is the subject area (exam_topic) — the thing a title should say.
     examTopicOf(explanation)   → the short subject line, "" when the explanation has none
     stripGeneric(text)         → the text without «MCQ», «Multiple choice question», «and what the examiner wants», «Question type and goal:» …
     cardTitle(q)               → what the card shows (an auto title becomes the subject; a title the student typed is never touched) */

export const titleFrom = (text) => {
  const first = (text || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  if (!first) return "سؤال بدون عنوان";
  return first.length > 56 ? first.slice(0, 54).trimEnd() + "…" : first;
};
export const NO_TITLE = "سؤال بدون عنوان";

const LABEL = /(?:question\s+type(?:\s*(?:and|&|\/|,)\s*(?:the\s+)?(?:goal|what\s+the\s+examiner\s+wants?))?|exam\s+topic(?:\s+category)?|topic\s+category)\s*[:：]\s*/gi;
const KIND = /\b(?:MCQs?|SATA|multiple[\s-]*choice(?:\s+questions?)?|select[\s-]*all[\s-]*that[\s-]*apply(?:\s+questions?)?)\b/gi;
const GOAL = /[\s,;:،—–-]*(?:and\s+)?what\s+the\s+examiner\s+(?:wants?|is\s+(?:asking|looking)\s+for)\b[^,.;—–\n]*/gi;
const EDGE = /^[\s,;:،—–\-/|.]+|[\s,;:،—–\-/|]+$/g;

export function stripGeneric(s) {
  let t = String(s == null ? "" : s).replace(/\*\*|==|[#>`]/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(LABEL, " ").replace(GOAL, " ").replace(KIND, " ");
  t = t.replace(/\(\s*\)|«\s*»|\[\s*\]/g, " ").replace(/\s+/g, " ").replace(EDGE, "").trim();
  const open = (t.match(/\(/g) || []).length, close = (t.match(/\)/g) || []).length;          // «MCQ (…) ,» may leave a lone bracket behind
  if (open > close) t = t.replace(/\(/, "").trim(); else if (close > open) t = t.replace(/\)(?![\s\S]*\))/, "").trim();
  return t.replace(EDGE, "").trim();
}
const hasLetters = (s) => /[\p{L}\p{N}]/u.test(s || "");
const clip = (t, n = 56) => (t.length > n ? t.slice(0, n - 2).replace(/\s+\S*$/, "").trimEnd() + "…" : t);

const ASK_HEAD = /^##\s*(?:🎯\s*)?(?:السؤال بيسأل عن إيه[؟?]?|What is the question asking\??)\s*$/im;
/* the subject area of the item: the 2nd bullet of the «ask» section (or the bullet that still carries the «Exam topic category:» label) */
export function examTopicOf(explanation) {
  const text = String(explanation || "").replace(/\r/g, "");
  const m = ASK_HEAD.exec(text);
  if (!m) return "";
  const body = text.slice(m.index + m[0].length).split("\n");
  const lines = [];
  for (const l of body) { if (/^\s*##\s/.test(l)) break; if (l.trim()) lines.push(l.trim()); }
  const bullets = lines.map((l) => /^[-•*]\s+(.*)$/.exec(l)).filter(Boolean).map((x) => x[1]);
  const pool = bullets.length ? bullets : lines;
  const labelled = pool.find((b) => /exam\s+topic(?:\s+category)?\s*[:：]/i.test(b));
  const pick = labelled || (pool.length >= 2 ? pool[1] : "");
  const topic = stripGeneric(pick);
  return hasLetters(topic) ? clip(topic) : "";
}

/* a title is «auto» when the app made it (never when the student typed it): the saved flag, or — for older cards — a title equal to what the app would have cut */
export function isAutoTitle(q) {
  if (!q) return true;
  if (q.titleAuto === true) return true;
  if (q.titleAuto === false) return false;
  const t = String(q.title || "").trim();
  if (!t || t === NO_TITLE) return true;
  if (stripGeneric(t) !== t.replace(/\s+/g, " ").trim()) return true;                       // it carries a template label / «MCQ» / «what the examiner wants»
  const cut = (x) => titleFrom(x);
  return t === cut(q.original_question_text) || t === cut(bodyOf(q.explanation));
}
const bodyOf = (explanation) => String(explanation || "").split("\n").map((l) => l.trim())
  .find((l) => l && !/^#{1,6}\s/.test(l) && !/^[-*_=]{3,}$/.test(l) && !/^===/.test(l) ? true : false)
  ?.replace(/^[>\-*\s]+/, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim() || "";

export function cardTitle(q) {
  if (!q) return NO_TITLE;
  const raw = String(q.title || "").trim();
  if (q.kind === "lesson") return raw || NO_TITLE;
  if (!isAutoTitle(q)) return raw;                                                         // a title the student typed stays exactly as typed
  const topic = stripGeneric(q.exam_topic) || examTopicOf(q.explanation);
  if (hasLetters(topic)) return clip(topic);
  const cleaned = stripGeneric(raw);                                                        // the smart fallback: the old title without the generic words
  return hasLetters(cleaned) ? clip(cleaned) : (raw && !/^MCQ$/i.test(raw) ? raw : NO_TITLE);
}
