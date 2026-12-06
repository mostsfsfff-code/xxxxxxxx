/* ───────────── Shrink a recording BEFORE it is uploaded (v3.42 → phase 1/3: every format, always packed) ─────────────
   The upload is the slow part, not Google: a 23 MB recording took 160 s on a ~1.1 Mbit/s uplink (typical ADSL / mobile in Egypt).
   Gemini turns every recording into 16 kHz mono speech anyway and charges 32 tokens per SECOND whatever the file size, so the extra bytes
   (stereo, 44.1 kHz, 128-320 kbps) are pure upload time: they carry nothing the model uses.

   So EVERY recording is re-encoded here, on the phone, to what speech needs: 16 kHz mono Opus at 20 kbps (Opus "voip/voice" tuning) inside an Ogg file.
   One hour: 50-100 MB → about 9 MB.

   Decoding (nothing is hard-coded to one format; the container is recognised by its magic bytes first, by its name / MIME type second):
     1. WebCodecs `AudioDecoder`, STREAMING: the file is demuxed in 1 MiB windows and every decoded block goes straight to the encoder, so the memory used
        does not depend on the length of the recording.  Demuxers written here: MP3, AAC-ADTS, M4A / MP4 (AAC-LC and HE-AAC, not fragmented),
        OGG (Opus, Vorbis), WebM / Matroska (Opus, Vorbis, AAC, MP3).
     2. WAV (plain PCM 8/16/24/32-bit int, 32/64-bit float, also WAVE_FORMAT_EXTENSIBLE) is converted by this module itself: no decoder needed.
     3. Fallback: `AudioContext.decodeAudioData` on pieces of ≤ 4 minutes (mp3 / wav / m4a are cut on frame boundaries; a container that cannot be cut is decoded
        whole only up to `PACK.wholeMax` bytes, because decodeAudioData holds the whole result in memory).
   If one way fails (a decoder that is missing, a codec it does not know, an error half way) the next way starts again from a clean encoder.

   The raw file is uploaded ONLY when packing is technically impossible, and the reason is always reported through `onReport` (the app writes it to the debug log):
     no-webcodecs (no AudioEncoder: there is nothing that can make Opus), opus-config-unsupported, over-pack-limit, tiny-file,
     <format>-needs-webcodecs-decoder-and-too-big-to-decode-whole, decode-failed, encoder-failed, not-smaller-than-original (the original is already smaller than 20 kbps Opus).
   v3.91 · BEFORE the compression the decoded speech goes through a light local clean-up (OfflineAudioContext: high-pass 100 Hz → +3 dB presence at 2.8 kHz → gentle compressor)
   so a weak room, a distant lecturer or a boomy phone microphone reach the speech-to-text model clearer (consonants are what separates «Cancellous» from «كامسل»).
   It works on ~20 s windows with a short run-in (no clicks at the joins) and falls back to the raw samples, silently, at the first error or memory problem.
   This module never throws a problem at the student; the only exception is the student's own cancel (AbortError).
   Everything that touches the browser is injectable (`deps`), and the pure parts (Ogg writer, demuxers, resampler, PCM reader) are exported and tested. */

import { CHUNK, createSilenceMeter, findSilences, silenceThreshold, planChunks, planNextCut, finishPlan } from "./audiochunks.js";

const RATE = 16000;
export const PACK = {
  bitrate: 20000,                 // bits per second of the packed speech: 16–20 kbps keeps wideband speech intelligible (drug names, doses) → ≈ 7–9 MB per hour
  minBytes: 4096,                 // below this the file is empty / corrupt, not worth a decoder
  maxBytes: 150 * 1024 * 1024,    // equal to the app's own limit (audio.js MAX_AUDIO): everything below it is streamed, so size does not decide the memory used
  pieceSecs: 240,                 // one decoded piece of the AudioContext fallback (bounds memory: 4 min of 44.1 kHz stereo ≈ 85 MB as float)
  pieceBytes: 3 * 1024 * 1024,
  window: 1024 * 1024,            // the streaming reader keeps ONE window of the file in memory
  wholeMax: 12 * 1024 * 1024,     // containers the AudioContext fallback cannot cut are decoded whole only up to this size
  minGain: 1,                     // the packed file must be SMALLER than the original, else the original (already compact) is sent
  complexity: 8,                  // Opus encoder complexity: cheap at 16 kHz mono, better quality at 20 kbps
  clean: true,                    // v3.91: the local speech clean-up before the encoder (see DSP); false = the decoded samples go to the encoder untouched
};

/* v3.91 · the light speech chain (all numbers in ONE place; nothing is tuned per recording) */
export const DSP = {
  highpass: { frequency: 100, Q: 0.7 },                                   // rumble, wind, handling noise below the voice
  presence: { frequency: 2800, Q: 1, gain: 3 },                           // +3 dB where consonants live
  compressor: { threshold: -24, knee: 18, ratio: 3, attack: 0.005, release: 0.15 },   // a far-away voice and a near one end up at a similar level
  windowSecs: 20,                                                         // rendered in windows: memory stays small whatever the length of the recording
  prerollSecs: 0.4,                                                       // the end of the previous window is rendered first and dropped, so the filters and the compressor are already settled at the join
  minSecs: 0.1,                                                           // a window shorter than this goes through raw (an OfflineAudioContext of a few samples is refused by some browsers)
  maxFails: 2,                                                            // after this many failed windows the rest of the recording is not tried again (it would only repeat the memory error)
};

const ext = (n) => ((n || "").split(".").pop() || "").toLowerCase();
const abortError = () => Object.assign(new Error("abort"), { name: "AbortError" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (reason, extra = {}) => Object.assign(new Error(reason), { packReason: reason, packExtra: extra });
const ascii = (u, o, n) => String.fromCharCode(...u.subarray(o, o + n));

/* ── Ogg / Opus writer ── */
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; }
  return t;
})();
const crc32 = (u8) => { let c = 0; for (let i = 0; i < u8.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) & 0xff) ^ u8[i]]) >>> 0; return c >>> 0; };

/* samples (at 48 kHz, the unit Ogg Opus counts in) inside one Opus packet, from its TOC byte */
export function opusSamples48k(p) {
  if (!p || !p.length) return 0;
  const toc = p[0], cfg = toc >> 3, code = toc & 3;
  const ms = cfg < 12 ? [10, 20, 40, 60][cfg & 3] : cfg < 16 ? [10, 20][cfg & 1] : [2.5, 5, 10, 20][cfg & 3];
  const frames = code === 0 ? 1 : code === 3 ? (p[1] || 1) & 0x3f : 2;
  return Math.round(frames * ms * 48);
}

export function oggPage({ serial, seq, granule, flags, packets }) {
  const segs = [];
  for (const p of packets) { for (let n = p.length; n >= 255; n -= 255) segs.push(255); segs.push(p.length % 255); }
  if (segs.length > 255) throw new Error("ogg: too many segments");
  const dataLen = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + segs.length + dataLen), dv = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags], 0);                       // "OggS", version 0, header-type flags
  dv.setUint32(6, granule % 4294967296, true); dv.setUint32(10, Math.floor(granule / 4294967296), true);
  dv.setUint32(14, serial >>> 0, true); dv.setUint32(18, seq, true);
  out[26] = segs.length; out.set(segs, 27);
  let o = 27 + segs.length;
  for (const p of packets) { out.set(p, o); o += p.length; }
  dv.setUint32(22, crc32(out), true);
  return out;
}

export function opusHead(preSkip, inputRate = RATE, channels = 1) {
  const h = new Uint8Array(19), dv = new DataView(h.buffer);
  h.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);           // "OpusHead"
  h[8] = 1; h[9] = channels; dv.setUint16(10, preSkip, true); dv.setUint32(12, inputRate, true); dv.setInt16(16, 0, true); h[18] = 0;
  return h;
}

/* packets (Uint8Array[]) → one Ogg Opus file.  `inputSamples` (at 16 kHz) trims the encoder's padding off the end. */
export function oggOpusFile(packets, { head, inputSamples, serial = (Math.random() * 4294967295) >>> 0 } = {}) {
  const h = head && head.length >= 19 ? head : opusHead(312);
  const preSkip = new DataView(h.buffer, h.byteOffset, h.byteLength).getUint16(10, true);
  const tags = new Uint8Array(8 + 4 + 6 + 4), tv = new DataView(tags.buffer);
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0); tv.setUint32(8, 6, true); tags.set([0x63, 0x6c, 0x69, 0x6e, 0x69, 0x78], 12); tv.setUint32(18, 0, true);
  const pages = [oggPage({ serial, seq: 0, granule: 0, flags: 2, packets: [h] }), oggPage({ serial, seq: 1, granule: 0, flags: 0, packets: [tags] })];
  const total = packets.reduce((n, p) => n + opusSamples48k(p), 0);
  const end = Number.isFinite(inputSamples) ? Math.min(total, preSkip + Math.round(inputSamples * 3)) : total;   // 48000 / 16000 = 3
  let seq = 2, cum = 0;
  for (let i = 0; i < packets.length; i += 50) {
    const group = packets.slice(i, i + 50), last = i + 50 >= packets.length;
    for (const p of group) cum += opusSamples48k(p);
    pages.push(oggPage({ serial, seq: seq++, granule: last ? end : cum, flags: last ? 4 : 0, packets: group }));
  }
  return new Blob(pages, { type: "audio/ogg" });
}

/* ── sample-rate conversion: a STREAMING area-average resampler (box filter = a cheap low-pass, so 48 / 44.1 kHz → 16 kHz does not alias) ── */
export function createResampler(from, to) {
  if (from === to) return { process: (x) => x };
  const step = from / to, k = Math.round(step);
  if (k >= 1 && Math.abs(step - k) < 1e-9) {                            // 48 k → 16 k, 32 k → 16 k, 96 k → 16 k …: plain average of k samples
    let acc = 0, cnt = 0;
    return {
      process(x) {
        const out = new Float32Array(Math.floor((cnt + x.length) / k)); let o = 0;
        for (let i = 0; i < x.length; i++) { acc += x[i]; if (++cnt === k) { out[o++] = acc / k; acc = 0; cnt = 0; } }
        return out;
      },
    };
  }
  let acc = 0, need = step;                                              // 44.1 k → 16 k, 22.05 k → 16 k …: weighted by the part of each input sample inside the output window
  return {
    process(x) {
      const out = new Float32Array(Math.ceil((x.length + 1) / step) + 1); let o = 0;
      for (let i = 0; i < x.length; i++) {
        let w = 1; const v = x[i];
        while (w > 1e-12) {
          const t = w < need ? w : need;
          acc += v * t; need -= t; w -= t;
          if (need <= 1e-12) { out[o++] = acc / step; acc = 0; need = step; }
        }
      }
      return out.subarray(0, o);
    },
  };
}

/* ── the streaming reader: one window of the file in memory, never the whole recording ── */
export function makeReader(file) {
  let start = 0, win = new Uint8Array(0);
  return {
    size: file.size,
    async bytes(pos, len) {
      len = Math.min(len, file.size - pos);
      if (!(len > 0) || pos < 0) return new Uint8Array(0);
      if (pos >= start && pos + len <= start + win.length) return win.subarray(pos - start, pos - start + len);
      const end = Math.min(file.size, pos + Math.max(len, PACK.window));
      win = new Uint8Array(await file.slice(pos, end).arrayBuffer()); start = pos;
      return win.subarray(0, len);
    },
  };
}

/* the container, by its magic bytes first (a renamed file still works), by name / MIME type second */
export function sniffFormat(h, name = "", type = "") {
  const s = (o, t) => h.length >= o + t.length && [...t].every((c, i) => h[o + i] === c.charCodeAt(0));
  if (s(0, "RIFF") && s(8, "WAVE")) return "wav";
  if (s(0, "OggS")) return "ogg";
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return "webm";
  if (s(4, "ftyp")) return "mp4";
  if (s(0, "ID3")) return "mp3";                                          // (an ADTS stream behind an ID3 tag is detected by the mp3 opener)
  if (h[0] === 0xff && (h[1] & 0xe0) === 0xe0) return (h[1] & 0xf6) === 0xf0 ? "aac" : "mp3";
  if (s(0, "fLaC") || s(0, "FORM") || s(0, "#!AMR")) return "other";
  const e = ext(name), t = String(type || "").toLowerCase();
  if (["mp3", "mpga"].includes(e) || t === "audio/mpeg" || t === "audio/mp3") return "mp3";
  if (["wav", "wave"].includes(e) || /^audio\/(x-)?wave?$/.test(t)) return "wav";
  if (["m4a", "mp4", "m4b", "m4r"].includes(e) || ["audio/mp4", "audio/x-m4a", "audio/m4a"].includes(t)) return "mp4";
  if (e === "aac" || t === "audio/aac") return "aac";
  if (["ogg", "oga", "opus"].includes(e) || t === "audio/ogg" || t === "audio/opus") return "ogg";
  if (["webm", "weba", "mka"].includes(e) || t === "audio/webm" || t === "audio/x-matroska") return "webm";
  return "other";
}

/* ── cutters: where a recording may be split so each piece decodes on its own (the AudioContext fallback) ── */

/* MP3 → [[from, to], …] byte ranges on frame boundaries (Layer II / III; null when nothing sensible is found) */
const MP3_BR = {
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
function mp3Header(u8, i) {
  if (i + 4 > u8.length || u8[i] !== 0xff || (u8[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (u8[i + 1] >> 3) & 3, layer = (u8[i + 1] >> 1) & 3, bi = u8[i + 2] >> 4, si = (u8[i + 2] >> 2) & 3, pad = (u8[i + 2] >> 1) & 1;
  if (ver === 1 || layer === 0 || layer === 3 || bi === 0 || bi === 15 || si === 3) return null;   // layer bits 3 = Layer I: not handled
  const L = layer === 1 ? 3 : 2, tbl = MP3_BR[`${ver === 3 ? 1 : 2}-${L}`], sr = MP3_SR[ver][si], br = tbl[bi] * 1000;
  const coef = L === 3 && ver !== 3 ? 72 : 144, len = Math.floor((coef * br) / sr) + pad;
  return { len, secs: (L === 3 && ver !== 3 ? 576 : 1152) / sr, rate: sr, ch: (u8[i + 3] >> 6) === 3 ? 1 : 2 };
}
export function mp3Ranges(u8, { pieceBytes = PACK.pieceBytes, pieceSecs = PACK.pieceSecs } = {}) {
  let pos = 0;
  if (u8.length > 10 && u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) pos = 10 + ((u8[6] << 21) | (u8[7] << 14) | (u8[8] << 7) | u8[9]);
  const ranges = []; let from = -1, secs = 0, frames = 0, last = -1;
  while (pos + 4 <= u8.length) {
    const h = mp3Header(u8, pos);
    const ok = h && (pos + h.len === u8.length || pos + h.len > u8.length || mp3Header(u8, pos + h.len));
    if (!ok) { pos++; continue; }
    if (from < 0) from = pos;
    else if (pos - from >= pieceBytes || secs >= pieceSecs) { ranges.push([from, pos]); from = pos; secs = 0; }
    secs += h.secs; frames++; last = Math.min(u8.length, pos + h.len); pos += h.len;
  }
  if (from >= 0 && last > from) ranges.push([from, last]);
  return frames >= 10 ? ranges : null;
}

/* the same cut for a File that is NOT read whole: one window of ≈ one piece at a time (a 100 MB mp3 used to be pulled into memory twice just to find frame boundaries) */
export async function mp3RangesOfFile(file, { pieceBytes = PACK.pieceBytes, pieceSecs = PACK.pieceSecs, signal } = {}) {
  let pos = 0;
  const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (head.length > 10 - 1 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) pos = 10 + ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]);
  const ranges = []; let frames = 0;
  while (pos < file.size) {
    if (signal && signal.aborted) throw abortError();
    const win = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + pieceBytes + 16384)).arrayBuffer());
    const r = mp3Ranges(win, { pieceBytes, pieceSecs });
    if (!r || !r.length) { if (!ranges.length) return null; break; }
    const atEnd = pos + win.length >= file.size;
    const take = atEnd && r.length === 1 ? r[0] : r[0];
    ranges.push([pos + take[0], pos + take[1]]); frames += 10;
    const next = pos + take[1];
    if (next <= pos) break;
    pos = next;
    if (atEnd && r.length === 1) break;
  }
  return frames >= 10 ? ranges : null;
}

/* WAV header → { code, ch, rate, align, bits, from, to } for plain PCM (1) / float (3), also inside WAVE_FORMAT_EXTENSIBLE; null for anything else.
   `u8` may be only the head of a big file; `total` is the real size. A data chunk of size 0 / 0xFFFFFFFF (a recording that was streamed) runs to the end of the file. */
export function wavInfo(u8, total = 0) {
  const end = total > 0 ? total : u8.length;
  if (u8.length < 44) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let o = 12, fmt = null, data = null;
  while (o + 8 <= u8.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === "fmt " && o + 24 <= u8.length) {
      fmt = { code: dv.getUint16(o + 8, true), ch: dv.getUint16(o + 10, true), rate: dv.getUint32(o + 12, true), align: dv.getUint16(o + 20, true), bits: dv.getUint16(o + 22, true) };
      if (fmt.code === 0xfffe && size >= 40 && o + 34 <= u8.length) fmt.code = dv.getUint16(o + 32, true);      // the sub-format GUID starts with the real format code
    }
    if (id === "data") { data = { from: o + 8, to: size === 0 || size === 0xffffffff ? end : Math.min(end, o + 8 + size) }; break; }
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data || !fmt.align || !fmt.rate || !fmt.ch || ![1, 3].includes(fmt.code)) return null;      // plain PCM / float only
  return { ...fmt, from: data.from, to: data.to };
}

/* WAV → [{ head, from, to }] pieces of the PCM data, each needing its own 44-byte header (null when the header is not plain RIFF/WAVE) */
export function wavPieces(u8, { pieceSecs = PACK.pieceSecs, total = 0 } = {}) {
  const w = wavInfo(u8, total);
  if (!w) return null;
  const step = Math.max(w.align, Math.floor(pieceSecs * w.rate) * w.align), out = [];
  for (let a = w.from; a < w.to; a += step) {
    const b = Math.min(w.to, a + step), n = b - a, h = new Uint8Array(44), hv = new DataView(h.buffer);
    h.set([0x52, 0x49, 0x46, 0x46], 0); hv.setUint32(4, 36 + n, true); h.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
    hv.setUint32(16, 16, true); hv.setUint16(20, w.code, true); hv.setUint16(22, w.ch, true); hv.setUint32(24, w.rate, true);
    hv.setUint32(28, w.rate * w.align, true); hv.setUint16(32, w.align, true); hv.setUint16(34, w.bits, true);
    h.set([0x64, 0x61, 0x74, 0x61], 36); hv.setUint32(40, n, true);
    out.push({ head: h, from: a, to: b });
  }
  return out.length ? out : null;
}

/* raw PCM bytes (whole frames) → mono floats at the file's own rate */
export function pcmToMono(u8, w) {
  const frames = Math.floor(u8.length / w.align), ch = w.ch, bytes = w.bits >> 3, mono = new Float32Array(frames);
  if (!bytes || bytes * ch > w.align) throw fail("wav-odd-layout");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let rd = null;
  if (w.code === 1) {
    rd = w.bits === 8 ? (p) => (u8[p] - 128) / 128
      : w.bits === 16 ? (p) => dv.getInt16(p, true) / 32768
        : w.bits === 24 ? (p) => (((u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) << 8) >> 8) / 8388608
          : w.bits === 32 ? (p) => dv.getInt32(p, true) / 2147483648 : null;
  } else rd = w.bits === 32 ? (p) => dv.getFloat32(p, true) : w.bits === 64 ? (p) => dv.getFloat64(p, true) : null;
  if (!rd) throw fail(`wav-unsupported-${w.code}-${w.bits}bit`);
  for (let i = 0; i < frames; i++) { let s = 0; const b = i * w.align; for (let c = 0; c < ch; c++) s += rd(b + c * bytes); mono[i] = s / ch; }
  return mono;
}

/* ── M4A / MP4 (AAC, not fragmented) → { frames: [{ off, size }], rate, ch, profile, fi, aot, asc } read from the moov box; null for anything else ── */
const FREQ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const u32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
const fourcc = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
function* boxes(u, from, to) {
  let o = from;
  while (o + 8 <= to) {
    let size = u32(u, o), hdr = 8;
    if (size === 1) { size = u32(u, o + 8) * 4294967296 + u32(u, o + 12); hdr = 16; } else if (size === 0) size = to - o;
    if (size < hdr || o + size > to) return;
    yield { type: fourcc(u, o + 4), s: o + hdr, e: o + size };
    o += size;
  }
}
const child = (u, b, type) => { for (const c of boxes(u, b.s, b.e)) if (c.type === type) return c; return null; };
function ascFromEsds(u, from, to) {
  let o = from + 4;                                    // version + flags
  const len = () => { let n = 0; for (let k = 0; k < 4 && o < to; k++) { const b = u[o++]; n = (n << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return n; };
  while (o < to) {
    const tag = u[o++], n = len();
    if (tag === 3) { const fl = u[o + 2]; o += 3 + (fl & 0x80 ? 2 : 0) + (fl & 0x40 ? 1 + u[o + 3 + (fl & 0x80 ? 2 : 0)] : 0) + (fl & 0x20 ? 2 : 0); }
    else if (tag === 4) o += 13;
    else if (tag === 5) return u.subarray(o, o + n);
    else o += n;
  }
  return null;
}
export function parseMoov(u) {
  for (const top of boxes(u, 0, u.length)) {
    if (top.type !== "moov") continue;
    for (const trak of boxes(u, top.s, top.e)) {
      if (trak.type !== "trak") continue;
      const mdia = child(u, trak, "mdia"); if (!mdia) continue;
      const hdlr = child(u, mdia, "hdlr"); if (!hdlr || fourcc(u, hdlr.s + 8) !== "soun") continue;
      const minf = child(u, mdia, "minf"), stbl = minf && child(u, minf, "stbl"); if (!stbl) return null;
      const stsd = child(u, stbl, "stsd"), stsz = child(u, stbl, "stsz"), stsc = child(u, stbl, "stsc"), stco = child(u, stbl, "stco") || child(u, stbl, "co64");
      if (!stsd || !stsz || !stsc || !stco) return null;
      const mp4a = [...boxes(u, stsd.s + 8, stsd.e)].find((b) => b.type === "mp4a"); if (!mp4a) return null;
      let esds = -1; for (let i = mp4a.s + 20; i + 4 < mp4a.e; i++) if (fourcc(u, i) === "esds") { esds = i + 4; break; }
      const asc = esds > 0 ? ascFromEsds(u, esds, mp4a.e) : null; if (!asc || asc.length < 2) return null;
      const aot = asc[0] >> 3, fi = ((asc[0] & 7) << 1) | (asc[1] >> 7), ch = (asc[1] >> 3) & 15;
      if (!((aot >= 1 && aot <= 4) || aot === 5 || aot === 29) || fi > 12 || ch < 1 || ch > 7) return null;     // AAC-LC & friends, HE-AAC (5 / 29): the WebCodecs decoder reads them; unknown → not handled
      const fixed = u32(u, stsz.s + 4), n = u32(u, stsz.s + 8), sizes = new Uint32Array(n);
      for (let i = 0; i < n; i++) sizes[i] = fixed || u32(u, stsz.s + 12 + i * 4);
      const runs = [], rc = u32(u, stsc.s + 4);
      for (let i = 0; i < rc; i++) runs.push([u32(u, stsc.s + 8 + i * 12), u32(u, stsc.s + 12 + i * 12)]);
      const cc = u32(u, stco.s + 4), wide = stco.type === "co64", frames = [];
      let k = 0;
      for (let c = 0; c < cc && k < n; c++) {
        let per = runs[0][1]; for (const r of runs) if (r[0] <= c + 1) per = r[1];
        let off = wide ? u32(u, stco.s + 8 + c * 8) * 4294967296 + u32(u, stco.s + 12 + c * 8) : u32(u, stco.s + 8 + c * 4);
        for (let j = 0; j < per && k < n; j++, k++) { frames.push({ off, size: sizes[k] }); off += sizes[k]; }
      }
      return frames.length === n && n > 0 ? { frames, rate: FREQ[fi], ch, profile: aot - 1, fi, aot, asc: new Uint8Array(asc) } : null;
    }
  }
  return null;
}
export const adtsHeader = (size, { profile, fi, ch }) => {
  const L = size + 7;
  return new Uint8Array([0xff, 0xf1, (profile << 6) | (fi << 2) | ((ch >> 2) & 1), ((ch & 3) << 6) | ((L >> 11) & 3), (L >> 3) & 0xff, ((L & 7) << 5) | 0x1f, 0xfc]);
};
async function readMoov(file) {                       // top-level boxes are walked by their headers only: mdat (the audio) is never read here
  let pos = 0;
  while (pos + 8 <= file.size) {
    const h = new Uint8Array(await file.slice(pos, pos + 16).arrayBuffer());
    let size = u32(h, 0); const type = fourcc(h, 4);
    if (size === 1) size = u32(h, 8) * 4294967296 + u32(h, 12); else if (size === 0) size = file.size - pos;
    if (type === "moof") return null;                 // fragmented
    if (size < 8) return null;
    if (type === "moov") return size > 64 * 1024 * 1024 ? null : new Uint8Array(await file.slice(pos, pos + size).arrayBuffer());
    pos += size;
  }
  return null;
}

/* ── demuxers for the WebCodecs path: each returns a source { codec, sampleRate, channels, description?, chunks } where `chunks` is an async iterator of
      { data: Uint8Array, secs, pos } (pos = file offset after the chunk, for the progress bar); a container that cannot be read throws fail(reason) ── */

/* MP3: every frame is one chunk (ID3v2 skipped; a frame counts only when the next header follows it, so a stray 0xFF byte inside the audio is not a frame) */
async function* mp3FrameIter(rd, signal) {
  let pos = 0;
  const id3 = await rd.bytes(0, 10);
  if (id3.length === 10 && id3[0] === 0x49 && id3[1] === 0x44 && id3[2] === 0x33) pos = 10 + ((id3[6] << 21) | (id3[7] << 14) | (id3[8] << 7) | id3[9]);
  while (pos + 4 <= rd.size) {
    if (signal && signal.aborted) throw abortError();
    const hb = await rd.bytes(pos, 4), h = mp3Header(hb, 0);
    if (!h) { pos++; continue; }
    const next = pos + h.len;
    if (next > rd.size) return;                                           // a frame cut off at the end of the file
    if (next + 4 <= rd.size && !mp3Header(await rd.bytes(next, 4), 0)) { pos++; continue; }
    yield { data: await rd.bytes(pos, h.len), secs: h.secs, rate: h.rate, ch: h.ch, pos: next };
    pos = next;
  }
}
async function openMp3(rd, signal) {
  const it = mp3FrameIter(rd, signal), first = await it.next();
  if (first.done) return null;
  const f = first.value;
  return { codec: "mp3", sampleRate: f.rate, channels: f.ch, chunks: (async function* () { yield f; yield* it; })() };
}

/* AAC in ADTS (.aac): every ADTS frame (header included) is one chunk; no `description` tells the decoder it is ADTS */
const adtsInfo = (u, i) => {
  if (i + 7 > u.length || u[i] !== 0xff || (u[i + 1] & 0xf6) !== 0xf0) return null;
  const fi = (u[i + 2] >> 2) & 15, len = ((u[i + 3] & 3) << 11) | (u[i + 4] << 3) | (u[i + 5] >> 5);
  if (fi > 12 || len < 7) return null;
  const c = ((u[i + 2] & 1) << 2) | (u[i + 3] >> 6);
  return { len, rate: FREQ[fi], ch: c === 7 ? 8 : c || 2, aot: (u[i + 2] >> 6) + 1 };
};
async function* adtsFrameIter(rd, signal) {
  let pos = 0;
  const id3 = await rd.bytes(0, 10);
  if (id3.length === 10 && id3[0] === 0x49 && id3[1] === 0x44 && id3[2] === 0x33) pos = 10 + ((id3[6] << 21) | (id3[7] << 14) | (id3[8] << 7) | id3[9]);
  while (pos + 7 <= rd.size) {
    if (signal && signal.aborted) throw abortError();
    const h = adtsInfo(await rd.bytes(pos, 7), 0);
    if (!h) { pos++; continue; }
    const next = pos + h.len;
    if (next > rd.size) return;
    if (next + 7 <= rd.size && !adtsInfo(await rd.bytes(next, 7), 0)) { pos++; continue; }
    yield { data: await rd.bytes(pos, h.len), secs: 1024 / h.rate, rate: h.rate, ch: h.ch, aot: h.aot, pos: next };
    pos = next;
  }
}
async function openAdts(rd, signal) {
  const it = adtsFrameIter(rd, signal), first = await it.next();
  if (first.done) return null;
  const f = first.value;
  return { codec: `mp4a.40.${f.aot}`, sampleRate: f.rate, channels: f.ch, chunks: (async function* () { yield f; yield* it; })() };
}

/* M4A / MP4: the sample table in moov gives every AAC frame's offset and size; the decoder gets the raw frames plus the AudioSpecificConfig */
async function openMp4(file, rd) {
  const moov = await readMoov(file), m = moov && parseMoov(moov);
  if (!m) throw fail("mp4-fragmented-or-unsupported-audio");
  return {
    codec: `mp4a.40.${m.aot}`, sampleRate: m.rate, channels: m.ch, description: m.asc,
    chunks: (async function* () { for (const f of m.frames) yield { data: await rd.bytes(f.off, f.size), secs: 1024 / m.rate, pos: f.off + f.size }; })(),
  };
}

/* OGG: pages → packets (a packet may continue on the next page); the first logical stream only; Opus and Vorbis */
async function* oggPackets(rd, signal) {
  let pos = 0, serial = null, partial = null;
  const join = (parts) => {
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  while (pos + 27 <= rd.size) {
    if (signal && signal.aborted) throw abortError();
    const h = await rd.bytes(pos, 27);
    if (h.length < 27 || h[0] !== 0x4f || h[1] !== 0x67 || h[2] !== 0x67 || h[3] !== 0x53) { pos++; continue; }       // lost sync: look for the next "OggS"
    const flags = h[5], ser = (h[14] | (h[15] << 8) | (h[16] << 16) | (h[17] << 24)) >>> 0, nseg = h[26];
    const segs = await rd.bytes(pos + 27, nseg);
    if (segs.length < nseg) return;
    let dataLen = 0; for (let i = 0; i < nseg; i++) dataLen += segs[i];
    const body = await rd.bytes(pos + 27 + nseg, dataLen), next = pos + 27 + nseg + dataLen;
    if (serial === null && (flags & 2)) serial = ser;
    if (serial !== null && ser === serial) {
      let cur = (flags & 1) && partial ? partial : []; partial = null;
      let o = 0, len = 0;
      for (let i = 0; i < nseg; i++) {
        len += segs[i];
        if (segs[i] < 255) { cur.push(body.subarray(o, o + len)); o += len; len = 0; yield { data: join(cur), pos: next }; cur = []; }
      }
      if (len > 0) { cur.push(body.subarray(o, o + len)); partial = cur; }                                           // the last packet goes on in the next page
    }
    pos = next;
  }
}
/* Vorbis / WebCodecs `description`: the three header packets in Xiph lacing (count − 1, the sizes of all but the last, then the packets) */
export function xiphDescription(packets) {
  const lace = (n) => { const o = []; for (; n >= 255; n -= 255) o.push(255); o.push(n); return o; };
  const head = [packets.length - 1, ...packets.slice(0, -1).flatMap((p) => lace(p.length))];
  const out = new Uint8Array(head.length + packets.reduce((s, p) => s + p.length, 0)); out.set(head, 0);
  let o = head.length; for (const p of packets) { out.set(p, o); o += p.length; }
  return out;
}
async function openOgg(rd, signal) {
  const it = oggPackets(rd, signal), first = await it.next();
  if (first.done) return null;
  const p0 = first.value.data;
  const rest = (mapper) => (async function* () { for (;;) { const r = await it.next(); if (r.done) return; yield mapper(r.value); } })();
  if (p0.length >= 19 && ascii(p0, 0, 8) === "OpusHead") {
    await it.next();                                                                                                 // OpusTags
    return { codec: "opus", sampleRate: 48000, channels: p0[9] || 1, description: new Uint8Array(p0), chunks: rest((p) => ({ data: p.data, secs: opusSamples48k(p.data) / 48000, pos: p.pos })) };
  }
  if (p0.length >= 30 && p0[0] === 1 && ascii(p0, 1, 6) === "vorbis") {
    const p1 = await it.next(), p2 = await it.next();
    if (p1.done || p2.done) return null;
    const rate = new DataView(p0.buffer, p0.byteOffset, p0.byteLength).getUint32(12, true);
    return { codec: "vorbis", sampleRate: rate, channels: p0[11] || 2, description: xiphDescription([p0, p1.value.data, p2.value.data]), chunks: rest((p) => ({ data: p.data, secs: 0.02, pos: p.pos })) };
  }
  throw fail(`ogg-codec-unsupported:${ascii(p0, 0, 8).replace(/[^\x20-\x7e]/g, "?")}`);
}

/* WEBM / Matroska: a flat EBML scan (master elements are entered, everything else is skipped by its size), so unknown-size Segment / Cluster
   (what MediaRecorder writes) need no special case; only the blocks of the audio track are ever read */
const EB = { SEGMENT: 0x18538067, CLUSTER: 0x1f43b675, TRACKS: 0x1654ae6b, ENTRY: 0xae, AUDIO: 0xe1, GROUP: 0xa0, SBLOCK: 0xa3, BLOCK: 0xa1, NUM: 0xd7, TYPE: 0x83, CODEC: 0x86, PRIV: 0x63a2, FREQ: 0xb5, CH: 0x9f };
const EB_ENTER = new Set([EB.SEGMENT, EB.CLUSTER, EB.TRACKS, EB.ENTRY, EB.AUDIO, EB.GROUP]);
const EB_LEAF = new Set([EB.NUM, EB.TYPE, EB.CODEC, EB.PRIV, EB.FREQ, EB.CH]);
async function* ebmlEvents(rd, signal) {
  let pos = 0;
  while (pos + 2 <= rd.size) {
    if (signal && signal.aborted) throw abortError();
    const hb = await rd.bytes(pos, 12);
    let il = 1; while (il <= 4 && !(hb[0] & (0x80 >> (il - 1)))) il++;
    if (il > 4 || hb.length < il + 1) return;
    let id = 0; for (let i = 0; i < il; i++) id = id * 256 + hb[i];
    const sb = hb[il]; let sl = 1; while (sl <= 8 && !(sb & (0x80 >> (sl - 1)))) sl++;
    if (sl > 8 || hb.length < il + sl) return;
    const mask = 0xff >> sl; let size = sb & mask, unknown = size === mask;
    for (let i = 1; i < sl; i++) { const b = hb[il + i]; size = size * 256 + b; if (b !== 0xff) unknown = false; }
    const body = pos + il + sl;
    if (EB_ENTER.has(id)) { if (id === EB.ENTRY) yield { entry: true }; pos = body; continue; }
    if (unknown) return;                                                  // an unknown size on a leaf: nothing sensible follows
    const end = Math.min(rd.size, body + size);
    if (id === EB.SBLOCK || id === EB.BLOCK) yield { id, body, end, head: await rd.bytes(body, 12) };
    else if (EB_LEAF.has(id)) yield { id, data: new Uint8Array(await rd.bytes(body, end - body)) };
    pos = end;
  }
}
const ebUint = (d) => { let n = 0; for (const b of d) n = n * 256 + b; return n; };
const ebFloat = (d) => { const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); return d.length === 4 ? dv.getFloat32(0) : d.length === 8 ? dv.getFloat64(0) : 0; };
async function openWebm(rd, signal) {
  const it = ebmlEvents(rd, signal), tracks = []; let cur = null, firstBlock = null;
  for (;;) {
    const r = await it.next(); if (r.done) break;
    const e = r.value;
    if (e.entry) { cur = { num: 0, type: 0, codec: "", priv: null, rate: 0, ch: 0 }; tracks.push(cur); continue; }
    if (e.id === EB.SBLOCK || e.id === EB.BLOCK) { firstBlock = e; break; }
    if (!cur) continue;
    if (e.id === EB.NUM) cur.num = ebUint(e.data); else if (e.id === EB.TYPE) cur.type = ebUint(e.data); else if (e.id === EB.CODEC) cur.codec = ascii(e.data, 0, e.data.length);
    else if (e.id === EB.PRIV) cur.priv = e.data; else if (e.id === EB.FREQ) cur.rate = Math.round(ebFloat(e.data)); else if (e.id === EB.CH) cur.ch = ebUint(e.data);
  }
  const t = tracks.find((x) => x.type === 2 || /^A_/.test(x.codec));
  if (!t) throw fail("webm-no-audio-track");
  let src;
  if (t.codec === "A_OPUS" && t.priv && t.priv.length >= 19) src = { codec: "opus", sampleRate: 48000, channels: t.ch || t.priv[9] || 1, description: t.priv };
  else if (t.codec === "A_VORBIS" && t.priv) src = { codec: "vorbis", sampleRate: t.rate || 44100, channels: t.ch || 2, description: t.priv };
  else if (t.codec === "A_AAC" && t.priv && t.priv.length >= 2) src = { codec: `mp4a.40.${t.priv[0] >> 3}`, sampleRate: t.rate || 44100, channels: t.ch || 2, description: t.priv };
  else if (t.codec === "A_MPEG/L3") src = { codec: "mp3", sampleRate: t.rate || 44100, channels: t.ch || 2 };
  else throw fail(`webm-codec-unsupported:${t.codec || "unknown"}`);
  const opus = src.codec === "opus";
  const block = (e) => {                                                  // → a chunk of the audio track, or null for any other track
    const h = e.head, vl = (() => { let n = 1; while (n <= 8 && !(h[0] & (0x80 >> (n - 1)))) n++; return n; })();
    let num = h[0] & (0xff >> vl); for (let i = 1; i < vl; i++) num = num * 256 + h[i];
    if (num !== t.num) return null;
    const flags = h[vl + 2], hdr = vl + 3;
    if ((flags >> 1) & 3) throw fail("webm-laced-blocks");
    return rd.bytes(e.body + hdr, e.end - e.body - hdr).then((data) => ({ data, secs: opus ? opusSamples48k(data) / 48000 : 0.02, pos: e.end }));
  };
  src.chunks = (async function* () {
    if (firstBlock) { const c = await block(firstBlock); if (c) yield c; }
    for (;;) {
      const r = await it.next(); if (r.done) return;
      if (r.value.id === EB.SBLOCK || r.value.id === EB.BLOCK) { const c = await block(r.value); if (c) yield c; }
    }
  })();
  return src;
}

/* ── the decoding side ── */
const defaultCtx = () => {
  const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  try { return new AC({ sampleRate: RATE }); } catch (e) { try { return new AC(); } catch (e2) { return null; } }
};
const decode = (ctx, ab) => new Promise((res, rej) => { try { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); } catch (e) { rej(e); } });
const toMono16k = (buf) => {
  const n = buf.length, ch = buf.numberOfChannels, mono = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
  return createResampler(buf.sampleRate, RATE).process(mono);
};
const monoOfAudioData = (ad) => {                                         // a WebCodecs AudioData (any sample format) → mono floats
  const n = ad.numberOfFrames, ch = Math.max(1, ad.numberOfChannels), tmp = new Float32Array(n);
  if (ch === 1) { ad.copyTo(tmp, { planeIndex: 0, format: "f32-planar" }); return tmp; }
  const mono = new Float32Array(n), one = new Float32Array(n);
  for (let c = 0; c < ch; c++) { ad.copyTo(one, { planeIndex: c, format: "f32-planar" }); for (let i = 0; i < n; i++) mono[i] += one[i] / ch; }
  return mono;
};

/* ── v3.91 · local speech clean-up ── */
const defaultOffline = () => (typeof window !== "undefined" && (window.OfflineAudioContext || window.webkitOfflineAudioContext)) || globalThis.OfflineAudioContext || null;

/* mono 16 kHz floats → the same length, cleaned; null = "use the raw samples" (no OfflineAudioContext, any error, a wrong length, a NaN). Never throws. */
export async function cleanSpeech(mono, { Offline = defaultOffline(), rate = RATE } = {}) {
  if (!Offline || !mono || !mono.length) return null;
  try {
    const ctx = new Offline(1, mono.length, rate);
    const buf = ctx.createBuffer(1, mono.length, rate);
    if (typeof buf.copyToChannel === "function") buf.copyToChannel(mono, 0); else buf.getChannelData(0).set(mono);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = DSP.highpass.frequency; hp.Q.value = DSP.highpass.Q;
    const pk = ctx.createBiquadFilter(); pk.type = "peaking"; pk.frequency.value = DSP.presence.frequency; pk.Q.value = DSP.presence.Q; pk.gain.value = DSP.presence.gain;
    const dc = ctx.createDynamicsCompressor();
    for (const k of ["threshold", "knee", "ratio", "attack", "release"]) dc[k].value = DSP.compressor[k];
    src.connect(hp); hp.connect(pk); pk.connect(dc); dc.connect(ctx.destination);
    src.start(0);
    const out = await new Promise((res, rej) => {                           // the promise form (modern) and the oncomplete form (older Safari)
      ctx.oncomplete = (e) => res(e && e.renderedBuffer);
      try { const p = ctx.startRendering(); if (p && typeof p.then === "function") p.then(res, rej); } catch (e) { rej(e); }
    });
    const ch = out && typeof out.getChannelData === "function" ? out.getChannelData(0) : null;
    if (!ch || ch.length !== mono.length) return null;
    const res = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) { const v = ch[i]; if (!Number.isFinite(v)) return null; res[i] = v > 1 ? 1 : v < -1 ? -1 : v; }   // +3 dB and make-up gain can pass full scale: clip softly here, not in the encoder
    return res;
  } catch (e) { return null; }
}

/* a stream of mono blocks → cleaned windows → `sink`.  push() / flush() are awaited by the decoders, so back-pressure is kept.
   The window is rendered together with the tail of the previous one (run-in) and that tail is dropped from the output: the length of the recording never changes. */
export function createSpeechCleaner(sink, { clean = cleanSpeech, windowSecs = DSP.windowSecs, prerollSecs = DSP.prerollSecs, minSecs = DSP.minSecs, maxFails = DSP.maxFails, rate = RATE } = {}) {
  const win = Math.max(1, Math.round(windowSecs * rate)), pre = Math.max(0, Math.round(prerollSecs * rate)), minLen = Math.round(minSecs * rate);
  let parts = [], len = 0, tail = new Float32Array(0), fails = 0, off = false;
  const stats = { windows: 0, cleaned: 0, raw: 0, off: false };
  const run = async (w) => {
    if (!w.length) return;
    stats.windows++;
    if (off || w.length < minLen) { stats.raw += w.length; await sink(w); return; }
    const lead = tail.length, input = lead ? new Float32Array(lead + w.length) : w;
    if (lead) { input.set(tail, 0); input.set(w, lead); }
    let out = null;
    try { out = await clean(input); } catch (e) { out = null; }
    tail = w.slice(Math.max(0, w.length - pre));
    if (out && out.length === input.length) { stats.cleaned += w.length; await sink(lead ? out.subarray(lead) : out); return; }
    fails++; stats.raw += w.length;                                         // the raw window goes on: a clean-up is a bonus, never a loss
    if (fails >= maxFails) { off = true; stats.off = true; }
    await sink(w);
  };
  const drain = async (all, final) => {
    let o = 0;
    while (all.length - o >= win) { await run(all.subarray(o, o + win)); o += win; }
    if (final) { await run(all.subarray(o)); return null; }
    return o < all.length ? all.slice(o) : null;
  };
  const gather = () => { const all = new Float32Array(len); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } parts = []; len = 0; return all; };
  return {
    stats,
    async push(mono) {
      if (!mono || !mono.length) return;
      parts.push(mono.slice()); len += mono.length;                         // a copy: a decoder may reuse its buffer after push()
      if (len < win) return;
      const rest = await drain(gather(), false);
      if (rest) { parts.push(rest); len = rest.length; }
    },
    async flush() { if (len) await drain(gather(), true); },
  };
}

/* WebCodecs: chunks → AudioDecoder → mono 16 kHz blocks → the encoder.  Bounded: the decoder queue and the list of decoded-but-not-yet-encoded blocks are both capped. */
async function runWebCodecs(d, src, feed) {
  const cfg = { codec: src.codec, sampleRate: src.sampleRate, numberOfChannels: src.channels, ...(src.description ? { description: src.description } : {}) };
  if (d.Dec.isConfigSupported) {
    const s = await d.Dec.isConfigSupported(cfg).catch(() => null);
    if (!s || !s.supported) throw fail(`decoder-unsupported:${src.codec}`);
  }
  const pending = []; let error = null, rs = null, rsRate = 0;
  const dec = new d.Dec({
    output: (ad) => {
      try {
        if (!rs || rsRate !== ad.sampleRate) { rs = createResampler(ad.sampleRate, RATE); rsRate = ad.sampleRate; }
        const out = rs.process(monoOfAudioData(ad));
        if (out.length) pending.push(out);
      } catch (e) { error = error || e; } finally { try { ad.close(); } catch (e) { /* ignore */ } }
    },
    error: (e) => { error = error || e || new Error("decoder"); },
  });
  const drain = async () => { while (pending.length) await feed.push(pending.shift()); };
  const check = () => { if (error) throw error; if (feed.signal && feed.signal.aborted) throw abortError(); };
  try {
    dec.configure(cfg);
    let ts = 0;
    for await (const c of src.chunks) {
      check();
      dec.decode(new d.Chunk({ type: "key", timestamp: Math.round(ts), data: c.data }));
      ts += Math.max(1, (c.secs || 0.02) * 1e6);
      feed.progress(c.pos / feed.size);
      await drain();
      while (dec.decodeQueueSize > 24 || pending.length > 48) { await drain(); await sleep(2); check(); }
    }
    await dec.flush(); check(); await drain();
  } finally { try { dec.close(); } catch (e) { /* ignore */ } }
}

/* the AudioContext fallback: pieces (lazy: each is read only when it is decoded), one decoded at a time */
async function runPieces(d, pieces, feed) {
  const ctx = d.ctx();
  if (!ctx) throw fail("no-audio-context");
  try {
    for (let i = 0; i < pieces.length; i++) {
      if (feed.signal && feed.signal.aborted) throw abortError();
      feed.progress(i / pieces.length);
      let mono;
      try { mono = toMono16k(await decode(ctx, await pieces[i].read())); }
      catch (e) { if (e && e.name === "AbortError") throw e; throw fail("decode-failed", { piece: i, of: pieces.length, error: String((e && e.message) || e).slice(0, 120) }); }
      await feed.push(mono); mono = null;
    }
  } finally { try { ctx.close(); } catch (e) { /* ignore */ } }
}

/* the pieces for the AudioContext fallback → { pieces: [{ read }] } or { reason } when this file cannot be handled that way.
   mp3 and wav are planned from headers / windows only (never `file.arrayBuffer()` of the whole recording). */
async function planPieces(file, kind, signal) {
  const whole = [{ read: () => file.arrayBuffer() }];
  const orWhole = (why) => (file.size <= PACK.wholeMax ? { pieces: whole } : { reason: why });
  if (kind === "mp3") {
    const r = await mp3RangesOfFile(file, { signal });
    return r ? { pieces: r.map(([a, b]) => ({ read: () => file.slice(a, b).arrayBuffer() })) } : orWhole("mp3-not-cuttable-and-too-big-to-decode-whole");
  }
  if (kind === "wav") {
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()), p = wavPieces(head, { total: file.size });
    return p ? { pieces: p.map(({ head: h, from, to }) => ({ read: async () => { const body = new Uint8Array(await file.slice(from, to).arrayBuffer()), o = new Uint8Array(44 + body.length); o.set(h, 0); o.set(body, 44); return o.buffer; } })) } : orWhole("wav-not-plain-pcm-and-too-big-to-decode-whole");
  }
  if (kind === "mp4" || kind === "aac") {
    const moov = kind === "aac" ? null : await readMoov(file), m = moov && parseMoov(moov);
    if (!m || m.aot > 4) return orWhole(kind === "aac" ? "raw-aac-adts-cannot-be-cut-and-too-big-to-decode-whole" : "m4a-fragmented-or-unsupported-and-too-big-to-decode-whole");
    const per = Math.max(1, Math.round((PACK.pieceSecs * m.rate) / 1024)), out = [];
    for (let i = 0; i < m.frames.length; i += per) {
      const fr = m.frames.slice(i, i + per), lo = fr[0].off, hi = fr[fr.length - 1].off + fr[fr.length - 1].size;
      out.push({ read: async () => {
        const src = new Uint8Array(await file.slice(lo, hi).arrayBuffer());
        let size = 0; for (const f of fr) size += f.size + 7;
        const o = new Uint8Array(size); let p = 0;
        for (const f of fr) { o.set(adtsHeader(f.size, m), p); p += 7; o.set(src.subarray(f.off - lo, f.off - lo + f.size), p); p += f.size; }
        return o.buffer;
      } });
    }
    return { pieces: out };
  }
  /* ogg / opus / webm / flac / aiff / amr …: no cutter without a demuxer, and decodeAudioData holds the whole result in memory → only small ones are decoded whole.
     A big one is packed through the WebCodecs path above when the browser has it; otherwise the reason is reported. */
  if (kind === "ogg" || kind === "webm") return orWhole(`${kind}-needs-webcodecs-decoder-and-too-big-to-decode-whole`);
  return orWhole("unknown-format-cannot-be-cut-and-too-big-to-decode-whole");
}

/* ── one encoding session: a fresh encoder, 1-second blocks, back-pressure on the encoder queue ── */
function createSession(d, use, signal, stream = null) {
  const packets = [], starts = []; let head = null, failed = null, samples = 0, encoded = 0, fill = 0, encSecs = 0;
  const meter = createSilenceMeter(RATE);                       // v3.87: the loudness of every 20 ms, so a long recording can be cut inside a pause
  const buf = new Float32Array(RATE);
  const enc = new d.Enc({
    output: (chunk, meta) => {
      const u = new Uint8Array(chunk.byteLength); chunk.copyTo(u); packets.push(u); starts.push(encSecs); encSecs += opusSamples48k(u) / 48000;
      const desc = meta && meta.decoderConfig && meta.decoderConfig.description;
      if (!head && desc) { const b = desc instanceof ArrayBuffer ? new Uint8Array(desc) : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength); if (b.length >= 19 && b[0] === 0x4f) head = new Uint8Array(b); }
    },
    error: (e) => { failed = e || new Error("encoder"); },
  });
  enc.configure(use);
  const aborted = () => { if (signal && signal.aborted) throw abortError(); };
  /* v4.07 · STREAMING (opt-in, packAudio({ stream })): a cut is decided while the recording is still being packed, and the piece before it is handed over as soon as the encoder
     has produced it — the first request can leave seconds after the start instead of after the last second is encoded.  The cuts are planNextCut's (the same ones planChunks makes
     once every pause that could win is known; the pause threshold is that of the audio heard so far). */
  const live = stream && typeof stream.onChunk === "function" ? { cuts: [], chunks: [], broke: false } : null;
  const pieceAt = (k) => ({ from: k === 0 ? 0 : Math.max(0, live.cuts[k - 1].at - live.cuts[k - 1].overlap), to: live.cuts[k].at, overlapBefore: k ? live.cuts[k - 1].overlap : 0 });
  const stepStream = () => {
    if (!live || live.broke) return;
    try {
      for (;;) {                                                // decide every cut that is decidable (a cheap test first: the pauses are scanned only when a cut is possible)
        const pos = live.cuts.length ? live.cuts[live.cuts.length - 1].at : 0, known = samples / RATE;
        if (!(known >= pos + CHUNK.targetSecs + CHUNK.searchSecs + CHUNK.minTailSecs)) break;
        const cut = planNextCut({ pos, knownSecs: known, silences: findSilences(meter.peek()) });
        if (!cut) break;
        live.cuts.push(cut);
      }
      while (live.chunks.length < live.cuts.length) {            // hand over each piece once the encoder has passed its end
        const k = live.chunks.length, c = pieceAt(k);
        if (!(encSecs > c.to + 0.05)) break;
        const chunk = { blob: pieceBlob({ packets, starts, head, samples }, c, k, false), from: c.from, to: c.to, overlapBefore: c.overlapBefore };
        live.chunks.push(chunk);
        stream.onChunk(chunk, k);
      }
    } catch (e) { live.broke = true; try { stream.onFail && stream.onFail(e); } catch (e2) { /* ignore */ } }
  };
  const encodeBlock = async (block) => {
    if (failed) throw failed;
    aborted();
    while (enc.encodeQueueSize > 40) { await sleep(4); if (failed) throw failed; aborted(); }
    const ad = new d.Data({ format: "f32", sampleRate: RATE, numberOfFrames: block.length, numberOfChannels: 1, timestamp: Math.round((encoded * 1e6) / RATE), data: block });
    try { enc.encode(ad); } finally { ad.close(); }              // the AudioData is released the moment it is handed over, even when encode() throws
    encoded += block.length;
  };
  return {
    get samples() { return samples; },
    get streamed() { return live ? live.chunks.length : 0; },
    get live() { return live && !live.broke ? live : null; },
    async push(mono) {                                           // mono floats at 16 kHz, any length
      let o = 0;
      while (o < mono.length) {
        const n = Math.min(RATE - fill, mono.length - o);
        buf.set(mono.subarray(o, o + n), fill); fill += n; o += n;
        if (fill === RATE) { await encodeBlock(buf); fill = 0; }
      }
      meter.push(mono);
      samples += mono.length;
      stepStream();
    },
    async finish() {
      if (fill) { await encodeBlock(buf.subarray(0, fill)); fill = 0; }
      await enc.flush();
      if (failed) throw failed;
      return { packets, head, samples, frames: meter.finish(), starts, live: live && !live.broke ? live : null };
    },
    close() { try { enc.close(); } catch (e) { /* ignore */ } },
  };
}

/* v3.87 · a recording longer than CHUNK.triggerSecs → the same packed packets cut into ≈ 5-minute Ogg Opus files (inside a pause when there is one, otherwise with a 2 s overlap).
   Returns [{ blob, from, to, overlapBefore }] in time order, or [] (do not split). Nothing is decoded again: the cuts are made on Opus packet boundaries (20 ms). */
/* one piece as an Ogg Opus file, cut on packet boundaries.  src = { packets, starts, head, samples } (starts[i] = the start time of packet i) */
function pieceBlob(src, c, k, last) {
  const { starts, packets } = src;
  const at = (sec) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= sec) lo = m; else hi = m - 1; } return lo; };
  const a = k === 0 ? 0 : at(c.from), b = last ? packets.length : at(c.to);
  return oggOpusFile(packets.slice(a, Math.max(a + 1, b)), { head: src.head, ...(last ? { inputSamples: src.samples - Math.round(starts[a] * RATE) } : {}) });
}
const startsOf = (packets) => { const out = []; let t = 0; for (const p of packets) { out.push(t); t += opusSamples48k(p) / 48000; } return out; };

/* v4.07 · the share of every second that is speech (0–1), from the loudness frames: lets the check locate a word by SPEECH time (audioverify.js timeAt) */
export function voicedPerSecond(frames, frameSecs = CHUNK.frameSecs) {
  if (!frames || !frames.length) return null;
  const th = silenceThreshold(frames), per = Math.max(1, Math.round(1 / frameSecs)), out = new Float32Array(Math.ceil(frames.length / per));
  for (let i = 0; i < frames.length; i++) if (frames[i] >= th) out[(i / per) | 0] += 1 / per;
  return out;
}

export function chunkPacked(done, { plan = planChunks } = {}) {
  const secs = done.samples / RATE;
  const cuts = plan(secs, findSilences(done.frames || new Float32Array(0)));
  if (cuts.length < 2) return [];
  const src = { packets: done.packets, starts: done.starts || startsOf(done.packets), head: done.head, samples: done.samples };
  return cuts.map((c, k) => ({ blob: pieceBlob(src, c, k, k === cuts.length - 1), from: c.from, to: c.to, overlapBefore: c.overlapBefore }));
}

/* v4.07 · the streamed pieces + the rest, once the whole recording is packed.  → the same list chunkPacked would return, or null when the streamed pieces do not match the final plan
   (the caller then reports a failure and the normal path runs) */
export function finishStreamed(done, stream) {
  const live = done.live;
  if (!live) return null;
  const secs = done.samples / RATE;
  const plan = finishPlan(secs, findSilences(done.frames || new Float32Array(0)), live.cuts);
  if (plan.length < 2 || plan.length < live.chunks.length) return null;
  for (let k = 0; k < live.chunks.length; k++) {
    const c = live.chunks[k], q = plan[k];
    if (Math.abs(c.from - q.from) > 1e-6 || Math.abs(c.to - q.to) > 1e-6 || c.overlapBefore !== q.overlapBefore) return null;
  }
  const src = { packets: done.packets, starts: done.starts || startsOf(done.packets), head: done.head, samples: done.samples };
  const out = [...live.chunks];
  for (let k = live.chunks.length; k < plan.length; k++) {
    const q = plan[k], chunk = { blob: pieceBlob(src, q, k, k === plan.length - 1), from: q.from, to: q.to, overlapBefore: q.overlapBefore };
    out.push(chunk);
    try { stream.onChunk(chunk, k); } catch (e) { /* the consumer's problem: the list below is complete anyway */ }
  }
  return out;
}

/* the recording → { blob, before, after, secs, via } as 16 kHz mono Ogg Opus; null = "send the original" (never throws, except for the student's own cancel) */
export async function packAudio(file, { signal, onStatus = () => {}, onProgress = () => {}, onReport = () => {}, deps = {}, chunks = true, stream = null } = {}) {
  const d = { Enc: globalThis.AudioEncoder, Data: globalThis.AudioData, Dec: globalThis.AudioDecoder, Chunk: globalThis.EncodedAudioChunk, ctx: defaultCtx, offline: defaultOffline, ...deps };
  const t0 = Date.now();
  /* a null result is never silent: `onReport({ ok:false, reason, before, tried })` says why the original goes up (the app writes it to the debug log) */
  const skip = (reason, extra = {}) => { try { onReport({ ok: false, reason, before: file && file.size, ms: Date.now() - t0, ...extra }); } catch (e) { /* ignore */ } return null; };
  try {
    if (!file) return null;
    if (!d.Enc || !d.Data) return skip("no-webcodecs");
    if (file.size < PACK.minBytes) return skip("tiny-file");
    if (file.size > PACK.maxBytes) return skip("over-pack-limit");
    const cfg = { codec: "opus", sampleRate: RATE, numberOfChannels: 1, bitrate: PACK.bitrate };
    let use = { ...cfg, opus: { application: "voip", signal: "voice", complexity: PACK.complexity } };
    if (d.Enc.isConfigSupported) {
      let s = await d.Enc.isConfigSupported(use).catch(() => null);
      if (!s || !s.supported) { use = cfg; s = await d.Enc.isConfigSupported(use).catch(() => null); }
      if (!s || !s.supported) return skip("opus-config-unsupported");
    }

    const rd = makeReader(file), kind = sniffFormat(await rd.bytes(0, 64), file.name, file.type);
    const hasDec = !!(d.Dec && d.Chunk);
    /* the ways to decode this file, best first; each one runs from a clean encoder */
    const ways = [];
    const wc = (name, open) => { if (hasDec) ways.push({ name: `webcodecs:${name}`, run: async (feed) => { const src = await open(); if (!src) throw fail(`${name}-no-audio-found`); await runWebCodecs(d, src, feed); } }); };
    const pieces = (name) => ways.push({ name: `audiocontext:${name}`, run: async (feed) => { const pl = await planPieces(file, kind, feed.signal); if (!pl.pieces || !pl.pieces.length) throw fail(pl.reason || "no-pieces"); await runPieces(d, pl.pieces, feed); } });
    if (kind === "wav") {
      ways.push({ name: "pcm:wav", run: async (feed) => {
        const w = wavInfo(await rd.bytes(0, 256 * 1024), file.size);
        if (!w) throw fail("wav-not-plain-pcm");
        const step = Math.max(w.align, Math.floor(PACK.pieceBytes / w.align) * w.align), rs = createResampler(w.rate, RATE);
        for (let a = w.from; a < w.to; a += step) {
          if (feed.signal && feed.signal.aborted) throw abortError();
          const b = Math.min(w.to, a + step);
          await feed.push(rs.process(pcmToMono(await rd.bytes(a, b - a), w)));
          feed.progress((b - w.from) / Math.max(1, w.to - w.from));
        }
      } });
      pieces("wav");
    } else if (kind === "mp3") { wc("mp3", async () => (await openMp3(rd, signal)) || (await openAdts(rd, signal))); pieces("mp3"); }
    else if (kind === "aac") { wc("aac-adts", () => openAdts(rd, signal)); pieces("aac"); }
    else if (kind === "mp4") { wc("mp4", () => openMp4(file, rd)); pieces("mp4"); }
    else if (kind === "ogg") { wc("ogg", () => openOgg(rd, signal)); pieces("ogg"); }
    else if (kind === "webm") { wc("webm", () => openWebm(rd, signal)); pieces("webm"); }
    else pieces("other");

    const trail = []; let done = null, lastPct = -1, dsp = null, streaming = chunks ? stream : null;
    for (const way of ways) {
      if (signal && signal.aborted) throw abortError();
      const sess = createSession(d, use, signal, streaming);
      lastPct = -1;
      const Offline = PACK.clean && d.clean !== false ? d.offline() : null;                    // v3.91: no OfflineAudioContext (or switched off) → the samples go to the encoder as decoded
      const cleaner = Offline ? createSpeechCleaner((m) => sess.push(m), { clean: (m) => cleanSpeech(m, { Offline }) }) : null;
      const feed = {
        signal, size: file.size, push: (m) => (cleaner ? cleaner.push(m) : sess.push(m)),
        progress: (frac) => {
          const f = Math.min(0.99, Math.max(0, Number.isFinite(frac) ? frac : 0)), pct = Math.floor(f * 100);
          if (pct === lastPct) return;
          lastPct = pct; onStatus(`جاري ضغط الصوت لتسريع الرفع... ${pct}%`); onProgress({ stage: "packing", frac: f });
        },
      };
      try {
        feed.progress(0);
        await way.run(feed);
        if (cleaner) await cleaner.flush();
        if (!sess.samples) throw fail("no-audio-decoded");
        const out = await sess.finish();
        done = { ...out, via: way.name };
        dsp = cleaner ? { ...cleaner.stats } : null;
        break;
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        trail.push({ via: way.name, reason: (e && e.packReason) || (sess && e && /encode|Encod/.test(String(e.name || e.message)) ? "encoder-failed" : "decode-failed"), error: String((e && e.message) || e).slice(0, 120), ...((e && e.packExtra) || {}) });
      } finally { if (streaming && sess.streamed > 0 && !done) { try { streaming.onFail && streaming.onFail(new Error("way failed")); } catch (e2) { /* ignore */ } streaming = null; } sess.close(); }
    }
    if (!done) {
      const last = trail[trail.length - 1] || { reason: "no-way-to-decode" };
      const { via, reason, error, ...extra } = last;
      return skip(reason, { ...extra, ...(error && error !== reason ? { error } : {}), kind, tried: trail.map((t) => `${t.via}:${t.reason}`) });
    }

    const blob = oggOpusFile(done.packets, { head: done.head, inputSamples: done.samples });
    if (blob.size >= file.size * PACK.minGain) return skip("not-smaller-than-original", { after: blob.size, kind, via: done.via });      // the original was already more compact than 20 kbps Opus
    const res = { blob, before: file.size, after: blob.size, secs: Math.round(done.samples / RATE), via: done.via, ...(dsp ? { dsp } : {}) };
    try { const v = voicedPerSecond(done.frames); if (v) res.voiced = v; } catch (e) { /* the check then locates by text position */ }
    if (chunks) {
      try {
        let ch = null;
        if (streaming && done.live) { ch = finishStreamed(done, streaming); if (!ch) { try { streaming.onFail && streaming.onFail(new Error("streamed pieces do not match the final plan")); } catch (e2) { /* ignore */ } } }
        if (!ch) ch = chunkPacked(done);
        if (ch.length) res.chunks = ch;
      } catch (e) { /* a cutting problem: the whole packed file goes as one request */ }
    }
    try { onReport({ ok: true, before: res.before, after: res.after, secs: res.secs, bitrate: PACK.bitrate, via: res.via, kind, ...(dsp ? { dsp } : {}), ...(res.chunks ? { chunks: res.chunks.length, overlapped: res.chunks.filter((c) => c.overlapBefore > 0).length } : {}), ...(trail.length ? { tried: trail.map((t) => `${t.via}:${t.reason}`) } : {}), ms: Date.now() - t0 }); } catch (e) { /* ignore */ }
    return res;
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    return skip("unexpected-error", { error: String((e && e.message) || e).slice(0, 120) });
  }
}