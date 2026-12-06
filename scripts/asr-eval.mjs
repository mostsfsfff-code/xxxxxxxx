/* ASR benchmark on real lectures with human-reviewed references.  See benchmarks/asr/README.md.

     npm run asr:eval -- --manifest benchmarks/asr/manifest.json --engines app,gemini-transcribe [--limit-secs 180] [--prep raw|dsp|denoise|dsp+denoise]
         [--chunk-secs 300] [--overlap-secs 2] [--no-vad] [--no-lite-context] [--english suspect|lite|flash|off] [--prompt v407|v400] [--check on|off] [--terms pos|all]   (v4.07: the first value of each is the app default; the second is the pre-v4.07 behaviour) [--hyp name=dir] [--verify] [--out asr-results]
   Keys (only the engines you ask for): GEMINI_API_KEY · OPENAI_API_KEY · ELEVENLABS_API_KEY · AZURE_SPEECH_ENDPOINT + AZURE_SPEECH_KEY.
   The audio is sent to each provider you name. */
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, join, basename } from "node:path";
import { score } from "./lib/asr-metrics.mjs";
import { PROVIDERS, PRICE, fileProvider, save } from "./lib/asr-providers.mjs";
import { convert, duration, blobOf } from "./lib/asr-audio.mjs";
import { findWindows, disagreements, judge } from "./lib/asr-verify.mjs";
import { vocabularyTerms } from "../src/lib/audioterms.js";
import { transcribeViaModel, AUDIO_LANGS } from "../src/lib/transcribe-model.js";

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const die = (m) => { console.error(m); process.exit(2); };

const manifestPath = arg("manifest") || die("usage: npm run asr:eval -- --manifest <manifest.json> --engines app,gemini-transcribe");
const base = dirname(resolve(manifestPath));
const lectures = JSON.parse(readFileSync(manifestPath, "utf8")).lectures || die("manifest: no lectures");
const outDir = resolve(arg("out", "asr-results")); mkdirSync(outDir, { recursive: true });

const engines = Object.fromEntries(String(arg("engines", "app")).split(",").filter(Boolean).map((n) => [n, PROVIDERS[n] || die(`unknown engine "${n}": ${Object.keys(PROVIDERS).join(", ")}`)]));
argv.forEach((a, i) => { if (a === "--hyp") { const [name, dir] = argv[i + 1].split("="); engines[name] = fileProvider(resolve(dir)); } });

const chunking = { vad: !flag("no-vad"), ...(arg("chunk-secs") ? { targetSecs: Number(arg("chunk-secs")) } : {}), ...(arg("overlap-secs") ? { overlapSecs: Number(arg("overlap-secs")) } : {}) };
const limit = Number(arg("limit-secs", 0));                    // a short representative sample first: run this before paying for whole lectures

for (const l of lectures) {
  if (!l.id || !l.audio || !l.reference) die("every lecture needs id, audio, reference");
  if (!["real", "synthetic"].includes(l.kind)) die(`${l.id}: kind must be "real" or "synthetic"`);
  if (l.kind === "real" && !String(l.reviewedBy || "").trim()) die(`${l.id}: a real lecture needs reviewedBy (the person who checked the reference against the audio)`);
}

const rows = [];
for (const l of lectures) {
  let audio = resolve(base, l.audio), reference = readFileSync(resolve(base, l.reference), "utf8");
  if (limit) {
    if (!l.sampleReference) die(`${l.id}: --limit-secs needs "sampleReference" (the human transcript of the first ${limit} s)`);
    audio = await convert(audio, { ext: "wav", from: 0, to: limit }); reference = readFileSync(resolve(base, l.sampleReference), "utf8");
  }
  const secs = duration(audio);
  const items = (l.context || []).map((f) => ({ t: "text", name: basename(f), text: readFileSync(resolve(base, f), "utf8") }));
  const context = { title: l.title || "", items };
  const terms = vocabularyTerms(context, { max: 100 });
  const gold = l.terms ? readFileSync(resolve(base, l.terms), "utf8").split("\n").map((s) => s.trim()).filter(Boolean) : null;

  for (const [name, engine] of Object.entries(engines)) {
    const row = { lecture: l.id, kind: l.kind, engine: name, secs, sample: !!limit };
    const t0 = Date.now();
    try {
      const r = await engine({ id: l.id, audio, terms, context, prep: arg("prep"), chunking, liteContext: !flag("no-lite-context"), english: arg("english", "suspect"), prompt: arg("prompt", "v407"), check: arg("check", "on"), terms: arg("terms", "pos") });
      row.wallSecs = r.offline ? null : (Date.now() - t0) / 1000;      // includes this machine's ffmpeg pre-processing (stages: prepMs / requestMs)
      row.model = r.model; row.english = r.english; row.check = r.check || null; row.stages = r.stages || null; row.incomplete = !!r.incomplete;
      row.costUsd = r.cost ?? (PRICE[name] ? (PRICE[name] * secs) / 60 : null);
      row.scores = score(reference, r.text, { terms: gold });
      if (r.lowConfidence) row.lowConfidence = r.lowConfidence;
      save(join(outDir, `${l.id}.${name}.txt`), r.text);
      if (flag("verify") && r.pieces && r.pieces.length) row.verify = await verify({ audio, pieces: r.pieces, terms, reference });
    } catch (e) { row.error = e.skip ? `skipped: ${e.message}` : String(e.message || e).slice(0, 300); }
    rows.push(row);
    console.log(`${l.id} · ${name}: ${row.error || "done"}`);
  }
}

async function verify({ audio, pieces, terms, reference }) {
  const apiKey = process.env.GEMINI_API_KEY; if (!apiKey) return { error: "set GEMINI_API_KEY" };
  const t0 = Date.now(), { windows, share, found } = findWindows(pieces, { terms });
  const out = { windows: windows.length, found, audioShare: share, first: 0, second: 0, unclear: 0, failed: 0, items: [] };
  for (const w of windows) {
    try {
      const data = Buffer.from(await blobOf(await convert(audio, { from: w.from, to: w.to }), "audio/ogg").arrayBuffer()).toString("base64");      // cut from the RAW recording
      const heard = await transcribeViaModel({ apiKey, parts: [{ inlineData: { mimeType: "audio/ogg", data } }], languageCodes: [...AUDIO_LANGS] });
      for (const d of disagreements(w.piece.text, heard)) { const who = judge(reference, d); out[who]++; out.items.push({ at: Math.round(w.from), first: d.first, second: d.second, who }); }
    } catch (e) { out.failed++; }
  }
  out.secs = (Date.now() - t0) / 1000; out.costUsd = (0.005 * share * duration(audio)) / 60;
  return out;
}

const pct = (v) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(1)}`);
const n = (v, d = 1) => (v === null || v === undefined ? "–" : v.toFixed(d));
let md = `# ASR results\n\nRun ${new Date().toISOString()} · prep ${arg("prep", "engine default")} · chunking ${JSON.stringify(chunking)}${limit ? ` · SAMPLE of ${limit} s` : ""}\n`;
for (const kind of ["real", "synthetic"]) {                    // never mixed in one table
  const set = rows.filter((r) => r.kind === kind); if (!set.length) continue;
  md += `\n## ${kind === "real" ? "Real lectures (human-reviewed references)" : "SYNTHETIC inputs: pipeline checks only, they prove nothing about accuracy"}\n\n`;
  md += "| lecture | engine | WER% | CER% | term P / R / F1 | numbers P / R | units P / R | abbr R | del | ins | invented runs | unsupported EN | wall s | cost $ |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n";
  for (const r of set) {
    if (r.error) { md += `| ${r.lecture} | ${r.engine} | ${r.error.replace(/\|/g, "/")} |||||||||||| |\n`; continue; }
    const s = r.scores;
    md += `| ${r.lecture} | ${r.engine}${r.incomplete ? " (INCOMPLETE)" : ""} | ${pct(s.wer)} | ${pct(s.cer)} | ${pct(s.terms.precision)} / ${pct(s.terms.recall)} / ${pct(s.terms.f1)} | ${pct(s.numbers.precision)} / ${pct(s.numbers.recall)} | ${pct(s.units.precision)} / ${pct(s.units.recall)} | ${pct(s.abbreviations.recall)} | ${s.deletions} | ${s.insertions} | ${s.insertedRuns.length} | ${s.unsupportedEnglish} | ${n(r.wallSecs)} | ${n(r.costUsd, 4)} |\n`;
  }
  for (const r of set) {
    if (r.stages) md += `\n- ${r.lecture} · ${r.engine} stages (ms): ${JSON.stringify(r.stages)}`;
    if (r.verify && !r.verify.error) md += `\n- ${r.lecture} · selective verification: ${r.verify.windows}/${r.verify.found} windows, ${pct(r.verify.audioShare)}% of the audio, +${n(r.verify.secs)} s (run one by one), disagreements judged: first right ${r.verify.first} · second right ${r.verify.second} · unclear ${r.verify.unclear} · failed requests ${r.verify.failed}`;
  }
  md += "\n";
}
save(join(outDir, "report.md"), md);
save(join(outDir, "results.json"), JSON.stringify(rows, null, 2));
console.log(`\n${md}\nwritten to ${outDir}`);
