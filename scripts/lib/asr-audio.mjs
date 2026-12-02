/* ffmpeg helpers of the benchmark: pre-processing variants, cutting, and a Node stand-in for the app's packAudio (16 kHz mono Opus 20 kbps + the app's own chunk planner).
   The "dsp" variant APPROXIMATES the app's WebAudio chain (audiopack.js DSP) with ffmpeg filters: it is not sample-identical to what a phone sends. */
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSilenceMeter, findSilences, planChunks, CHUNK } from "../../src/lib/audiochunks.js";

const run = promisify(execFile);
export const PREPS = {
  raw: [],
  dsp: ["highpass=f=100", "equalizer=f=2800:t=q:w=1:g=3", "acompressor=threshold=0.063:ratio=3:attack=5:release=150:knee=2.8"],
  denoise: ["afftdn=nf=-25"],
  "dsp+denoise": ["afftdn=nf=-25", "highpass=f=100", "equalizer=f=2800:t=q:w=1:g=3", "acompressor=threshold=0.063:ratio=3:attack=5:release=150:knee=2.8"],
};
const dir = mkdtempSync(join(tmpdir(), "asr-"));
process.on("exit", () => { try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } });
let n = 0;
const tmp = (ext) => join(dir, `${++n}.${ext}`);
const CODEC = { ogg: ["-c:a", "libopus", "-b:a", "20k", "-application", "voip"], flac: ["-c:a", "flac"], mp3: ["-c:a", "libmp3lame", "-b:a", "48k"], wav: ["-c:a", "pcm_s16le"] };

/* → a new 16 kHz mono file; the source is only read (the raw recording stays for verification) */
export async function convert(src, { prep = "raw", ext = "ogg", from = null, to = null, copy = false } = {}) {
  if (!PREPS[prep]) throw new Error(`unknown --prep "${prep}" (${Object.keys(PREPS).join(", ")})`);
  const out = tmp(ext), cut = from === null ? [] : ["-ss", String(from), "-to", String(to)];
  const af = PREPS[prep].length ? ["-af", PREPS[prep].join(",")] : [];
  await run("ffmpeg", ["-v", "error", "-y", ...cut, "-i", src, ...af, ...(copy ? ["-c:a", "copy"] : ["-ac", "1", "-ar", "16000", ...CODEC[ext]]), out], { maxBuffer: 1 << 24 });
  return out;
}
export const blobOf = (path, type) => new Blob([readFileSync(path)], { type });
export const duration = (path) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).toString().trim());

export function silencesOf(path) {
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { maxBuffer: 1 << 30 });
  const meter = createSilenceMeter(16000);
  meter.push(new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.byteLength & ~3))));
  return findSilences(meter.finish());
}

/* the app's pack contract: { blob, chunks?, before, after, secs }.  chunking: { targetSecs, overlapSecs, vad } */
export async function packFile(src, { prep = "dsp", chunking = {} } = {}) {
  const packed = await convert(src, { prep });
  const secs = duration(packed);
  const { vad = true, ...over } = chunking;
  if (over.targetSecs && !over.triggerSecs) over.triggerSecs = over.targetSecs + CHUNK.minTailSecs;
  const plan = planChunks(secs, vad ? silencesOf(packed) : [], over);
  let chunks = null;
  if (plan.length > 1) chunks = await Promise.all(plan.map(async (p) => ({ ...p, blob: blobOf(await convert(packed, { from: p.from, to: p.to, copy: true }), "audio/ogg") })));
  return { blob: blobOf(packed, "audio/ogg"), chunks, before: statSync(src).size, after: statSync(packed).size, secs };
}
