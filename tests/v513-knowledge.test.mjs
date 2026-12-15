import test from "node:test";
import assert from "node:assert/strict";
import { entities, routeOne, referenceFor, clearReferenceCache } from "../src/lib/medknowledge.js";
import { flagUnsourced } from "../src/lib/numberguard.js";

const J = (o) => ({ ok: true, json: async () => o, text: async () => o });
test("entities: repeated terms from the lecture, in English", () => {
  assert.deepEqual(entities("residual volume. the residual volume stays. tidal volume, tidal volume").slice(0, 2).sort(), ["residual volume", "tidal volume"]);
});
test("a drug goes to OpenFDA, anything else to MedlinePlus, Europe PMC and Wikipedia; failures give nothing, never an error", async () => {
  const urls = [];
  const f = async (u) => { urls.push(u); if (/rxcui/.test(u)) return J({ idGroup: { rxnormId: /warfarin/.test(u) ? ["11289"] : undefined } });
    if (/api.fda/.test(u)) return /warfarin/.test(u) ? J({ results: [{ indications_and_usage: ["Prophylaxis of venous thrombosis."] }] }) : { ok: false, status: 404 };
    if (/wsearch/.test(u)) return { ok: true, text: async () => '<document url="https://medlineplus.gov/x"><content name="FullSummary">&lt;p&gt;Lungs hold air.&lt;/p&gt;</content></document>' };
    if (/europepmc/.test(u)) throw new Error("timeout");
    return J({ type: "standard", extract: "Residual volume is air left in the lungs.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/RV" } } }); };
  const d = await routeOne("warfarin", f); assert.ok(d.some((x) => /OpenFDA/.test(x.source)));
  const o = await routeOne("residual volume", f); assert.deepEqual(o.map((x) => x.source.split(" ")[0]).sort(), ["MedlinePlus", "Wikipedia"]); assert.match(o.map((x) => x.text).join(" "), /Lungs hold air/);
  clearReferenceCache(); assert.equal((await referenceFor("anything anything anything", { fetchImpl: async () => { throw new Error("offline"); } })).length, 0);
});
test("number guard: lecture numbers and sums pass; an invented one is flagged, never deleted", () => {
  const src = "500 ml tidal. 3000 ml reserve. 1000 ml. 1200 ml. TLC 5700. rate 12 per minute";
  const r = flagUnsourced("- TV 500 ml\n- TLC 5700 ml\n- minute volume 6000 ml\n- the dose is 87 ml\n- Vitamin D3 and B12", src);
  assert.deepEqual(r.flagged, ["87"]); assert.match(r.text, /87 ml \(⚠️ الرقم 87/); assert.ok(r.text.includes("TLC 5700 ml\n") && r.text.includes("Vitamin D3 and B12"));
});

test("short questions give entities; a brand name followed by its generic gives the drug to look up; the deadline returns what arrived", async () => {
  const { genericsFrom } = await import("../src/lib/medknowledge.js");
  assert.ok(entities("what is the dose of warfarin", 4, true).includes("warfarin"));
  assert.ok(!entities("residual volume and tidal volume", 4, true).includes("volume tidal"));
  assert.deepEqual(genericsFrom("كونكور (bisoprolol) و Panadol (paracetamol) و (the)"), ["bisoprolol", "paracetamol"]);
  clearReferenceCache();
  const slow = async (u) => { if (/rxcui/.test(u)) return J({ idGroup: {} }); await new Promise((r) => setTimeout(r, 3000)); return J({}); };
  const t0 = Date.now(); const r = await referenceFor("warfarin", { fetchImpl: slow, short: true, deadlineMs: 300 });
  assert.ok(Date.now() - t0 < 1500 && Array.isArray(r));
});

test("v5.15: a generic in parentheses is looked up first; only Wikimedia gets a custom header; the line under the answer names who answered", async () => {
  const { sourcesLine } = await import("../src/lib/medknowledge.js");
  clearReferenceCache();
  const seen = [];
  const f = async (u, o) => { seen.push([u, o && o.headers]); if (/rxcui/.test(u)) return J({ idGroup: { rxnormId: /bisoprolol/.test(u) ? ["19484"] : undefined } });
    if (/api.fda/.test(u)) return J({ results: [{ indications_and_usage: ["Hypertension."] }] }); return J({}); };
  const xs = await referenceFor("What is the dosage of Concor (bisoprolol) for hypertension?", { fetchImpl: f, short: true });
  assert.ok(seen.some(([u]) => /rxcui.*bisoprolol/.test(u)) && seen.some(([u]) => /api\.fda\.gov.*bisoprolol/.test(u)));
  assert.ok(seen.filter(([u]) => !/wikipedia/.test(u)).every(([, h]) => !h));
  assert.match(sourcesLine(xs, xs.tried), /^🔎 تم التحقق من: .*OpenFDA/);
  assert.match(sourcesLine([], 3, [{ name: "OpenFDA", state: "مهلة" }]), /لم يرد.*OpenFDA: مهلة/); assert.match(sourcesLine([], 0), /لا يوجد \(مفيش/);
});

test("the chat answer keeps its exact text; the sources line is a separate field", async () => {
  const fs = await import("node:fs"); const c = fs.readFileSync(new URL("../src/lib/chat.js", import.meta.url), "utf8");
  assert.match(c, /refLine: r\.cached \? ""/); assert.doesNotMatch(c, /text: `\$\{r\.text\}/);
});

test("v5.16: a slow source never holds back a fast one; whatever arrived by the deadline is used", async () => {
  clearReferenceCache();
  const f = async (u) => {
    if (/rxcui/.test(u)) { await new Promise((r) => setTimeout(r, 120)); return J({ idGroup: { rxnormId: ["19484"] } }); }
    if (/api\.fda/.test(u)) { await new Promise((r) => setTimeout(r, 150)); return J({ results: [{ indications_and_usage: ["Hypertension."], dosage_and_administration: ["5 mg once daily."] }] }); }
    await new Promise((r) => setTimeout(r, 3000)); return J({});       // Europe PMC, MedlinePlus, Wikipedia: slow
  };
  const t0 = Date.now();
  const xs = await referenceFor("What is the dosage and contraindications of Concor (bisoprolol) for Hypertension?", { fetchImpl: f, short: true, deadlineMs: 700 });
  assert.ok(Date.now() - t0 < 1500, "never waits past the deadline");
  assert.ok(xs.some((x) => /OpenFDA/.test(x.source) && /bisoprolol/.test(x.term)), "the fast official label is used");
});

test("v5.16: the drug label does not wait for RxNorm (cold connections made a sequential chain miss the deadline)", async () => {
  clearReferenceCache();
  const f = async (u) => {
    if (/rxcui/.test(u)) { await new Promise((r) => setTimeout(r, 1400)); return J({ idGroup: { rxnormId: ["19484"] } }); }
    if (/api\.fda/.test(u)) { await new Promise((r) => setTimeout(r, 900)); return J({ results: [{ indications_and_usage: ["Hypertension."] }] }); }
    return J({});
  };
  const xs = await referenceFor("Concor (bisoprolol) dosage", { fetchImpl: f, short: true, deadlineMs: 1800 });
  assert.ok(xs.some((x) => /OpenFDA/.test(x.source)), "label arrives at ~0.9 s, not 2.3 s");
});
