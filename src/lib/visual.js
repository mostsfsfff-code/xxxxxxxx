/* ───────────── v3.92 · visual blocks for «التفصيص»: a comparison TABLE or a concept MAP, only when it earns its place ─────────────
   WHY THIS DESIGN (the cheapest way that keeps quality)
   • The model writes ONE small optional field, `visual`, in the same request that already writes the lesson: no extra request, no image, no JSON tree.
     A Markdown pipe table is the format LLMs write best and with the fewest tokens; a map is a title line + an indented bullet list (the hierarchy IS the indentation: no ids, no braces, no quotes).
     The field is EMPTY when nothing deserves a picture (an empty string costs ~2 tokens), and the instruction says that what it holds replaces prose instead of repeating it.
   • Everything visual — layout, colours, the staggered animation, collapse / highlight — is drawn HERE by code (rich.jsx + CSS): 0 tokens, nothing can overflow, a broken answer cannot break the screen.
   • THE WORTH GATE (this file) leans a little towards YES: a visual is kept when it holds a real comparison (≥ 2 rows × ≥ 3 value cells) or a real branching (≥ 3 branches, or ≥ 2 branches with ≥ 3 leaves);
     anything smaller than that is a list in disguise and is dropped. Caps shorten an over-long visual instead of rejecting it.
   • The stored text stays plain Markdown (a pipe table / «MAP:» + bullets), so copy, export, the library and the chat history keep reading it; parseBlocks lifts it into blocks for the screen.

   exports:  parseVisual · worthVisual · normalizeVisual · liftVisuals · VISUAL (the caps) */
import { fixText } from "./text.js";

export const VISUAL = Object.freeze({
  maxCols: 5, maxRows: 8, maxCell: 90,                   // table
  maxBranches: 8, maxLeaves: 5, maxLabel: 70,            // map
  minValueCells: 3, minRows: 2,                          // the lean worth gate (table)
  minBranches: 3, minBranchesWithLeaves: 2, minLeaves: 3,// the lean worth gate (map)
});

const SEP_CELL = /^:?-{2,}:?$/;
const clip = (s, n) => { const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const isPipeLine = (l) => /^\s*\|.*\|\s*$/.test(l) && (l.match(/(?<!\\)\|/g) || []).length >= 2;
const splitRow = (l) => { const t = l.trim().replace(/^\|/, "").replace(/\|$/, ""); return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim()); };

/* the lines of a table (header first, a separator row optional) → { kind:"table", head, rows } | null */
function parseTable(lines) {
  const rows = lines.filter(isPipeLine).map(splitRow).filter((r) => !r.every((c) => SEP_CELL.test(c) || c === ""));
  if (rows.length < 2 || rows[0].length < 2) return null;                  // a one-column pipe list is a list, not a table
  const cols = Math.min(VISUAL.maxCols, Math.max(2, rows[0].length));
  const fit = (r) => Array.from({ length: cols }, (_, i) => clip(r[i] || "", VISUAL.maxCell));      // a ragged row is padded / cut, never rejected
  const head = fit(rows[0]), body = rows.slice(1, 1 + VISUAL.maxRows).map(fit).filter((r) => r.some(Boolean));
  if (!body.length) return null;
  return { kind: "table", head, rows: body };
}

/* "MAP: Topic" + "- branch" + "  - leaf" lines → { kind:"map", root, branches:[{ label, leaves }] } | null  (any depth below a branch is flattened to leaves) */
function parseMap(lines) {
  const ls = lines.map((l) => l.replace(/\t/g, "  ")).filter((l) => l.trim());
  const head = ls.length ? /^\s*MAP\s*[:：]\s*(.+?)\s*$/i.exec(ls[0]) : null;
  if (!head) return null;
  const items = [];
  for (const l of ls.slice(1)) {
    const m = /^(\s*)(?:[-•*▸▹]|\d{1,2}[.)])\s+(.*\S)\s*$/.exec(l);
    if (m) items.push({ indent: m[1].length, text: m[2] });
  }
  if (!items.length) return null;
  const base = Math.min(...items.map((x) => x.indent)), branches = [];
  for (const it of items) {
    if (it.indent <= base || !branches.length) branches.push({ label: clip(it.text, VISUAL.maxLabel), leaves: [] });
    else branches[branches.length - 1].leaves.push(clip(it.text, VISUAL.maxLabel));
  }
  const kept = branches.slice(0, VISUAL.maxBranches).map((b) => ({ label: b.label, leaves: b.leaves.slice(0, VISUAL.maxLeaves) }));
  return kept.length >= 2 ? { kind: "map", root: clip(head[1], VISUAL.maxLabel), branches: kept } : null;
}

/* free text (the model's `visual` field, or a few lines of an explanation) → a visual, or null when it is neither shape */
export function parseVisual(text) {
  const lines = String(text == null ? "" : text).split("\n");
  const first = lines.find((l) => l.trim());
  if (!first) return null;
  if (/^\s*MAP\s*[:：]/i.test(first)) return parseMap(lines);
  return parseTable(lines);
}

/* the lean worth gate: is this a real comparison / a real branching? */
export function worthVisual(v) {
  if (!v) return false;
  if (v.kind === "table") {
    const valueCells = v.rows.reduce((t, r) => t + r.slice(1).filter(Boolean).length, 0);      // the first column only NAMES the rows
    const distinct = new Set(v.rows.map((r) => r.join("\u0001"))).size;
    return v.head.length >= 2 && v.rows.length >= VISUAL.minRows && valueCells >= VISUAL.minValueCells && distinct > 1;
  }
  if (v.kind === "map") {
    const n = v.branches.length, leaves = v.branches.reduce((t, b) => t + b.leaves.length, 0);
    return n >= VISUAL.minBranches || (n >= VISUAL.minBranchesWithLeaves && leaves >= VISUAL.minLeaves);
  }
  return false;
}

/* the canonical stored text: a real Markdown table (separator row included) / «MAP:» + bullets */
export function visualText(v) {
  if (!v) return "";
  if (v.kind === "table") {
    const row = (r) => `| ${r.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
    return [row(v.head), `|${v.head.map(() => " --- ").join("|")}|`, ...v.rows.map(row)].join("\n");
  }
  return [`MAP: ${v.root}`, ...v.branches.flatMap((b) => [`- ${b.label}`, ...b.leaves.map((l) => `  - ${l}`)])].join("\n");
}

/* the model's field → { kind, text } to put in the explanation, or null (empty / malformed / not worth a picture). Never throws. */
export function normalizeVisual(raw) {
  try {
    const t = fixText(String(raw == null ? "" : raw)).replace(/```[a-z]*\n?|```/gi, "").trim();
    if (!t || /^(none|n\/a|empty|لا يوجد|-)$/i.test(t)) return null;
    const v = parseVisual(t);
    return worthVisual(v) ? { kind: v.kind, text: visualText(v), visual: v } : null;
  } catch (e) { return null; }
}

/* a screen-side reader: the lines of an explanation → the same lines with every well-formed table / map replaced by ONE object { t:"table"|"map", s, … }.
   No worth gate here: what is stored was already judged; an old or hand-written pipe table simply renders as a table. A shape that does not parse stays as the plain lines it was. */
export function liftVisuals(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (isPipeLine(l)) {
      let j = i; while (j < lines.length && isPipeLine(lines[j])) j++;
      const v = parseTable(lines.slice(i, j));
      if (v) out.push({ t: "table", head: v.head, rows: v.rows, s: visualText(v) }); else out.push(...lines.slice(i, j));
      i = j - 1; continue;
    }
    if (/^\s*MAP\s*[:：]\s*\S/i.test(l)) {
      let j = i + 1; while (j < lines.length && /^\s*(?:[-•*▸▹]|\d{1,2}[.)])\s+\S/.test(lines[j])) j++;
      const v = parseMap(lines.slice(i, j));
      if (v) out.push({ t: "map", root: v.root, branches: v.branches, s: visualText(v) }); else out.push(...lines.slice(i, j));
      i = j - 1; continue;
    }
    out.push(l);
  }
  return out;
}
