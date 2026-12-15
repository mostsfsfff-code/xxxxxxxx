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
    if (/api.fda/.test(u)) return J({ results: [{ indications_and_usage: ["Prophylaxis of venous thrombosis."] }] });
    if (/wsearch/.test(u)) return { ok: true, text: async () => '<document url="https://medlineplus.gov/x"><content name="FullSummary">&lt;p&gt;Lungs hold air.&lt;/p&gt;</content></document>' };
    if (/europepmc/.test(u)) throw new Error("timeout");
    return J({ type: "standard", extract: "Residual volume is air left in the lungs.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/RV" } } }); };
  const d = await routeOne("warfarin", f); assert.equal(d.length, 1); assert.match(d[0].source, /OpenFDA/);
  const o = await routeOne("residual volume", f); assert.deepEqual(o.map((x) => x.source.split(" ")[0]).sort(), ["MedlinePlus", "Wikipedia"]); assert.match(o[0].text + o[1].text, /Lungs hold air/);
  clearReferenceCache(); assert.deepEqual(await referenceFor("anything anything anything", { fetchImpl: async () => { throw new Error("offline"); } }), []);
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
