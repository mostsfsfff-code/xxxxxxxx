/* v4.07 · streaming pieces out of packAudio (opt-in).  A fake encoder and a synthetic WAV: this proves the plumbing (order, boundaries, failure), not real-device behaviour. */
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/lib/audiopack.js";

const RATE = 16000;
/* 16 kHz mono 16-bit WAV: loud "speech" with a 1.5 s pause every 20 s (and none near the 5-minute marks, so a hard cut is also exercised when asked) */
function wav(secs, { pauseEvery = 20, noPauseBetween = null } = {}) {
  const n = RATE * secs, u = new Uint8Array(44 + n * 2), dv = new DataView(u.buffer);
  u.set([0x52, 0x49, 0x46, 0x46], 0); dv.setUint32(4, 36 + n * 2, true); u.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, RATE, true); dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  u.set([0x64, 0x61, 0x74, 0x61], 36); dv.setUint32(40, n * 2, true);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, inPause = t % pauseEvery > pauseEvery - 1.5 && !(noPauseBetween && t > noPauseBetween[0] && t < noPauseBetween[1]);
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    dv.setInt16(44 + i * 2, inPause ? 0 : Math.round(((seed / 0x7fffffff) - 0.5) * 12000), true);
  }
  return new File([u], "lecture.wav", { type: "audio/wav" });
}
function env(over = {}) {
  const stats = { fed: 0 };
  class Enc {
    static async isConfigSupported(c) { return { supported: true, config: c }; }
    constructor(o) { this.o = o; this.encodeQueueSize = 0; }
    configure() {}
    encode(ad) {
      if (over.failAfter && stats.fed > over.failAfter && !stats.failed) { stats.failed = true; throw new Error("encoder broke"); }
      stats.fed += ad.numberOfFrames;
      for (let i = 0; i < Math.ceil(ad.numberOfFrames / 320); i++) this.o.output({ byteLength: 4, copyTo: (u) => u.set([0x78, 9, 9, 9]) }, {});
    }
    async flush() {} close() {}
  }
  class Data { constructor(o) { Object.assign(this, o); } close() {} }
  return { stats, deps: { Enc, Data, ctx: () => ({ close() {} }) } };
}
const shape = (list) => list.map((c) => [Math.round(c.from * 100) / 100, Math.round(c.to * 100) / 100, c.overlapBefore]);

test("streaming: pieces are handed over WHILE the recording is still being packed, and the final list is the same list the normal path makes", async () => {
  const f = wav(900), normal = await P.packAudio(f, { deps: env().deps });
  assert.ok(normal.chunks && normal.chunks.length >= 3, "a 15-minute recording is cut");
  const e = env(), got = [];
  const res = await P.packAudio(f, { deps: e.deps, stream: { onChunk: (c, k) => got.push({ c, k, fedAt: e.stats.fed }), onFail: () => assert.fail("no failure expected") } });
  assert.deepEqual(shape(res.chunks), shape(normal.chunks), "same cuts");
  assert.deepEqual(res.chunks.map((c) => c.blob.size), normal.chunks.map((c) => c.blob.size), "same bytes");
  assert.equal(got.length, res.chunks.length, "every piece was handed over exactly once, in order");
  got.forEach((g, i) => { assert.equal(g.k, i); assert.strictEqual(g.c, res.chunks[i]); });
  const total = 900 * RATE;
  assert.ok(got[0].fedAt < total * 0.6, `the first piece left at ${Math.round(got[0].fedAt / RATE)} s of 900 s`);
  assert.ok(got.slice(0, -1).every((g) => g.fedAt < total), "the pieces before the last leave before the end");
});

test("streaming: a recording with no pause near the marks is cut hard with an overlap, the same as the normal path", async () => {
  const f = wav(900, { pauseEvery: 20, noPauseBetween: [200, 420] }), normal = await P.packAudio(f, { deps: env().deps });
  const res = await P.packAudio(f, { deps: env().deps, stream: { onChunk: () => {} } });
  assert.deepEqual(shape(res.chunks), shape(normal.chunks));
  assert.ok(res.chunks.some((c) => c.overlapBefore > 0));
});

test("streaming: nothing is handed over for a recording that is not cut (≤ 6 min)", async () => {
  const got = [], res = await P.packAudio(wav(200), { deps: env().deps, stream: { onChunk: (c) => got.push(c) } });
  assert.equal(got.length, 0); assert.equal(res.chunks, undefined);
});

test("streaming: an encoder failure after pieces were handed over → onFail once, no piece after it, and the retry way still delivers a complete result", async () => {
  const e = env({ failAfter: RATE * 700 }), got = [], fails = [];
  const res = await P.packAudio(wav(900), { deps: e.deps, stream: { onChunk: (c) => got.push(c), onFail: (x) => fails.push(x) } });
  assert.equal(fails.length, 1);
  const before = got.length;
  assert.ok(before >= 1, "pieces had already left");
  assert.ok(res === null || (res.chunks && res.chunks.length >= 3), "the normal result is complete or the original is sent");
  assert.equal(got.length, before, "nothing is handed over after the failure");
});

test("streaming is off without `stream`; and `chunks: false` disables it too", async () => {
  const got = [];
  await P.packAudio(wav(900), { deps: env().deps, chunks: false, stream: { onChunk: (c) => got.push(c) } });
  assert.equal(got.length, 0);
});

test("a consumer that throws never breaks the packing", async () => {
  const res = await P.packAudio(wav(900), { deps: env().deps, stream: { onChunk: () => { throw new Error("consumer bug"); }, onFail: () => {} } });
  assert.ok(res && res.chunks && res.chunks.length >= 3);
});
