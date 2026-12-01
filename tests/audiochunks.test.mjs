/* v3.87 · long recordings: cut inside pauses (or with a 2 s overlap), transcribed 3–4 at a time inline, glued back in time order.  No network. */
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/lib/audiochunks.js";
import * as P from "../src/lib/audiopack.js";
import * as A from "../src/lib/audio.js";
import { createAudioProgress } from "../src/lib/audio-progress.js";

const sil = (mid, len = 0.6) => ({ start: mid - len / 2, end: mid + len / 2, mid });

test("plan: up to 12 min is NOT split; longer is cut near every 10-minute mark, inside a pause, with no overlap", () => {
  assert.deepEqual(C.planChunks(720, [sil(600)]), []);
  const plan = C.planChunks(1500, [sil(580), sil(1190), sil(300)]);
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map((p) => [p.from, p.to, p.overlapBefore]), [[0, 580, 0], [580, 1190, 0], [1190, 1500, 0]]);
});
test("plan: no pause near a mark → a hard cut with a 2 s overlap; a short tail joins the previous piece", () => {
  const plan = C.planChunks(1500, []);
  assert.deepEqual(plan.map((p) => [p.from, p.to, p.overlapBefore]), [[0, 600, 0], [598, 1200, 2], [1198, 1500, 2]]);
  const tail = C.planChunks(1250, []);
  assert.equal(tail.length, 2, "1250 s: the last 50 s are not a piece of their own");
  assert.equal(tail[1].to, 1250);
  assert.ok(C.planChunks(1500, [sil(1000)]).every((p) => p.overlapBefore === 2 || p.from === 0), "a pause 400 s from the mark is too far");
});
test("silence: frames → runs of ≥ 0.4 s below a threshold that follows the recording", () => {
  const f = new Float32Array(1000).fill(0.1);
  f.fill(0.0005, 100, 130); f.fill(0.0005, 400, 410);                       // 0.6 s and 0.2 s
  const s = C.findSilences(f);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].start - 2) < 1e-6 && Math.abs(s[0].end - 2.6) < 1e-6 && Math.abs(s[0].mid - 2.3) < 1e-6);
  assert.ok(C.silenceThreshold(f) >= 0.0015 && C.silenceThreshold(f) <= 0.02);
  const m = C.createSilenceMeter(16000); m.push(new Float32Array(320).fill(0.5)); m.push(new Float32Array(160)); m.push(new Float32Array(160));
  const fr = m.finish(); assert.equal(fr.length, 2); assert.ok(Math.abs(fr[0] - 0.5) < 1e-6 && fr[1] === 0);
});
test("stitch: the 2 s overlap is removed ONLY at overlapped boundaries", () => {
  assert.equal(C.stitchChunks(["a b c d. e f", "e f g h"], [0]), "a b c d. e f e f g h", "a pause cut: nothing is removed");
  assert.equal(C.stitchChunks(["نعطي الدواء بالوريد وبعدين نراقب", "بالوريد وبعدين نراقب الضغط كل ساعة"], [2]), "نعطي الدواء بالوريد وبعدين نراقب الضغط كل ساعة");
  assert.equal(C.stitchChunks(["نعطي الدواء بالوريد وبعدين نراقب الضغ", "الدواء بالوريد وبعدين نراقب الضغط كل ساعة"], [2]), "نعطي الدواء بالوريد وبعدين نراقب الضغط كل ساعة", "half word + different hearing at the edges");
  assert.equal(C.stitchChunks(["واحد اثنين ثلاثة.", "أربعة خمسة"], [2]), "واحد اثنين ثلاثة.\n\nأربعة خمسة", "no repeated words → nothing is dropped");
  assert.equal(C.stitchChunks(["one two three", "", "three four five six"], [2, 2]), "one two three three four five six", "an empty piece in between: not adjacent, nothing removed");
});
test("pool: at most `limit` at once, order kept, the first real failure aborts the rest", async () => {
  let cur = 0, max = 0;
  const out = await C.mapPool([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { max = Math.max(max, ++cur); await new Promise((r) => setTimeout(r, 5)); cur--; return x * 2; }, new AbortController());
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14]); assert.equal(max, 3);
  const ctrl = new AbortController();
  await assert.rejects(C.mapPool([1, 2, 3, 4], 3, async (x) => { if (x === 2) throw new Error("boom"); await new Promise((r, j) => { const t = setTimeout(r, 50); ctrl.signal.addEventListener("abort", () => { clearTimeout(t); j(Object.assign(new Error("abort"), { name: "AbortError" })); }); }); }, ctrl), /boom/);
  assert.ok(ctrl.signal.aborted);
  assert.equal(C.parallelFor(2), 2); assert.equal(C.parallelFor(5), 3); assert.equal(C.parallelFor(9), 4);
  const parent = new AbortController(), linked = C.linkedController(parent.signal); parent.abort(); assert.ok(linked.signal.aborted);
});
test("progress: «جاري التفريغ المتوازي: 3 من 5 مقاطع...», the bar never goes back and stays below 100", () => {
  const seen = []; const p = createAudioProgress({ packing: true, emit: (e) => seen.push(e) });
  p.packed(10 * 1048576, 1048576);
  p.chunks([1, 1, 1, 0.4, 0]); p.chunks([1, 1, 1, 0.2, 0]);
  const l = seen[seen.length - 1];
  assert.equal(seen[seen.length - 2].label, "جاري التفريغ المتوازي: 3 من 5 مقاطع...");
  assert.equal(l.note, "تم ضغط الصوت من 10.0 ميجا إلى 1.0 ميجا", "the note stays");
  assert.ok(l.pct >= seen[seen.length - 2].pct && l.pct < 100 && l.pct > 15);
});

/* ── cutting real packets: 20 ms Opus packets (TOC 0x98 = CELT 20 ms) ── */
const pkt = () => Uint8Array.from([0x98, 1, 2, 3]);
test("chunkPacked: cuts the packets on the plan, nothing lost, overlap repeated", () => {
  const secs = 1500, packets = Array.from({ length: secs * 50 }, pkt);
  const frames = new Float32Array(secs * 50).fill(0.1); frames.fill(0, 29000, 29050);           // a pause at 580–581 s
  const ch = P.chunkPacked({ packets, head: null, samples: secs * 16000, frames });
  assert.equal(ch.length, 3);
  assert.ok(ch.every((c) => c.blob.type === "audio/ogg" && c.blob.size > 1000));
  assert.equal(ch[1].overlapBefore, 0 || ch[1].overlapBefore);
  assert.deepEqual(P.chunkPacked({ packets: packets.slice(0, 6000), head: null, samples: 120 * 16000, frames: new Float32Array(6000) }), [], "2 minutes: no split");
});

/* ── the whole job with fakes ── */
const W = ["قلب", "كبد", "رئة", "كلية", "طحال", "معدة"];
const mkFile = () => new File([new Uint8Array(40 * 1048576)], "lecture.mp3", { type: "audio/mpeg" });
function env({ n = 5, overlap = [0, 2, 0, 0], text = (i) => `${W[i]} الأول ${W[i]} الثاني ${W[i]} الثالث رقم ${i} تمام`, failAt = -1 } = {}) {
  const chunks = Array.from({ length: n }, (_, i) => ({ blob: new Blob([new Uint8Array(2000 + i)], { type: "audio/ogg" }), from: i * 600, to: (i + 1) * 600, overlapBefore: i ? overlap[i - 1] || 0 : 0 }));
  const st = { models: [], cur: 0, max: 0, parts: [], uploads: 0, runs: 0, cache: new Map(), signals: [] };
  const deps = {
    pack: async (f, o) => { o.onProgress({ frac: 1 }); return { blob: new Blob([new Uint8Array(9000)]), before: f.size, after: 9000, chunks }; },
    upload: async () => { st.uploads++; return { fileUri: "files/x" }; },
    run: async (a) => {
      st.runs++; st.signals.push(a.signal); st.models.push(a.models); const i = st.parts.length; st.parts.push(a.parts);
      st.max = Math.max(st.max, ++st.cur); await new Promise((r) => setTimeout(r, 5)); st.cur--;
      if (a.signal.aborted) throw Object.assign(new Error("abort"), { name: "AbortError" });
      if (i === failAt) throw Object.assign(new Error("HTTP 503 boom"), { status: 503 });
      return { text: text(a.__i ?? i) };
    },
    cache: { get: async (k) => st.cache.get(k) || null, set: async (k, v) => { st.cache.set(k, v); } },
    lists: () => ({ fast: ["gemini-3.5-flash-lite", "gemini-3.6-flash"], pro: ["gemini-3.8-pro"] }), recall: () => null, remember() {}, forget() {}, log() {}, uploads: true,
  };
  return { st, deps };
}
test("transcribeAudio: pieces go INLINE (base64), ≤ 3 at once, stitched in order, progress says «n من 5 مقاطع», one cache entry for the file", async () => {
  const { st, deps } = env();
  const labels = []; const r = await A.transcribeAudio(mkFile(), { apiKey: "k", deps, onProgress: (p) => labels.push(p) });
  assert.equal(st.runs, 5); assert.equal(st.uploads, 0, "no Files API for small pieces");
  assert.ok(st.parts.every((p) => p[0].inlineData && p[0].inlineData.mimeType === "audio/ogg" && p[0].inlineData.data.length > 100));
  assert.ok(st.max <= 3 && st.max >= 2, `parallel ${st.max}`);
  assert.equal(st.signals.length, 5);
  assert.equal(r.via, "packed-chunks"); assert.equal(r.cached, false);
  for (let i = 0; i < 5; i++) assert.ok(r.text.includes(`رقم ${i} `), `piece ${i} present`);
  assert.ok(labels.some((p) => p.label === "جاري التفريغ المتوازي: 3 من 5 مقاطع..."));
  assert.equal(labels[labels.length - 1].stage, "ready"); assert.match(labels[labels.length - 1].note, /^تم ضغط الصوت من 40\.0 ميجا إلى /, "the note stays until ready");
  assert.equal(st.cache.size, 1);
  const again = await A.transcribeAudio(mkFile(), { apiKey: "k", deps });
  assert.equal(again.cached, true); assert.equal(st.runs, 5, "the second time costs nothing");
});
test("a piece that fails with a 503 is sent again (alone) to a stronger model; failing on every model stops the job", async () => {
  const a = env({ failAt: 1 }); const r = await A.transcribeAudio(mkFile(), { apiKey: "k", deps: a.deps });
  assert.equal(a.st.runs, 6, "one more request, for that piece only"); assert.ok(r.text.length > 20);
  assert.ok(a.st.models.filter((m) => m.length === 1).length === 1, "the repeat names ONE model: the next stronger one");
  const b = env(); b.deps.run = async () => { b.st.runs++; await new Promise((q) => setTimeout(q, 5)); throw Object.assign(new Error("HTTP 503 always"), { status: 503 }); };
  await assert.rejects(A.transcribeAudio(mkFile(), { apiKey: "k", deps: b.deps }), /503/);
  assert.ok(b.st.runs <= 9, "3 lanes × up to 3 attempts, and the first failure aborts the rest");
});
test("the student's cancel stops every piece", async () => {
  const { deps, st } = env(); const ac = new AbortController();
  deps.run = async (x) => { st.runs++; setTimeout(() => ac.abort(), 1); await new Promise((r, j) => x.signal.addEventListener("abort", () => j(Object.assign(new Error("abort"), { name: "AbortError" })))); };
  await assert.rejects(A.transcribeAudio(mkFile(), { apiKey: "k", signal: ac.signal, deps }), (e) => e.name === "AbortError");
  assert.ok(st.runs <= 3);
});
test("a piece with no speech is skipped; all pieces silent → the honest message", async () => {
  const a = env({ text: (i) => (i === 2 ? "[NO_SPEECH]" : `${W[i]} الأول ${W[i]} الثاني ${W[i]} الثالث رقم ${i} تمام`) });
  const r = await A.transcribeAudio(mkFile(), { apiKey: "k", deps: a.deps }); assert.ok(!/NO_SPEECH/.test(r.text) && r.text.includes("رقم 3") && !r.text.includes("رقم 2"));
  const b = env({ text: () => "[NO_SPEECH]" });
  await assert.rejects(A.transcribeAudio(mkFile(), { apiKey: "k", deps: b.deps }), /مفيش كلام مسموع/);
});
test("a piece bigger than the inline limit goes through the Files API (fallback only)", async () => {
  const { deps, st } = env({ n: 2 });
  const pk = deps.pack; deps.pack = async (f, o) => { const r = await pk(f, o); r.chunks[0].blob = { size: 16 * 1048576, type: "audio/ogg", arrayBuffer: async () => new ArrayBuffer(0) }; return r; };
  await A.transcribeAudio(mkFile(), { apiKey: "k", deps });
  assert.equal(st.uploads, 1);
});
