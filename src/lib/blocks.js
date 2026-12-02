/* ───────────── lib/blocks.js · the explanation text → blocks, with whole list items (v3.84.5) ─────────────
   ROOT CAUSE of the split steps / the lonely closing bracket: parseBlocks cut the text line by line. A numbered step the model wrapped over two lines became a step + an orphan
   paragraph, and a bracket opened in one line and never closed turned the whole line's bidi order inside out («)dysreflexia» pushed to the far left).
   · a plain line that follows a numbered item with no blank line between is a CONTINUATION of that item (a bullet too, when its brackets are still open)
   · every numbered / bullet item is normalised: any line break inside it becomes ONE space, runs of spaces collapse, and a bracket that was opened and never closed is closed */
import { fixText } from "./text.js";
import { hasArabic } from "./parse.js";
import { liftVisuals } from "./visual.js";

const CLOSER = { "(": ")", "[": "]", "{": "}", "«": "»", "（": "）" };
const CLOSERS = new Set(Object.values(CLOSER));

/* append the closing bracket of every opening bracket that was never closed ( «(الجرعة 5 mg» → «(الجرعة 5 mg)» ). A closing bracket with no opener (the «A)» / «1)» of a list marker) is left alone. */
export function closeBrackets(s) {
  const text = String(s == null ? "" : s);
  const stack = [];
  for (const ch of text) {
    if (CLOSER[ch]) stack.push(CLOSER[ch]);
    else if (CLOSERS.has(ch)) { const i = stack.lastIndexOf(ch); if (i >= 0) stack.length = i; }
  }
  return stack.length ? text + stack.reverse().join("") : text;
}
export const hasOpenBracket = (s) => closeBrackets(s) !== String(s == null ? "" : s);

/* one list item → one line, brackets closed */
export function normalizeItem(s) {
  return closeBrackets(String(s == null ? "" : s).replace(/\s*\n\s*/g, " ").replace(/[ \t\u00A0]{2,}/g, " ").trim());
}


/* ───────── v3.84.6 · list integrity + dash clean-up ─────────
   1 · «1. A … 2. B … 3. C» written on ONE line became item 1 holding all three steps → splitInlineSteps cuts it at each SEQUENTIAL marker (2 after 1, 3 after 2: «2.5 mg» and «ECG 12 leads» are never cut)
   2 · a line that starts with a list marker is always its own item: it is never glued to the previous one (the continuation rule is for plain lines only)
   3 · a lone «-» / «•», a dangling « -» at the end of a paragraph or an option's reasoning, and a spaced « - » between two phrases (→ « — ») are cleaned */
export function splitInlineSteps(line) {
  const l = String(line == null ? "" : line);
  const first = /^\s*(\d{1,2})[.)]\s+\S/.exec(l);
  if (!first) return [l];
  const parts = [];
  let n = parseInt(first[1], 10), start = 0, from = first[0].length;
  for (;;) {
    const next = n + 1;
    const re = new RegExp(`(?:^|(?<=[\\s.!?؟؛:)\\]]))${next}[.)]\\s+(?=[A-Za-z\\u0621-\\u064A*(«"])`, "g");
    re.lastIndex = from;
    const m = re.exec(l);
    if (!m) break;
    parts.push(l.slice(start, m.index).trim());
    start = m.index; from = m.index + m[0].length; n = next;
  }
  parts.push(l.slice(start).trim());
  return parts.filter(Boolean);
}
const AR_LET = "\\u0621-\\u064A";
const TRAIL_DASH = new RegExp(`(?:\\s+[-–—]+|(?<=[.!?؟؛:)\\]*A-Za-z0-9${AR_LET}])[-–—]+)\\s*$`);
export function cleanDashes(s) {
  let t = String(s == null ? "" : s);
  t = t.replace(/(?<=\S)[ \t]+-[ \t]+(?=\S)/g, (m, off) => (/\d$/.test(t.slice(0, off)) && /^\s*-\s*\d/.test(t.slice(off)) ? m : " — "));   // «A - B» → «A — B»; «5 - 10» stays a range
  for (let i = 0; i < 3 && TRAIL_DASH.test(t); i++) t = t.replace(TRAIL_DASH, "");                                              // «reason -» / «reason —» / «reason-»
  return t.trim();
}
const ORPHAN_LINE = /^[-–—•*]+$/;
/* → the quote's text when the line is a Markdown block quote (standard «^\s*>\s+» and the lenient forms models write), "" for an empty one, null when it is no quote.
   Quote markers inside a list marker count too. A «>» that is an operator in the middle of a sentence («pH > 7.4») is never touched: only a LEADING marker is. */
export function quoteText(line) {
  const l = String(line == null ? "" : line);
  const m = /^\s*(?:(?:[-•*]|\d{1,2}[.)])\s+)?((?:(?:>|&gt;)[ \t]?)+)(.*)$/.exec(l);
  return m ? m[2].trim() : null;
}

export function parseBlocks(text) {
  const out = [];
  let gap = false;
  /* v3.92 · a well-formed pipe table / «MAP:» list becomes ONE visual block (lib/visual.js) before the line-by-line pass; everything else is read exactly as before */
  liftVisuals(fixText(text || "").split("\n")).flatMap((raw) => (typeof raw === "string" ? splitInlineSteps(raw.trim()) : [raw])).forEach((raw) => {
    if (typeof raw === "object") { out.push(raw); gap = false; return; }
    const l = raw.trim();
    if (!l || ORPHAN_LINE.test(l)) { if (!l) gap = true; return; }
    const afterGap = gap; gap = false;
    const last = out[out.length - 1];
    let m;
    const q = quoteText(l);                                    // v3.84.8: «> x», «>x», «> > x», «&gt; x», «- > x», «1. > x» are ALL a quote; the marker itself is never shown
    if (q !== null) { if (q) out.push({ t: "quote", s: q }); else gap = true; }       // a lone «>» is only a blank line
    else if ((m = l.match(/^#{1,3}\s+(.*)$/))) out.push({ t: "h", s: m[1] });
    else if ((m = l.match(/^[-•*]\s+(.*)$/))) out.push({ t: "li", s: m[1], v: null });
    else if ((m = l.match(/^(\d{1,2})[.)]\s+(.*)$/))) out.push({ t: "num", n: m[1], s: m[2] });
    else if (/^💡/.test(l)) out.push({ t: "tip", s: l });
    else if (last && last.t === "quote" && hasArabic(l)) out.push({ t: "trans", s: l });
    else if (last && !afterGap && (last.t === "num" || (last.t === "li" && hasOpenBracket(last.s)))) last.s = `${last.s} ${l}`;   // the same item, wrapped
    else out.push({ t: "p", s: l });
  });
  for (const b of out) if (b.t === "p" || b.t === "li" || b.t === "num" || b.t === "trans" || b.t === "quote") b.s = cleanDashes(b.s);
  for (const b of out) {
    if (b.t !== "num" && b.t !== "li") continue;
    b.s = normalizeItem(b.s);
    if (b.t === "li") { const ok = /✅/.test(b.s), no = /❌/.test(b.s); b.v = ok && !no ? "ok" : no && !ok ? "no" : null; }
  }
  return out;
}
