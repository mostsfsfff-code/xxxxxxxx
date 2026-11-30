/* v3.85 · a YouTube link is study material: parsed strictly, read ONCE by Gemini straight from the URL (nothing downloaded or uploaded),
   turned into a text item, cached, cancellable, with honest progress and one clear Arabic line when Google cannot open the video. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFetch, script, reset, log } from "./mockfetch.mjs";
import * as R from "../src/lib/router.js";
import { setExtKeys, setEnginePrefs } from "../src/lib/providers.js";
import { runTask } from "../src/lib/gemini.js";
import * as V from "../src/lib/videolink.js";
import * as D from "../src/lib/docs.js";
import * as PV from "../src/lib/provenance.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
installFetch();
const TRANSCRIPT = "اليوم هنتكلم عن الـ aPTT والـ heparin. [على الشاشة] aPTT 60–80 seconds. الجرعة بتتعدل حسب البروتوكول.";
const abortErr = () => Object.assign(new Error("abort"), { name: "AbortError" });
function deps(over = {}) {
  const store = new Map(), calls = { run: [], set: 0 };
  return { calls, store, deps: {
    cache: { get: async (k) => store.get(k) || null, set: async (k, v) => { calls.set++; store.set(k, v); } },
    lists: () => ({ fast: ["gemini-3.8-flash"], pro: [] }),
    run: async (a) => { calls.run.push(a); a.onText("x".repeat(50)); a.onText("x".repeat(4000)); return { text: TRANSCRIPT }; },
    log: () => {}, ...over } };
}

test("1 · parseYouTube accepts exactly ONE YouTube link in every common shape and returns the canonical URL", () => {
  const ID = "dQw4w9WgXcQ", want = { id: ID, url: `https://www.youtube.com/watch?v=${ID}` };
  for (const u of [
    `https://www.youtube.com/watch?v=${ID}`, `http://youtube.com/watch?v=${ID}&t=95s&list=PL123&index=2`, `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abcdef&t=10`, `youtu.be/${ID}`, `www.youtube.com/watch?v=${ID}`, `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`, `https://www.youtube.com/embed/${ID}`, `https://music.youtube.com/watch?v=${ID}`, `  https://youtu.be/${ID}  `,
  ]) assert.deepEqual(V.parseYouTube(u), want, u);
  for (const bad of [
    "", "hello", "https://example.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "اشرح الفيديو ده https://youtu.be/dQw4w9WgXcQ", `https://youtu.be/${ID} https://youtu.be/${ID}`, null, undefined,
  ]) assert.equal(V.parseYouTube(bad), null, String(bad));
  assert.equal(V.isYouTubeLink(`https://youtu.be/${ID}`), true);
});

test("2 · the video goes to Gemini BY ITS URL (no upload, no inline data), then becomes clean text; progress is honest and ends only at «ready»", async () => {
  const d = deps(), snaps = [];
  const r = await V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ?t=5", { apiKey: "AIzaV", deps: d.deps, onProgress: (p) => snaps.push(p) });
  assert.equal(r.text, TRANSCRIPT); assert.equal(r.cached, false); assert.equal(r.id, "dQw4w9WgXcQ");
  const a = d.calls.run[0];
  assert.deepEqual(a.parts[0], { fileData: { fileUri: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } }, "the canonical URL, no mimeType, no inlineData");
  assert.ok(!a.parts.some((p) => p.inlineData));
  assert.equal(a.task, "audio"); assert.equal(a.system, V.VIDEO_SYSTEM);
  assert.match(V.VIDEO_SYSTEM, /Never summarize, explain, translate/); assert.match(V.VIDEO_SYSTEM, /\[على الشاشة\]/); assert.match(V.VIDEO_SYSTEM, /\[NO_SPEECH\]/);
  assert.deepEqual([...new Set(snaps.map((s) => s.stage))], ["processing", "transcribing", "ready"]);
  for (let i = 1; i < snaps.length; i++) assert.ok(snaps[i].pct >= snaps[i - 1].pct);
  assert.ok(snaps.filter((s) => s.stage !== "ready").every((s) => s.pct <= 99)); assert.equal(snaps.at(-1).pct, 100);
  assert.match(snaps[0].label, /جاري فتح الفيديو من يوتيوب/);
});

test("3 · the same video is never read twice (the cache is keyed by the video id, whatever the link looked like)", async () => {
  const d = deps();
  await V.transcribeVideoLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { apiKey: "AIzaV", deps: d.deps });
  const snaps = [];
  const b = await V.transcribeVideoLink("youtu.be/dQw4w9WgXcQ?si=zzz", { apiKey: "AIzaV", deps: d.deps, onProgress: (p) => snaps.push(p) });
  assert.equal(b.cached, true); assert.equal(b.text, TRANSCRIPT); assert.equal(d.calls.run.length, 1, "no second request");
  assert.equal(snaps.at(-1).stage, "ready"); assert.equal(snaps.at(-1).pct, 100);
});

test("4 · errors: a private / deleted / age-restricted video gets ONE clear Arabic line; busy and quota errors keep the engine's message; no key and a bad link are explained", async () => {
  for (const status of [400, 403, 404]) {
    const d = deps({ run: async () => { throw Object.assign(new Error("Failed to fetch video"), { status }); } });
    await assert.rejects(V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: d.deps }), /لازم يكون عام/, String(status));
  }
  const busy = deps({ run: async () => { throw Object.assign(new Error("Google زحمة"), { status: 429 }); } });
  await assert.rejects(V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: busy.deps }), /Google زحمة/);
  await assert.rejects(V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { deps: deps().deps }), /محتاج مفتاح|مفتاح/);
  await assert.rejects(V.transcribeVideoLink("https://example.com/x", { apiKey: "AIzaV", deps: deps().deps }), /رابط فيديو يوتيوب/);
  const none = deps({ run: async () => ({ text: "[NO_SPEECH]" }) });
  await assert.rejects(V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: none.deps }), /مفيش كلام مسموع/);
  assert.equal(none.calls.set, 0, "a failed read is never cached");
  assert.equal(V.videoErrorMessage(Object.assign(new Error("x"), { status: 503 })), null);
});

test("5 · cancel: an AbortSignal stops the read at once and nothing is cached; an already-aborted signal never starts", async () => {
  const ctl = new AbortController();
  const d = deps({ run: ({ signal }) => new Promise((_, rej) => { signal.addEventListener("abort", () => rej(abortErr()), { once: true }); }) });
  const p = V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: d.deps, signal: ctl.signal });
  setTimeout(() => ctl.abort(), 30);
  await assert.rejects(p, { name: "AbortError" }); assert.equal(d.calls.set, 0);
  const done = new AbortController(); done.abort(); const d2 = deps();
  await assert.rejects(V.transcribeVideoLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: d2.deps, signal: done.signal }), { name: "AbortError" });
  assert.equal(d2.calls.run.length, 0);
});

test("6 · the request really sent to Gemini carries the URL and asks for LOW media resolution (an hour ≈ 100 k tokens instead of ≈ 1 M)", async () => {
  reset(); R.__resetRouter(); window.localStorage.clear(); setExtKeys({}); setEnginePrefs({ mode: "auto" });
  script("gemini:gemini-3.8-flash", { ok: "transcript" });
  await runTask({ apiKey: "AIzaV3850KEY0001", task: "audio", system: "s", models: ["gemini-3.8-flash"], parts: [{ fileData: { fileUri: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } }, { text: "go" }], spec: { levels: ["medium"], budget: 1024 }, maxOut: 2000, firstMs: 3000, idleMs: 3000 });
  const body = log.find((l) => l.lane === "gemini:gemini-3.8-flash").body;
  assert.equal(body.contents[0].parts[0].fileData.fileUri, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(body.generationConfig.mediaResolution, "MEDIA_RESOLUTION_LOW");
  log.length = 0;
  await runTask({ apiKey: "AIzaV3850KEY0001", task: "audio", system: "s", models: ["gemini-3.8-flash"], parts: [{ fileData: { fileUri: "https://generativelanguage.googleapis.com/v1beta/files/abc", mimeType: "audio/ogg" } }, { text: "go" }], spec: { levels: ["medium"], budget: 1024 }, maxOut: 2000, firstMs: 3000, idleMs: 3000 });
  assert.equal(log.find((l) => l.lane === "gemini:gemini-3.8-flash").body.generationConfig.mediaResolution, undefined, "an ordinary uploaded file is untouched");
});

test("7 · readLink makes a TEXT item that every later stage treats like a transcript (provenance: audio) — and the editor pastes links straight into it", async () => {
  const d = deps();
  const it = await D.readLink("https://youtu.be/dQw4w9WgXcQ", { apiKey: "AIzaV", deps: d.deps });
  assert.equal(it.t, "text"); assert.equal(it.label, "VIDEO"); assert.equal(it.video, true); assert.equal(it.audio, true);
  assert.equal(it.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"); assert.equal(it.text, TRANSCRIPT); assert.match(it.name, /dQw4w9WgXcQ/);
  assert.equal(it.prov.sourceType, "audio");
  const model = PV.buildSourceModel({ items: [it] }); assert.ok(model.text.includes("heparin"));
  const ed = read("src", "screens", "Editor.jsx");
  assert.match(ed, /import \{ parseYouTube \} from "\.\.\/lib\/videolink\.js"/);
  assert.match(ed, /const yt = parseYouTube\(text\);\s*\n\s*if \(yt\) \{ addLink\(yt\.url\); return; \}/);
  assert.match(ed, /readLink\(url, \{ apiKey, signal: ctrl\.signal/);
  assert.match(ed, /\[apiKey, applyItems, isLesson, addLink\]/);
  assert.match(read("src", "components", "SourceBox.jsx"), /رابط فيديو يوتيوب/);
});
