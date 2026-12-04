/* ───────────── Honest progress for a recording (v3.84.8) ─────────────
   Before: «100 %» meant «the last byte left the phone». After it Google still had to make the file ACTIVE (PROCESSING, up to a minute for an hour of sound) and the model
   still had to transcribe it, so the student stared at «100 %» and a disabled button for a long time, twice.
   Now the bar belongs to the WHOLE job and is split into named stages. It never shows 100 % before the stage «ready», and it never goes backwards:

     with compression:     packing 0–15 · uploading 15–75 · processing 75–85 · transcribing 85–99 · ready 100
     without compression:  uploading 0–70 · processing 70–82 · transcribing 82–99 · ready 100

   Pure and dependency free (no network, no DOM): every rule is unit-tested. */
export const STAGES = ["packing", "uploading", "processing", "transcribing", "ready"];
const SPANS_PACK = { packing: [0, 15], uploading: [15, 75], processing: [75, 85], transcribing: [85, 99], ready: [100, 100] };
const SPANS_RAW = { uploading: [0, 70], processing: [70, 82], transcribing: [82, 99], ready: [100, 100] };

/* Google's Files API: PROCESSING → ACTIVE is polled gently at first, never with one long fixed sleep: 1 s, 2 s, then every 3 s */
export const POLL_STEPS_MS = [1000, 2000, 3000];
export const pollDelayMs = (n) => POLL_STEPS_MS[Math.min(Math.max(0, n | 0), POLL_STEPS_MS.length - 1)];

/* a fraction for a wait of unknown length: always < 1, quick at first, slower later */
export const creep = (elapsedMs, tauMs = 20000) => Math.min(0.999, 1 - Math.exp(-Math.max(0, elapsedMs) / Math.max(1, tauMs)));

const mb = (n) => { const v = n / 1048576; return (v > 0 && v < 0.1 ? v.toFixed(2) : v.toFixed(1)); };
/* the sentence the student reads once the compression is done; it stays visible (as `note`) for the rest of the job */
export const packedMessage = (before, after) => `تم ضغط الصوت من ${mb(before)} ميجا إلى ${mb(after)} ميجا`;
/* the real time of each stage, shown when the job is ready and written to the debug log.
   v3.91: «ضغط 12ث · تفريغ Lite 95ث · تصحيح طبي 6ث (14 مصطلح)» — `lite` says which family heard the lecture (Lite, or Flash after a fail-over), `ger` is the time of the one text correction
   request (null / absent = the stage was skipped: it is not mentioned) and `gerN` how many terms it restored; «إعادات N» only when a piece really moved to another model.
   Called with the old three numbers only (no `lite`, no `ger`) it prints the old line, unchanged. */
const secsText = (ms) => { const s = Math.max(0, ms) / 1000; return s < 10 ? s.toFixed(1) : String(Math.round(s)); };
export const timingLine = ({ pack = 0, transcribe = 0, retries = 0, lite, ger, gerN = 0, neutral = false } = {}) => {
  if (lite === undefined && ger === undefined) return `ضغط ${secsText(pack)}ث · تفريغ ${secsText(transcribe)}ث · إعادات ${retries | 0}`;
  return [
    `ضغط ${secsText(pack)}ث`,
    neutral ? `تفريغ ${secsText(transcribe)}ث` : `تفريغ ${lite === false ? "Flash" : "Lite"} ${secsText(transcribe)}ث`,
    typeof ger === "number" ? `تصحيح طبي ${secsText(ger)}ث (${gerN | 0} مصطلح)` : "",
    (retries | 0) > 0 ? `إعادات ${retries | 0}` : "",
  ].filter(Boolean).join(" · ");
};
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

export function createAudioProgress({ packing = true, emit = () => {}, now = () => Date.now() } = {}) {
  let spans = packing ? SPANS_PACK : SPANS_RAW;
  let pct = 0, stage = null, upT0 = 0, last = null, note = "";
  const publish = (st, frac, label, detail = "") => {
    const span = spans[st] || spans.uploading;
    let p = Math.round(span[0] + clamp01(frac) * (span[1] - span[0]));
    if (st !== "ready") p = Math.min(99, p);                      // 100 % is reserved for «ready»
    pct = Math.max(pct, p);                                       // never backwards
    stage = st;
    last = { stage: st, pct, stagePct: Math.round(clamp01(frac) * 100), label, detail, note };
    try { emit(last); } catch (e) { /* a UI problem never stops the job */ }
    return last;
  };
  return {
    get pct() { return pct; },
    get stage() { return stage; },
    get last() { return last; },
    packing: (frac) => publish("packing", frac, `جاري ضغط الصوت لتسريع الرفع... ${Math.round(clamp01(frac) * 100)}%`),
    packed: (before, after) => { note = packedMessage(before, after); return publish("packing", 1, note, `${mb(before)} → ${mb(after)} MB`); },
    /* compression turned out not to apply: the bar is re-split without the packing stage (uploading fills 0–70 %) */
    skipPacking: () => { spans = SPANS_RAW; return stage && stage !== "packing" ? last : publish("uploading", 0, "جاري رفع الصوت إلى السيرفر…"); },
    uploading: (done, total) => {
      const t = now(); if (!upT0) upT0 = t;
      const frac = total > 0 ? done / total : 0, secs = Math.max(0.001, (t - upT0) / 1000);
      const speed = done > 0 && t > upT0 ? done / 1048576 / secs : 0;
      const detail = `${mb(done)} من ${mb(total)} ميجا${speed > 0 ? ` · ${speed.toFixed(1)} ميجا/ث` : ""}`;
      return publish("uploading", frac, `جاري رفع الصوت إلى السيرفر… ${Math.round(clamp01(frac) * 100)}%`, detail);
    },
    processing: (elapsedMs = 0) => publish("processing", creep(elapsedMs, 25000), "جاري تجهيز الملف على سيرفرات جوجل…", elapsedMs > 0 ? `${Math.round(elapsedMs / 1000)} ث` : ""),
    transcribing: (chars = 0, expectedChars = 0) =>
      publish("transcribing", expectedChars > 0 ? Math.min(0.97, chars / expectedChars) : creep(chars, 12000), "جاري تفريغ المحاضرة الصوتية…", chars > 0 ? `${chars} حرف` : ""),
    /* v3.87 · a long recording is transcribed in parallel pieces: `fracs` = the progress (0–1) of every piece. The bar then has no upload / processing stage: transcribing fills 15–99 % */
    chunks: (fracs, retries = 0) => {
      spans = { ...spans, transcribing: [spans.packing ? spans.packing[1] : 0, 99] };
      const n = fracs.length, done = fracs.filter((f) => f >= 1).length, sum = fracs.reduce((t, f) => t + clamp01(f), 0);
      return publish("transcribing", n ? Math.min(0.97, sum / n) : 0, `جاري التفريغ المتوازي: ${done} من ${n} مقاطع...`, retries > 0 ? `إعادات ${retries}` : "");
    },
    /* a stage with its own wording (e.g. opening a YouTube video: there is nothing to upload) */
    stage: (st, frac, label, detail = "") => publish(st, frac, label, detail),
    ready: (label = "الصوت جاهز ✓") => publish("ready", 1, label),
  };
}
