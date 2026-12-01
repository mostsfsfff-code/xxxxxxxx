/* v3.89 · the extra motion layer: it is loaded after styles.css, uses only cheap properties, and is switched off for reduced motion.  Paths: fileURLToPath / path.join. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(HERE, "..", ...p), "utf8");
const css = read("src", "motion-plus.css");

test("motion-plus.css is imported by main.jsx, right after styles.css (so it can refine it)", () => {
  const main = read("src", "main.jsx");
  const a = main.indexOf('import "./styles.css"'), b = main.indexOf('import "./motion-plus.css"');
  assert.ok(a >= 0 && b > a);
});
test("only cheap properties are animated: transform / opacity / translate / rotate / scale / box-shadow", () => {
  const frames = [...css.matchAll(/@keyframes\s+(\w+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)];
  assert.ok(frames.length >= 8, `${frames.length} keyframes`);
  for (const [, name, body] of frames) {
    const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]).filter((p) => !/^(from|to)$/.test(p));
    for (const p of props) assert.ok(["transform", "opacity", "translate", "rotate", "scale", "box-shadow"].includes(p), `${name} animates ${p}`);
  }
  assert.ok(!/transition:[^;]*\b(width|height|top|left|margin|padding)\b/.test(css), "no layout property is transitioned");
});
test("every animation / translate rule of the layer is switched off in the reduced-motion block", () => {
  const i = css.lastIndexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(i > 0, "has a reduced-motion block");
  const off = css.slice(i), rest = css.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, "");
  const sel = (rest.match(/^[^@\n{}][^{}]*\{[^}]*\banimation:\s*mp[A-Za-z]+/gm) || []).map((r) => r.split("{")[0].trim());
  assert.ok(sel.length >= 10, `${sel.length} animated rules`);
  for (const group of sel) for (const s1 of group.split(",").map((x) => x.trim())) {
    const base = s1.replace(/:(focus|active|hover)\b.*$/, "").replace(/\.me$|\.bot$/, "");   // `.chat-msg.me` is covered by `.chat-msg`
    assert.ok(off.includes(base), `${s1} is not covered by the reduced-motion rule`);
  }
  assert.match(off, /animation:\s*none\s*!important/);
});
test("the layer does not repeat what v3.19 already does for the lists (they keep their own stagger)", () => {
  assert.ok(!/\.(qlist|tlist|results|cta-grid|wlist|qfolders|words)\b/.test(css));
});
