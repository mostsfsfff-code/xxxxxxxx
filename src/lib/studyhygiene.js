/* ───────────── Study-lesson hygiene (v3.84.8) — deterministic, subject-independent ─────────────
   The prompt asks for the right shape; this layer makes the shape hold when a model (or the joining of studyHead / studySlice / studyTail parts) does not obey:
     1 · cleanMarkdown      raw «>» / «&gt;» quote markers, a stray unclosed «**», a heading with nothing under it
     2 · stripLeadingPersona  a greeting / role-play opening («أهلا بيك يا دكتور في عالم …», «Welcome to the world of …») is never part of a lesson
     3 · tightenMust        «✅ لازم تحفظ» is a cheat sheet: a line that only copies a sentence of «📚 الشرح من الصفر» is cut to its term + first clause, exact repeats go,
                            and a hard backstop stops a runaway list (the prompt asks for 10–15)
   Nothing here knows a lecture, a word or a name: it works on grammar (markers, greetings, overlap between two sections), so it holds for any discipline. */
import { debugLog } from "./debuglog.js";

const isHeading = (l) => /^\s*#{1,3}\s+\S/.test(l);

/* ── 1 · markdown that must never reach the screen raw ── */
export function cleanMarkdown(text, { final = true } = {}) {
  const lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
  const out = lines.map((raw, i) => {
    let l = raw.replace(/^(\s*)&gt;/, "$1>");
    const q = /^\s*((?:>[ \t]?)+)(.*)$/.exec(l);
    if (q) { const rest = q[2].trim(); l = rest ? `> ${rest}` : ""; }                    // «> > x» → «> x»; a lone «>» is no line at all
    const last = i === lines.length - 1;
    if ((final || !last) && ((l.match(/\*\*/g) || []).length % 2 === 1)) {
      const at = l.lastIndexOf("**");
      l = l.slice(0, at) + l.slice(at + 2);                                              // an unclosed «**» would print as two raw stars
    }
    return l;
  });
  if (!final) return out.join("\n");
  /* a heading with nothing under it (the next non-blank line is another heading, or the text ended) */
  const keep = out.map(() => true);
  for (let i = 0; i < out.length; i++) {
    if (!isHeading(out[i])) continue;
    let j = i + 1; while (j < out.length && !out[j].trim()) j++;
    if (j >= out.length || isHeading(out[j])) keep[i] = false;
  }
  return out.filter((_, i) => keep[i]).join("\n").replace(/\n{3,}/g, "\n\n");
}

/* ── 2 · no greeting, no role-play ── */
const END = "(?=[\\s,،!.:؟?\\-—]|$)";
const GREETING = new RegExp(
  `^[\\s>*_\\-•]*(?:(?:أهلا|اهلا|أهلاً|اهلاً|مرحبا|مرحبًا|مرحباً|هلا|صباح الخير|مساء الخير|السلام عليكم|يا مرحبا)${END}|(?:welcome|hello|hi|hey|dear)${END}|(?:بصفتي|بصفتك|كوني|أنا (?:مساعد|معلم|مدرس|دكتور|طبيب))${END}|as (?:an?|your) [\\w -]{0,30}(?:tutor|teacher|assistant|doctor|nurse|pharmacist|expert)${END})`, "iu");
export const isGreeting = (line) => { const t = String(line || ""); return t.trim().length > 0 && t.length <= 260 && !isHeading(t) && GREETING.test(t); };
export function stripLeadingPersona(text) {
  const lines = String(text == null ? "" : text).split("\n");
  let h = lines.findIndex(isHeading); if (h < 0) h = lines.length;
  const out = [];
  for (let i = 0; i < lines.length; i++) if (!(i < h && isGreeting(lines[i]))) out.push(lines[i]);
  /* the first body line right under the first heading */
  const hh = out.findIndex(isHeading);
  if (hh >= 0) { let j = hh + 1; while (j < out.length && !out[j].trim()) j++; if (j < out.length && isGreeting(out[j])) out.splice(j, 1); }
  return out.join("\n");
}

/* ── 3 · «✅ لازم تحفظ» = a high-yield cheat sheet, not a second explanation ── */
const AR_DIAC = /[\u064B-\u0652\u0640]/g;
const norm = (s) => String(s || "").toLowerCase().replace(/\*\*|__|[`>#]/g, " ").replace(AR_DIAC, "").replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const toks = (s) => new Set(norm(s).split(" ").filter((w) => w.length > 1));
const sectionBounds = (lines, re) => {
  const a = lines.findIndex((l) => isHeading(l) && re.test(l));
  if (a < 0) return null;
  let b = lines.length; for (let i = a + 1; i < lines.length; i++) if (isHeading(lines[i])) { b = i; break; }
  return [a, b];
};
const sentences = (s) => String(s || "").split(/(?<=[.!?؟؛])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
export const MUST_HARD_CAP = 20;
const CLAUSE_WORDS = 8;
export function tightenMust(text) {
  const lines = String(text == null ? "" : text).split("\n");
  const must = sectionBounds(lines, /✅/), basics = sectionBounds(lines, /📚/);
  if (!must) return text;
  const basicsSent = basics ? sentences(lines.slice(basics[0] + 1, basics[1]).join("\n")).map((s) => toks(s)).filter((t) => t.size >= 5) : [];
  const seen = new Set(); let kept = 0, tightened = 0, dropped = 0;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (i <= must[0] || i >= must[1]) { out.push(lines[i]); continue; }
    const l = lines[i];
    const m = /^(\s*(?:[-•*]|\d+[.)])\s+)(.*)$/.exec(l);
    if (!m) { out.push(l); continue; }                                                    // not a bullet: left alone
    const body = m[2], key = norm(body);
    if (!key || seen.has(key)) { dropped++; continue; }                                   // an exact repeat
    seen.add(key);
    if (kept >= MUST_HARD_CAP) { dropped++; continue; }                                   // runaway backstop (the prompt asks for 10–15)
    let line = l;
    const A = toks(body);
    if (A.size >= 6 && basicsSent.some((B) => { let c = 0; for (const w of A) if (B.has(w)) c++; return c / A.size >= 0.8; })) {
      /* a copy of an explanation sentence: keep «**term** — first clause», one terse line */
      const parts = body.split(/\s+[—–-]\s+|:\s+/);
      const head = parts[0], rest = parts.slice(1).join(" — ");
      const first = (rest || "").split(/[،,;؛.]/)[0].trim().split(/\s+/);
      const clause = first.slice(0, CLAUSE_WORDS).join(" ") + (first.length > CLAUSE_WORDS ? "…" : "");
      const short = rest ? `${head} — ${clause}` : body.split(/\s+/).slice(0, CLAUSE_WORDS + 4).join(" ") + "…";
      if (short.length < body.length * 0.85) { line = `${m[1]}${short}`; tightened++; }
    }
    kept++; out.push(line);
  }
  if (tightened || dropped) debugLog("study-must", { tightened, dropped, kept });
  return out.join("\n");
}

/* the one call used by the lesson composers; while streaming (final=false) only the always-safe steps run */
export function tidyStudy(text, { final = true, must = true } = {}) {
  if (typeof text !== "string" || !text) return text;
  let t = stripLeadingPersona(text);
  t = cleanMarkdown(t, { final });
  if (final && must) t = tightenMust(t);       // only for the study lesson: other intents have their own headings (a «✅ الحل» section is not a cheat sheet)
  return t;
}
