/* v3.94 · LIVE A/B on one real recording: the current engine against gemini-3.5-transcribe (+ customVocabulary).  Needs a real key and a real lecture; run it yourself:

     GEMINI_API_KEY=... npm run audio:ab -- --audio lecture.mp3 --terms "Taenia coli,Appendices epiploicae,Hepatic duct,Duodenum,Gastrointestinal tract" [--ref reference.txt]
         [--price-a-in 0.25 --price-a-out 1.5]   (USD per 1M tokens of the current model — read them from Google's pricing page; the transcribe model's $2 / $12 are built in)

   --audio  an already small file (≤ 18 MB, mp3 / ogg / m4a / wav): this script sends it inline, it does not pack it the way the app does
   --terms  the English terms that really ARE said in the lecture (the ground truth of the comparison); --ref optional: a human transcript, only used for a rough length ratio
   Output: per engine → wall time, requests, Google's own token counts, term recall (how many expected terms came out in Latin letters), Arabic-letter remnants of those terms, cost if prices are given.
   Verdict rule (printed at the end): switch to the transcribe model only if its recall is higher by ≥ 5 points AND it is not slower AND not dearer.  A single lecture is anecdote: run it on 3+. */
import { readFileSync } from "node:fs";
import { AUDIO_SYSTEM, AUDIO_USER, cleanTranscript } from "../src/lib/audio.js";
import { gerCorrect } from "../src/lib/audioger.js";
import { transcribeViaModel, vocabularyFor } from "../src/lib/transcribe-model.js";
import { contextTerms } from "../src/lib/audioterms.js";
import { MODELS, TRANSCRIBE_MODEL } from "../src/lib/models.js";

const arg = (n, d = "") => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const KEY = process.env.GEMINI_API_KEY, file = arg("audio");
if (!KEY || !file) { console.error("usage: GEMINI_API_KEY=... npm run audio:ab -- --audio lecture.mp3 --terms \"Term one,Term two\" [--ref ref.txt]"); process.exit(2); }
const expected = arg("terms").split(",").map((s) => s.trim()).filter(Boolean);
const ref = arg("ref") ? readFileSync(arg("ref"), "utf8") : "";
const bytes = readFileSync(file); if (bytes.length > 18 * 1024 * 1024) { console.error("file too big for an inline request (18 MB): pack it first"); process.exit(2); }
const ext = file.split(".").pop().toLowerCase(), mime = { mp3: "audio/mp3", ogg: "audio/ogg", m4a: "audio/m4a", wav: "audio/wav", opus: "audio/ogg" }[ext] || "audio/mp3";
const audioPart = { inlineData: { mimeType: mime, data: bytes.toString("base64") } };
const API = "https://generativelanguage.googleapis.com/v1beta/models";
const post = async (model, body) => { const r = await fetch(`${API}/${model}:generateContent`, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": KEY }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${model}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j; };
const textOf = (j) => ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
const tok = (u = {}) => ({ in: u.promptTokenCount || 0, out: u.candidatesTokenCount || 0, thinking: u.thoughtsTokenCount || 0 });

const score = (text) => {
  const low = text.toLowerCase(); let hit = 0; for (const t of expected) if (low.includes(t.toLowerCase())) hit++;
  return { recall: expected.length ? hit / expected.length : NaN, hit, of: expected.length, chars: text.length, ratio: ref ? text.length / ref.length : NaN };
};
const results = [];
const run = async (name, fn) => { const t0 = Date.now(); try { const r = await fn(); results.push({ name, ms: Date.now() - t0, ...r, ...score(r.text) }); } catch (e) { results.push({ name, error: String(e.message || e) }); } };
const terms = contextTerms({ title: file.split("/").pop(), items: [] });

await run("A · current engine (Lite audio → local → GER)", async () => {
  const j = await post(MODELS.audio, { systemInstruction: { parts: [{ text: AUDIO_SYSTEM }] }, contents: [{ role: "user", parts: [audioPart, { text: AUDIO_USER }] }], generationConfig: { thinkingConfig: { thinkingLevel: "medium", includeThoughts: false } } });
  const heard = cleanTranscript(textOf(j)); let t = tok(j.usageMetadata), reqs = 1;
  const g = await gerCorrect(heard, { apiKey: KEY, models: ["gemini-3.6-flash"], terms });
  if (g.requests) { reqs += g.requests; if (g.tokens) { t = { in: t.in + (g.tokens.in || 0), out: t.out + (g.tokens.out || 0), thinking: t.thinking + (g.tokens.thinking || 0) }; } }
  return { text: g.text, reqs, tokens: t, price: [arg("price-a-in"), arg("price-a-out")], gerMs: g.ms, local: g.local };
});
await run("B · gemini-3.5-transcribe + customVocabulary", async () => {
  const body = { contents: [{ role: "user", parts: [audioPart] }], generationConfig: { audioTranscriptionConfig: { mode: "VERBATIM", customVocabulary: vocabularyFor([...expected, ...terms]).slice(0, 100) } } };
  const j = await post(TRANSCRIBE_MODEL, body);
  return { text: cleanTranscript(textOf(j)), reqs: 1, tokens: tok(j.usageMetadata), price: [2, 12] };
});
await run("C · gemini-3.5-transcribe, no vocabulary", async () => {
  const j = await post(TRANSCRIBE_MODEL, { contents: [{ role: "user", parts: [audioPart] }], generationConfig: { audioTranscriptionConfig: { mode: "VERBATIM" } } });
  return { text: cleanTranscript(textOf(j)), reqs: 1, tokens: tok(j.usageMetadata), price: [2, 12] };
});
await run("D · gemini-3.5-transcribe + vocabulary → local → GER", async () => {
  const j = await post(TRANSCRIBE_MODEL, { contents: [{ role: "user", parts: [audioPart] }], generationConfig: { audioTranscriptionConfig: { mode: "VERBATIM", customVocabulary: vocabularyFor([...expected, ...terms]).slice(0, 100) } } });
  const g = await gerCorrect(cleanTranscript(textOf(j)), { apiKey: KEY, models: ["gemini-3.6-flash"], terms });
  return { text: g.text, reqs: 1 + (g.requests || 0), tokens: tok(j.usageMetadata), price: [2, 12], gerMs: g.ms, local: g.local };
});

console.log(`\n${file} · ${(bytes.length / 1048576).toFixed(1)} MB · ${expected.length} expected terms`);
for (const r of results) {
  if (r.error) { console.log(`\n${r.name}\n  FAILED: ${r.error}`); continue; }
  const [pi, po] = (r.price || []).map(Number), cost = Number.isFinite(pi) && Number.isFinite(po) ? ((r.tokens.in * pi + (r.tokens.out + r.tokens.thinking) * po) / 1e6).toFixed(4) : "n/a (give --price-a-in / --price-a-out)";
  console.log(`\n${r.name}\n  time ${(r.ms / 1000).toFixed(1)} s · requests ${r.reqs} · tokens in ${r.tokens.in} / out ${r.tokens.out} / thinking ${r.tokens.thinking} (transcription request only) · cost ≈ $${cost}\n  term recall ${r.hit}/${r.of} (${Math.round(r.recall * 100)}%) · length ratio vs reference ${Number.isFinite(r.ratio) ? r.ratio.toFixed(2) : "n/a"}`);
}
const A = results[0], B = results[1];
if (A && B && !A.error && !B.error) {
  const better = B.recall - A.recall >= 0.05, notSlower = B.ms <= A.ms;
  console.log(`\nverdict on THIS lecture: transcribe+vocabulary is ${better ? "" : "NOT "}≥ 5 points better on recall, ${notSlower ? "" : "NOT "}as fast. Switch it on (setTranscribeModel(true)) only if this holds on 3+ lectures and the cost line agrees.`);
}
