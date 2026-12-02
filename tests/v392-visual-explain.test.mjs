/* v3.92 · «التفصيص» with visual blocks: a comparison table / a concept map, only when they earn their place.
   The model writes ONE optional field (`visual`); code judges (lean worth gate), draws and animates it. Paths are built with fileURLToPath / path.join. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as V from "../src/lib/visual.js";
import { parseBlocks } from "../src/lib/blocks.js";
import { composeLesson } from "../src/lib/one-call-check.js";
import { FIELDS, makeSchema } from "../src/lib/one-call.js";
import { buildOneCallPrompt, headingsFor, VISUAL_RULE } from "../src/lib/prompts.js";
import { estimateTokens } from "../src/lib/router.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(path.join(HERE, "..", "src", ...p.split("/")), "utf8");

const TABLE = `| | Heparin | Warfarin |
| --- | --- | --- |
| Onset | فوري | بطيء 3-5 أيام |
| Monitor | aPTT | INR |
| Antidote | Protamine | Vitamin K |`;
const MAP = `MAP: Shock
- Hypovolemic
  - نزيف
  - حروق
- Cardiogenic
  - MI
- Distributive
  - Sepsis
    - Anaphylaxis`;

/* ── parsing ── */
test("parseVisual: a pipe table (separator optional, ragged rows padded, escaped pipes kept, caps applied)", () => {
  const t = V.parseVisual(TABLE);
  assert.equal(t.kind, "table"); assert.deepEqual(t.head, ["", "Heparin", "Warfarin"]); assert.equal(t.rows.length, 3); assert.deepEqual(t.rows[1], ["Monitor", "aPTT", "INR"]);
  const noSep = V.parseVisual("| a | b |\n| x | y |\n| z |");
  assert.deepEqual(noSep.rows, [["x", "y"], ["z", ""]], "a one-cell row is padded, not a reason to drop the table");
  assert.equal(V.parseVisual("| a | b |\n| x \\| y | z |").rows[0][0], "x | y");
  const big = V.parseVisual(["| " + Array.from({ length: 9 }, (_, i) => "c" + i).join(" | ") + " |", ...Array.from({ length: 20 }, () => "| " + Array.from({ length: 9 }, () => "w".repeat(200)).join(" | ") + " |")].join("\n"));
  assert.equal(big.head.length, V.VISUAL.maxCols); assert.equal(big.rows.length, V.VISUAL.maxRows); assert.ok(big.rows[0].every((c) => c.length <= V.VISUAL.maxCell));
  assert.equal(V.parseVisual("not a table"), null); assert.equal(V.parseVisual(""), null); assert.equal(V.parseVisual("| only header |"), null);
});
test("parseVisual: a MAP (indent = hierarchy, deeper levels flattened into leaves, caps applied)", () => {
  const m = V.parseVisual(MAP);
  assert.equal(m.kind, "map"); assert.equal(m.root, "Shock"); assert.deepEqual(m.branches.map((b) => b.label), ["Hypovolemic", "Cardiogenic", "Distributive"]);
  assert.deepEqual(m.branches[2].leaves, ["Sepsis", "Anaphylaxis"]);
  const many = V.parseVisual("MAP: T\n" + Array.from({ length: 12 }, (_, i) => `- b${i}\n` + Array.from({ length: 9 }, (_, j) => `  - l${j}`).join("\n")).join("\n"));
  assert.equal(many.branches.length, V.VISUAL.maxBranches); assert.ok(many.branches.every((b) => b.leaves.length === V.VISUAL.maxLeaves));
  assert.equal(V.parseVisual("MAP: T\n- only one"), null, "one branch is not a map");
  assert.equal(V.parseVisual("MAP:\n- a\n- b"), null);
});

/* ── the lean worth gate ── */
test("worthVisual: leans a little towards YES — 2 rows × 3 value cells and 3 branches (or 2 with 3 leaves) pass; a list in disguise does not", () => {
  const T = (rows, head = ["", "A", "B"]) => ({ kind: "table", head, rows });
  assert.equal(V.worthVisual(T([["x", "1", "2"], ["y", "3", ""]])), true, "the smallest real comparison: 2 options × 2 attributes (3 value cells)");
  assert.equal(V.worthVisual(T([["x", "1", "2"]])), false, "one row");
  assert.equal(V.worthVisual(T([["x", "1", ""], ["y", "", ""]])), false, "fewer than 3 value cells");
  assert.equal(V.worthVisual(T([["x", "1"], ["y", "2"], ["z", "3"]], ["", "A"])), true, "a 3-row classification with one value column");
  assert.equal(V.worthVisual(T([["x", "1", "2"], ["x", "1", "2"]])), false, "identical rows");
  const M = (n, l) => ({ kind: "map", root: "r", branches: Array.from({ length: n }, (_, i) => ({ label: "b" + i, leaves: Array.from({ length: i ? 0 : l }, (_, j) => "l" + j) })) });
  assert.equal(V.worthVisual(M(3, 0)), true); assert.equal(V.worthVisual(M(2, 3)), true); assert.equal(V.worthVisual(M(2, 2)), false); assert.equal(V.worthVisual(M(2, 0)), false);
  assert.equal(V.worthVisual(null), false);
});

/* ── the model's field → the stored text ── */
test("normalizeVisual: empty / «none» / fences / malformed → null, never a throw; a worthy visual → canonical Markdown that normalizes to itself", () => {
  for (const x of ["", "  ", null, undefined, "none", "N/A", "لا يوجد", "just words", "| a |", "MAP: x", 12]) assert.equal(V.normalizeVisual(x), null, String(x));
  const a = V.normalizeVisual("```markdown\n" + TABLE + "\n```");
  assert.equal(a.kind, "table"); assert.match(a.text, /^\| {2}\| Heparin \| Warfarin \|\n\| --- \| --- \| --- \|\n/);
  assert.equal(V.normalizeVisual(a.text).text, a.text, "idempotent");
  const b = V.normalizeVisual(MAP);
  assert.equal(b.kind, "map"); assert.equal(V.normalizeVisual(b.text).text, b.text);
  assert.equal(V.normalizeVisual("| a | b |\n| x | y |"), null, "1 row × 1 value cell is not worth a picture");
});

/* ── the screen side ── */
test("parseBlocks: a table and a map become ONE block each, the text around them is read exactly as before", () => {
  const text = `## 🧠 نفكّر خطوة خطوة\n1. خطوة أولى\n\n## 📊 مقارنة سريعة\n${TABLE}\n\n- نقطة بعد الجدول\n\n## 🗺️ خريطة المفهوم\n${MAP}\n\nفقرة ختام`;
  const b = parseBlocks(text);
  assert.deepEqual(b.map((x) => x.t), ["h", "num", "h", "table", "li", "h", "map", "p"]);
  const t = b.find((x) => x.t === "table"), m = b.find((x) => x.t === "map");
  assert.equal(t.rows.length, 3); assert.equal(t.head[1], "Heparin"); assert.equal(m.branches.length, 3); assert.equal(m.branches[0].leaves.length, 2);
  assert.ok(t.s && m.s, "a stable `s` so the memoised block re-renders only when it changes");
  const plain = "## عنوان\n- نقطة\n1. خطوة\n\nفقرة | فيها | علامة";
  assert.deepEqual(parseBlocks(plain).map((x) => x.t), ["h", "li", "num", "p"], "a stray pipe in a sentence is not a table");
  assert.deepEqual(parseBlocks("| a |\n| b |").map((x) => x.t).every((x) => x !== "table"), true, "a one-column pipe list stays text");
  assert.deepEqual(parseBlocks("MAP: x\n- only").map((x) => x.t).includes("map"), false);
});

/* ── the pipeline ── */
const base = () => Object.fromEntries(FIELDS.map((k) => [k, ""]));
test("composeLesson: the visual goes between «لو السؤال اتغيّر» and the memo, under its own heading; empty / unworthy → the explanation is exactly what it was", () => {
  const H = headingsFor([]);
  const out = { ...base(), answer_letter: "B", short_rationale: "x", why_ar: "y", steps: "1. a\n2. b", vary: "- لو اتغيّر **X** هتبقى **Y**", memo: "" };
  const without = composeLesson(out, H, { tier: "medium", stem: "" });
  for (const v of ["", "none", "| a | b |\n| x | y |"]) assert.equal(composeLesson({ ...out, visual: v }, H, { tier: "medium", stem: "" }).explanation, without.explanation);
  assert.equal(without.visual, null);
  const t = composeLesson({ ...out, visual: TABLE }, H, { tier: "medium", stem: "" });
  assert.equal(t.visual, "table");
  assert.ok(t.explanation.indexOf(H.vary) < t.explanation.indexOf(H.compare) && t.explanation.indexOf(H.compare) < t.explanation.indexOf("| Onset"));
  assert.ok(t.explanation.startsWith(without.explanation.split("\n\n")[0]));
  const m = composeLesson({ ...out, visual: MAP }, H, { tier: "medium", stem: "" });
  assert.equal(m.visual, "map"); assert.ok(m.explanation.includes(H.map + "\nMAP: Shock"));
  assert.deepEqual(parseBlocks(t.explanation).filter((x) => x.t === "table").length, 1, "what compose stores is what the screen draws");
  assert.deepEqual(parseBlocks(m.explanation).filter((x) => x.t === "map").length, 1);
  assert.ok(H.compare && H.map && headingsFor(["en"]).compare && headingsFor(["en"]).map, "both languages have the headings");
});
test("schema and prompt: `visual` is a flat string field after «vary»; the instruction is short and leans to YES only with a real comparison / classification", () => {
  assert.ok(FIELDS.includes("visual") && FIELDS.indexOf("visual") === FIELDS.indexOf("vary") + 1 && FIELDS.indexOf("visual") < FIELDS.indexOf("memo"));
  const s = makeSchema(); assert.deepEqual(s.properties.visual, { type: "STRING" }); assert.ok(s.required.includes("visual") && s.propertyOrdering.includes("visual"));
  const sys = buildOneCallPrompt({ profile: null, history: [], extra: "", chips: [], tier: "medium", words: 400 }).system;
  assert.ok(sys.includes(VISUAL_RULE) && /- visual: EMPTY unless/.test(sys));
  assert.ok(!/No tables/.test(sys) && /table or a map only inside the visual part/.test(sys), "the old «no tables» layout rule no longer contradicts it");
  assert.match(VISUAL_RULE, /rather than leave it empty/); assert.match(VISUAL_RULE, /plain one-fact question leave it empty/); assert.match(VISUAL_RULE, /replaces prose/);
  const cost = estimateTokens(VISUAL_RULE, [{ text: "" }], 0);
  assert.ok(cost <= 210, `the instruction costs ${cost} tokens`);
  assert.match(read("lib/prompts.js"), /- No tables, no HTML\.`;/, "the other (legacy / lesson) prompts keep their rule");
});

/* ── source-level guarantees (paths via fileURLToPath) ── */
test("rich.jsx / CSS: the components exist, nothing injects HTML, only transform + opacity animate, reduced motion switches every animation off", () => {
  const rich = read("components/rich.jsx"), css = readFileSync(path.join(HERE, "..", "src", "motion-plus.css"), "utf8");
  assert.match(rich, /function VisTable/); assert.match(rich, /function VisMap/); assert.match(rich, /case "table":[\s\S]*VisTable/); assert.match(rich, /case "map":[\s\S]*VisMap/);
  assert.ok(!/dangerouslySetInnerHTML/.test(rich), "cells are text nodes, never HTML");
  assert.match(rich, /aria-expanded/); assert.match(rich, /scope="col"/);
  for (const k of ["vzRow", "vzPop", "vzSlide", "vzGrow"]) {
    const body = new RegExp(`@keyframes ${k}\\s*\\{([\\s\\S]*?\\})\\s*\\}`).exec(css);
    assert.ok(body, k); assert.ok(!/(?:width|height|top|left|margin|padding)\s*:/.test(body[1]), `${k} animates only transform / opacity`);
  }
  const rm = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  for (const sel of [".vz-table tbody tr", ".vz-root", ".vz-branch", ".vz-leaves li"]) assert.ok(rm.includes(sel), sel);
  assert.match(css, /:root\[data-theme="dark"\] \{ --vz-1/);
  assert.ok(!/localStorage|sessionStorage/.test(rich.slice(rich.indexOf("function VisTable"), rich.indexOf("function Block"))));
});
