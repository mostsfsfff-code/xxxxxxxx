/* v3.99 · study view of the detailed explanation: new visual shapes, nothing cut, sequences drawn only from what is written, the self test hides verdicts. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as V from "../src/lib/visual.js";
import * as P from "../src/lib/present.js";
import { parseBlocks } from "../src/lib/blocks.js";
import { composeLesson } from "../src/lib/one-call-check.js";
import { FIELDS } from "../src/lib/one-call.js";
import { headingsFor, VISUAL_RULE } from "../src/lib/prompts.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(path.join(HERE, "..", "src", ...p.split("/")), "utf8");
const FLOW = "FLOW: DKA\n- **Insulin** deficiency\n- Lipolysis ↑\n- ? K⁺ < 3.3 mEq/L\n  - Yes: give **K⁺** first, hold insulin\n  - No: insulin 0.1 units/kg/h";
const TIME = "TIMELINE: MI markers\n- 3-6 h | **Troponin** starts to rise\n- 12-24 h | Troponin peaks\n- 7-10 days | returns to normal";
const CHART = "CHART: Burn surface\n- Head | 9%\n- Each arm | 9%\n- Each leg | 18%";

test("the three new shapes: parsed, kept verbatim, idempotent, and drawn as one block each", () => {
  for (const [src, kind] of [[FLOW, "flow"], [TIME, "timeline"], [CHART, "chart"]]) {
    const n = V.normalizeVisual(src);
    assert.equal(n.kind, kind); assert.equal(V.normalizeVisual(n.text).text, n.text);
    const words = (s) => s.replace(/^(FLOW|TIMELINE|CHART):/, "").split(/[\s|?-]+/).filter(Boolean);
    for (const w of words(src)) assert.ok(n.text.includes(w), `${kind} lost «${w}»`);
    assert.deepEqual(parseBlocks(`## x\n${n.text}\n\nنص`).map((b) => b.t), ["h", kind, "p"]);
  }
  const f = V.parseVisual(FLOW);
  assert.equal(f.steps[2].q, true); assert.equal(f.steps[2].kids.length, 2);
});
test("too small or not fully understood → not drawn, and on screen the lines stay as written", () => {
  assert.equal(V.normalizeVisual("FLOW: x\n- a\n- b"), null);
  assert.equal(V.normalizeVisual("TIMELINE: x\n- a | b\n- c | d"), null);
  assert.equal(V.normalizeVisual("TIMELINE: x\n- a | b\n- no separator\n- e | f"), null);
  assert.ok(parseBlocks("TIMELINE: x\n- a | b\n- no separator").every((b) => b.t !== "timeline"));
  assert.ok(parseBlocks("Timeline: the disease starts early\n- a\n- b").every((b) => b.t !== "timeline"), "prose is not a block");
});
test("a chart is drawn only for comparable plain numbers; otherwise the same values become a table", () => {
  assert.equal(V.barValue("1,500 mg").n, 1500); assert.equal(V.barValue("0.5 mg/dL").unit, "mg/dL");
  for (const bad of ["<5", "10-20 mg", "~3", "-4", "high", "5 to 10"]) assert.equal(V.barValue(bad), null, bad);
  for (const body of ["- a | 5 mg\n- b | 2 g", "- a | 10-20\n- b | 30"]) {
    const n = V.normalizeVisual(`CHART: t\n${body}`);
    assert.equal(n.kind, "table");
    for (const v of body.split("\n").map((l) => l.split("| ")[1])) assert.ok(n.text.includes(v), v);
  }
});
test("nothing is cut on the way to the student: long cells, many rows and branches, map depth", () => {
  const long = "a very long cell ".repeat(10).trim();
  const table = ["| k | a | b | c | d | e |", ...Array.from({ length: 12 }, (_, i) => `| r${i} | ${long} | 2 | 3 | 4 | last${i} |`)].join("\n");
  const t = V.normalizeVisual(table);
  assert.ok(t.text.includes(long) && t.text.includes("last11") && !t.text.includes("…"));
  const map = "MAP: Shock\n" + Array.from({ length: 10 }, (_, i) => `- b${i}\n  - leaf\n    - deeper${i}`).join("\n");
  const m = V.normalizeVisual(map);
  assert.ok(m.text.includes("    - deeper9"), "a child of a leaf stays its child");
  assert.deepEqual(parseBlocks(m.text)[0].branches[0].depth, [0, 1]);
  assert.equal(V.normalizeVisual("MAP: x\n- a\n- b\n- c\nan important warning"), null);
});
test("chainOf: only a written chain of 3+ short stages; every stage is a slice of the line", () => {
  const c = P.chainOf("**Mechanism:** ↓ Insulin → ↑ lipolysis → ketones → **acidosis** (pH < 7.3)");
  assert.equal(c.label, "**Mechanism**"); assert.equal(c.nodes.length, 4);
  assert.equal(c.nodes[3], "**acidosis** (pH < 7.3)");
  for (const s of ["↓ K⁺ → arrhythmia", "A ← B ← C", "A → B. Then check → C", "==🔗 x → y → z==", `${"x".repeat(100)} → b → c`, "(a → b) → c → d"]) assert.equal(P.chainOf(s), null, s);
});
test("self test: the verdict mark and the reason are hidden, the option text stays; offered only with marked options", () => {
  assert.equal(P.questionOnly("**A) Give insulin first** ✅ — لأن كذا"), "**A) Give insulin first**");
  assert.equal(P.questionOnly("**B) Hold K⁺ ❌ — reason**"), "**B) Hold K⁺**");
  const H = headingsFor([]);
  const b = parseBlocks(`${H.ask}\n- x\n\n${H.options}\n- **A) a** ✅ — y\n- **B) b** ❌ — z`);
  const o = P.outline(b);
  assert.deepEqual(o.heads.map((h) => h.kind), ["ask", "options"]); assert.equal(P.canSelfTest(b, o), true);
  assert.equal(P.canSelfTest(b.slice(0, 2), P.outline(b.slice(0, 2))), false);
  for (const chips of [[], ["en"]]) for (const [k, h] of Object.entries(headingsFor(chips))) assert.ok(P.sectionKind(h.replace(/^## /, "")), k);
});
test("compose + prompt: each new shape gets its own heading; the instruction stays short", () => {
  const base = { ...Object.fromEntries(FIELDS.map((k) => [k, ""])), answer_letter: "B", short_rationale: "x", why_ar: "y" };
  const H = headingsFor([]);
  for (const [src, key] of [[FLOW, "flow"], [TIME, "timeline"], [CHART, "chart"]]) {
    const r = composeLesson({ ...base, visual: src }, H, { tier: "medium", stem: "" });
    assert.equal(r.visual, key); assert.ok(r.explanation.includes(`${H[key]}\n${key.toUpperCase()}:`));
  }
  for (const w of ["FLOW:", "TIMELINE:", "CHART:", "MAP:", "Markdown table", "never repeat it or drop a detail"]) assert.ok(VISUAL_RULE.includes(w), w);
});
test("wiring: the study view is only on the detailed explanation and the topic overview; no HTML injection; the DOM stays flat", () => {
  assert.match(read("screens/Editor.jsx"), /study=\{key === "explanation"\} live=\{running\}/);
  assert.match(read("screens/TopicScreen.jsx"), /<RichText text=\{shown\} study live=\{busy\}/);
  for (const f of ["components/study.jsx", "components/rich.jsx"]) assert.ok(!/dangerouslySetInnerHTML|innerHTML/.test(read(f)), f);
  assert.ok(!/<RichText[^>]*study/.test(read("components/ChatPanel.jsx")));
});

test("medical symbols stay whole in an Arabic line: charges / indices with their symbol, an operator with its number", async () => {
  const { layout } = await import("../src/lib/emphasis.js");
  const islands = (s) => layout(s).filter((n) => n.run).map((n) => n.parts.map((p) => p.text).join(""));
  assert.deepEqual(islands("قيمة **K⁺** كام؟"), ["K⁺"]);
  assert.deepEqual(islands("**HCO₃⁻** أقل من 18"), ["HCO₃⁻", "18"]);
  assert.deepEqual(islands("**Ca²⁺** عالي و SpO₂ قليل"), ["Ca²⁺", "SpO₂"]);
  assert.deepEqual(islands("> 5.2: **insulin** بدون **K⁺**"), ["> 5.2: insulin", "K⁺"]);
  assert.deepEqual(islands("العمر ≤ 5 سنين"), ["≤ 5"]);
  assert.deepEqual(islands("لو K⁺ < 3.3 mEq/L عوّضه"), ["K⁺ < 3.3 mEq/L"]);
});

/* ── v3.99.2 · wide screens ── */
test("on a computer only the visual pieces spread out: the explanation stays one column", () => {
  const css = readFileSync(path.join(HERE, "..", "src", "motion-plus.css"), "utf8");
  const from = css.indexOf("v3.99.2 · COMPUTER ONLY"), block = css.slice(from, css.indexOf("v3.93 · the round", from));
  assert.deepEqual(block.match(/@media[^{]+/g).map((q) => q.trim()), ["@media (min-width: 1000px) and (hover: hover) and (pointer: fine)"]);
  const selectors = block.slice(block.indexOf("{") + 1).replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g).slice(1);
  for (const s of selectors) assert.match(s, /\.vz/, `not a visual piece: ${s.trim()}`);
});
