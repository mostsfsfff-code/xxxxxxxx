/* Benchmark-only adapters.  Keys come from the environment of whoever runs the benchmark (BYOK); NOTHING here is part of the app.
   Every engine gets the same expected words (from the lecture's own context files, never from the reference). */
import { readFileSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { transcribeAudio, cleanTranscript, AUDIO_SYSTEM, AUDIO_USER, LITE_NOTE, contextNote } from "../../src/lib/audio.js";
import { pickPrompts } from "../../src/lib/audioprompt.js";
import { runTask } from "../../src/lib/gemini.js";
import { transcribeViaModel, vocabularyFor, AUDIO_LANGS } from "../../src/lib/transcribe-model.js";
import { MODELS, TRANSCRIBE_MODEL } from "../../src/lib/models.js";
import { convert, blobOf, packFile } from "./asr-audio.mjs";

const need = (...names) => { const miss = names.filter((n) => !process.env[n]); if (miss.length) throw Object.assign(new Error(`set ${miss.join(" and ")}`), { skip: true }); return names.map((n) => process.env[n]); };
const asJson = async (res, who) => { const t = await res.text(); if (!res.ok) throw new Error(`${who}: ${res.status} ${t.slice(0, 300)}`); return JSON.parse(t); };
const keyterms = (terms) => terms.filter((t) => t.length <= 50 && t.split(" ").length <= 5 && !/[<>{}\[\]\\]/.test(t)).slice(0, 100);

/* list prices in USD per minute of audio, read on 2026-12-03; check the provider's page before relying on them */
export const PRICE = {
  app: null,                                                   // token priced, estimated below
  "gemini-transcribe": 0.005,                                  // $2 / 1M audio in + $12 / 1M text out
  openai: 0.0045,
  mai: 0.36 / 60,                                              // $0.10/h is a launch price that ends 2026-12-31
  "scribe_v2": (0.20 + 0.05) / 60,
  "scribe_v3": (0.20 + 0.05) / 60,
  "scribe_v2_medical": (0.20 + 0.05) / 60,
};
const appCost = (secs, text) => (secs * 32 * 0.5 + (text.length / 2.5) * 1.5) / 1e6;     // Flash-Lite list price; output tokens guessed from characters, thinking not counted

/* time this machine spent preparing the file, apart from the provider's own answer time */
const staged = (engine) => async (o) => {
  const t0 = Date.now(); let prepMs = 0;
  const prepare = async (opts = {}) => { const t = Date.now(), p = await convert(o.audio, { prep: o.prep || "raw", ...opts }); prepMs = Date.now() - t; return p; };
  const r = await engine({ ...o, prepare });
  return { ...r, stages: { prepMs, requestMs: Date.now() - t0 - prepMs } };
};

export const PROVIDERS = {
  /* the app's real engine (transcribeAudio: chunking, fail-over, loop guard, local correction, GER); only the packing is done by ffmpeg instead of WebCodecs */
  app: async ({ audio, context, prep, chunking, tmodel = "", liteModels, liteContext, english = "suspect", prompt = "v407", check = "on", terms = "pos" }) => {
    const [apiKey] = need("GEMINI_API_KEY");
    const pieces = [], blobs = new Map(), used = new Set();                       // what each piece heard, for the verification experiment
    let packed;
    const key = (parts) => (parts.find((p) => p.inlineData) || { inlineData: { data: "" } }).inlineData.data;
    const deps = {
      uploads: false, cache: { get: async () => null, set: async () => {} }, tmodel,
      parts: { get: async () => ({}), set: async () => {}, del: async () => {} },
      ...(liteModels ? { liteModels } : {}), ...(liteContext === false ? { liteContext: false } : {}),
      prompts: pickPrompts({ system: AUDIO_SYSTEM, user: AUDIO_USER, note: LITE_NOTE, context: contextNote }, prompt === "v407" ? "v407" : "v400"),      // v4.07: --prompt v400|v407
      termsPos: terms === "pos",                                                                                                // v4.07: --terms all|pos (positional terms)
      checkOn: check === "on",                                                                                                  // v4.07: --check off|on (audiocheck.js)
      pack: async () => {
        packed = await packFile(audio, { prep: prep || "dsp", chunking });
        const list = packed.chunks || [{ from: 0, to: packed.secs, blob: packed.blob }];
        for (const c of list) blobs.set(Buffer.from(await c.blob.arrayBuffer()).toString("base64"), c);
        return packed;
      },
      run: async (args) => {
        const r = await runTask(args), c = blobs.get(key(args.parts));
        used.add(r.model || args.models[0]);
        if (c) pieces.push({ from: c.from, to: c.to, text: cleanTranscript(r.text) });
        return r;
      },
    };
    const file = Object.assign(blobOf(audio, "audio/mpeg"), { name: basename(audio) });
    const r = await transcribeAudio(file, { apiKey, deps, context, english });
    return { text: r.text, stages: r.timing, incomplete: !!r.incomplete, model: tmodel || [...used].join(" + "), english: r.english, check: r.check, pieces: pieces.sort((a, b) => a.from - b.from), cost: tmodel ? null : appCost(packed.secs, r.text) };
  },

  /* the app's Flash-Lite path with ONE Lite engine, so the two can be compared on the same lecture (the report names every model that actually answered) */
  "lite-3.1": (o) => PROVIDERS.app({ ...o, liteModels: [MODELS.audio] }),
  "lite-3.5": (o) => PROVIDERS.app({ ...o, liteModels: [MODELS.primary] }),

  "gemini-transcribe": staged(async ({ terms, prepare }) => {
    const [apiKey] = need("GEMINI_API_KEY");
    const data = readFileSync(await prepare()).toString("base64");
    const text = await transcribeViaModel({ apiKey, model: TRANSCRIBE_MODEL, parts: [{ inlineData: { mimeType: "audio/ogg", data } }], vocabulary: vocabularyFor(terms), languageCodes: [...AUDIO_LANGS], timeoutMs: 600000 });
    return { text, model: TRANSCRIBE_MODEL };
  }),

  openai: staged(async ({ terms, prepare }) => {
    const [key] = need("OPENAI_API_KEY");
    const form = new FormData();
    form.append("file", blobOf(await prepare(), "audio/ogg"), "audio.ogg");
    form.append("model", "gpt-transcribe");
    for (const t of keyterms(terms)) form.append("keywords[]", t);
    for (const l of ["ar", "en"]) form.append("languages[]", l);
    const j = await asJson(await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form }), "openai");
    return { text: j.text, model: "gpt-transcribe" };
  }),

  mai: staged(async ({ terms, prepare }) => {
    const [endpoint, key] = need("AZURE_SPEECH_ENDPOINT", "AZURE_SPEECH_KEY");
    const form = new FormData();
    form.append("audio", blobOf(await prepare({ ext: "mp3" }), "audio/mpeg"), "audio.mp3");
    form.append("definition", JSON.stringify({ enhancedMode: { enabled: true, model: "MAI-Transcribe-2", modelOptions: { transcribeStyle: "verbatim" } }, phraseList: { phrases: keyterms(terms) } }));
    const j = await asJson(await fetch(`${endpoint.replace(/\/$/, "")}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`, { method: "POST", headers: { "Ocp-Apim-Subscription-Key": key }, body: form }), "mai");
    const text = (j.combinedPhrases || j.phrases || []).map((p) => p.text).join(" ");
    if (!text) throw new Error("mai: no text in the response (check the response schema)");
    return { text, model: "MAI-Transcribe-2" };
  }),

  scribe_v2: staged((o) => scribe("scribe_v2", o)),
  scribe_v3: staged((o) => scribe("scribe_v3", o)),
  scribe_v2_medical: staged((o) => scribe("scribe_v2_medical", o)),
};

async function scribe(model, { terms, prepare }) {
  const [key] = need("ELEVENLABS_API_KEY");
  const form = new FormData();
  form.append("model_id", model);
  form.append("file", blobOf(await prepare(), "audio/ogg"), "audio.ogg");
  form.append("tag_audio_events", "false");
  for (const t of keyterms(terms)) form.append("keyterms", t);
  const j = await asJson(await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form }), model);
  const low = (j.words || []).filter((w) => w.type !== "spacing" && typeof w.logprob === "number" && w.logprob < -1);
  return { text: j.text, model, lowConfidence: low.map((w) => ({ word: w.text, start: w.start, logprob: w.logprob })) };
}

/* transcripts produced elsewhere (Jais-ASR / ArAZN on a GPU machine, the app on a phone …): <dir>/<lecture id>.txt */
export const fileProvider = (dir) => async ({ id }) => ({ text: readFileSync(join(dir, `${id}.txt`), "utf8"), model: `file:${dir}`, offline: true });
export const save = (path, text) => writeFileSync(path, text, "utf8");
