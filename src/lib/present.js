/* ───────────── lib/present.js · v3.99 · study view of the detailed explanation: decides HOW a block is shown, never WHAT it says (0 tokens; works on saved lessons too) ─────────────
   Nothing here rewrites, reorders or adds medical text; every function returns slices of the block's own string or a flag. */
import { closeBrackets } from "./blocks.js";

const ARROW = /\s*(?:→|⟶|➜|=>|->)\s*/;
const balanced = (s) => closeBrackets(s) === s && (s.match(/\*\*/g) || []).length % 2 === 0;

/* «label: A → B → C» (two arrows or more, short nodes) → { label, nodes } for a drawn sequence; anything else → null and the line stays as written.
   One arrow («↓ K⁺ → arrhythmia») stays text. «←» is left alone: in a mixed-direction line its meaning is not certain. */
export function chainOf(text) {
  const s = String(text || "").trim();
  if (s.includes("==") || s.includes("←") || s.split(ARROW).length < 3) return null;
  const at = s.search(ARROW), head = s.slice(0, at);
  const cut = /^(.*?(?:[:：]\*{0,2}|\s[—–]))\s+(?=\S)/.exec(head);
  const label = cut ? cut[1].replace(/\s*[:：—–](\*{0,2})$/, "$1").trim() : "";
  const nodes = s.slice(cut ? cut[0].length : 0).split(ARROW).map((x) => x.trim());
  if (nodes.length < 3 || nodes.some((n) => !n || n.length > 90 || /[.!?؟؛;]\s/.test(n) || !balanced(n)) || !balanced(label)) return null;
  return { label, nodes };
}

/* the section a heading opens, told by the emoji the app itself writes (prompts.js HEADINGS) */
const KINDS = [["🎯", "ask"], ["🔤", "decode"], ["📚", "basics"], ["🧠", "steps"], ["🔍", "options"], ["✅", "answer"], ["🔁", "vary"], ["📊", "visual"], ["🗺", "visual"], ["🔀", "visual"], ["⏱", "visual"], ["📈", "visual"], ["🗣", "memo"]];
export const sectionKind = (h) => (KINDS.find(([e]) => String(h || "").trim().startsWith(e)) || [])[1] || "";

/* for every block: the index of the heading block that owns it (-1 before the first heading), and the headings */
export function outline(blocks) {
  const owner = [], heads = [];
  let cur = -1;
  blocks.forEach((b, i) => { if (b.t === "h") { cur = i; heads.push({ i, title: b.s, kind: sectionKind(b.s) }); } owner.push(cur); });
  return { owner, heads };
}

/* «اختبر نفسك»: the option's own text without its verdict mark and without the reason that follows the first « — » */
export function questionOnly(s) {
  const t = String(s || "").replace(/\s*[✅❌✔✘]️?\s*/gu, " ").trim();
  const head = t.split(/\s[—–]\s/)[0];
  return closeBrackets((head.match(/\*\*/g) || []).length % 2 ? `${head}**` : head);
}
/* only worth offering when the options carry verdicts */
export const canSelfTest = (blocks, { owner, heads }) => {
  const opts = new Set(heads.filter((h) => h.kind === "options").map((h) => h.i));
  return blocks.filter((b, i) => b.t === "li" && b.v && opts.has(owner[i])).length >= 2;
};
