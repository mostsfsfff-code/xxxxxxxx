/* v4.07 · cuts decided WHILE the recording is still being measured must be the cuts planChunks makes with the whole recording. */
import test from "node:test";
import assert from "node:assert/strict";
import { CHUNK, planChunks, planNextCut, finishPlan } from "../src/lib/audiochunks.js";
import { planWindows, VERIFY } from "../src/lib/audioverify.js";

const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function silences(total, rand, density) {
  const out = [];
  for (let t = 5; t < total - 5; t += 1 + rand() * density) { const len = 0.4 + rand() * 2.5; out.push({ start: t, end: t + len, mid: t + len / 2 }); t += len; }
  return out;
}
/* the streaming driver: the packer learns `step` seconds at a time; only pauses that have ENDED are known */
function streamed(total, all, step, o = {}) {
  const cuts = [];
  for (let known = step; known <= total; known += step) {
    for (;;) {
      const pos = cuts.length ? cuts[cuts.length - 1].at : 0;
      const cut = planNextCut({ pos, knownSecs: known, silences: all.filter((s) => s.end <= known) }, o);
      if (!cut) break;
      cuts.push(cut);
    }
  }
  return finishPlan(total, all, cuts, o);
}

test("streaming = planChunks on 400 random recordings (lengths 5–95 min, sparse and dense pauses, several steps)", () => {
  const rand = rng(407);
  for (let i = 0; i < 400; i++) {
    const total = 300 + rand() * 5400, density = [2, 15, 80, 400][i % 4], step = [1, 7, 30][i % 3];
    const all = silences(total, rand, density);
    assert.deepEqual(streamed(total, all, step), planChunks(total, all), `case ${i}: ${Math.round(total)} s, density ${density}, step ${step}`);
  }
});

test("streaming = planChunks with other options (3-minute pieces, a longer tail)", () => {
  const rand = rng(11), o = { targetSecs: 180, searchSecs: 40, minTailSecs: 45, triggerSecs: 200 };
  for (let i = 0; i < 100; i++) {
    const total = 150 + rand() * 3000, all = silences(total, rand, 20);
    assert.deepEqual(streamed(total, all, 5, o), planChunks(total, all, o), `case ${i}`);
  }
});

test("the first cut is decidable long before the end: after targetSecs + searchSecs + minTailSecs seconds, not after the whole recording", () => {
  const all = [{ start: 299, end: 301, mid: 300 }];
  assert.equal(planNextCut({ pos: 0, knownSecs: 100, silences: all }), null);
  assert.equal(planNextCut({ pos: 0, knownSecs: CHUNK.targetSecs + CHUNK.searchSecs + CHUNK.minTailSecs - 1, silences: all }), null);
  assert.deepEqual(planNextCut({ pos: 0, knownSecs: CHUNK.targetSecs + CHUNK.searchSecs + CHUNK.minTailSecs, silences: all }), { at: 300, overlap: 0 });
  assert.deepEqual(planNextCut({ pos: 0, knownSecs: 600, silences: [] }), { at: 300, overlap: CHUNK.overlapSecs }, "no pause near the mark: a hard cut with an overlap");
});

test("a short recording is never cut; finishPlan without streamed cuts is planChunks", () => {
  assert.deepEqual(finishPlan(300, []), []);
  assert.deepEqual(planChunks(300, []), []);
  const all = silences(2400, rng(5), 10);
  assert.deepEqual(finishPlan(2400, all), planChunks(2400, all));
});

test("planWindows keeps its v3.96 defaults and takes other limits only when asked", () => {
  const pieces = [{ from: 0, to: 600, text: "x".repeat(1000) }], review = [{ start: 500, end: 510, why: "english-in-arabic" }];
  const old = planWindows({ pieces, review, textLength: 1000 })[0], wide = planWindows({ pieces, review, textLength: 1000, opts: { ...VERIFY, padSecs: 20, maxWindowSecs: 60, maxShare: 1 } })[0];
  assert.ok(Math.abs((old.to - old.from) - 2 * VERIFY.padSecs) < 1e-6 || old.to - old.from <= 2 * VERIFY.padSecs + 1e-6);
  assert.ok(wide.to - wide.from > old.to - old.from);
});
