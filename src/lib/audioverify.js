/* ───────────── v3.96 · OPTIONAL second hearing of a few suspect places (OFF by default) ─────────────
   Turn on with localStorage "clinix:audio:verify" = "1".  Nothing here ever edits the transcript: the second hearing is shown NEXT to the suspect place.
   The speech engine gives no word timestamps, so a place is located by its position inside its piece (an estimate) and heard with generous context on both sides.
   The clip is cut from the packed audio that was transcribed (packet copy, no re-encoding).  No suspects → no request. */
import { opusSamples48k, oggOpusFile } from "./audiopack.js";

export const VERIFY = { padSecs: 12, tailSecs: 20, maxWindows: 4, maxWindowSecs: 45, maxShare: 0.1, timeoutMs: 30000 };
export function verifyOn() { try { return window.localStorage.getItem("clinix:audio:verify") === "1"; } catch (e) { return false; } }

export function oggPackets(u8) {
  const out = [], held = [];
  for (let o = 0; o + 27 <= u8.length && u8[o] === 0x4f && u8[o + 1] === 0x67 && u8[o + 2] === 0x67 && u8[o + 3] === 0x53;) {
    const n = u8[o + 26], segs = u8.subarray(o + 27, o + 27 + n);
    let p = o + 27 + n;
    for (const s of segs) {
      held.push(u8.subarray(p, p + s)); p += s;
      if (s < 255) {
        const pkt = new Uint8Array(held.reduce((a, x) => a + x.length, 0)); let k = 0;
        for (const x of held) { pkt.set(x, k); k += x.length; }
        out.push(pkt); held.length = 0;
      }
    }
    o = p;
  }
  return out;                                              // [OpusHead, OpusTags, audio …]
}
const secsOf = (packets) => packets.reduce((a, p) => a + opusSamples48k(p), 0) / 48000;
export function cutPackets(packets, from, to) {
  let t = 0; const keep = [];
  for (const p of packets.slice(2)) { const end = t + opusSamples48k(p) / 48000; if (end > from && t < to) keep.push(p); t = end; }
  return keep.length ? oggOpusFile(keep, { head: packets[0] }) : null;
}

/* v4.07 · where a fraction `f` (0–1) of a piece's TEXT falls in time.  Without `voiced`, text is assumed to be spread evenly over the piece (the v3.96 estimate).  With `voiced`
   (the share of each second of the whole recording that is speech, 0–1), it is spread over the SPEECH only: a long pause no longer shifts every later word.  Pure. */
export function timeAt(from, to, f, voiced) {
  if (!voiced || !voiced.length || !(to > from)) return from + f * (to - from);
  const a = Math.max(0, Math.floor(from)), b = Math.min(voiced.length, Math.ceil(to));
  let total = 0;
  const w = (s) => { const lo = Math.max(s, from), hi = Math.min(s + 1, to); return hi > lo ? (hi - lo) * (voiced[s] || 0) : 0; };
  for (let s = a; s < b; s++) total += w(s);
  if (!(total > 0)) return from + f * (to - from);
  let need = f * total;
  for (let s = a; s < b; s++) {
    const v = w(s);
    if (need <= v && v > 0) { const lo = Math.max(s, from); return lo + (need / (voiced[s] || 1)); }
    need -= v;
  }
  return to;
}

/* pieces: [{ from, to, text }] in time order · review: [{ start, end }] positions in the FINAL text */
export function planWindows({ pieces, review = [], textLength, endCut = false, opts = VERIFY }) {
  if (!pieces.length) return [];
  const total = pieces[pieces.length - 1].to, sum = pieces.reduce((a, p) => a + Math.max(1, p.text.length), 0);
  const locate = (pos) => {
    let x = (pos / Math.max(1, textLength)) * sum;
    for (let i = 0; i < pieces.length; i++) {
      const len = Math.max(1, pieces[i].text.length);
      if (x <= len || i === pieces.length - 1) return { i, t: timeAt(pieces[i].from, pieces[i].to, Math.min(1, x / len), opts.voiced) };
      x -= len;
    }
  };
  const want = [];
  const last = pieces.length - 1;
  if (endCut) want.push({ i: last, from: Math.max(pieces[last].from, total - opts.tailSecs), to: total, items: [], tail: true });
  const rank = { "number-before-name": 0, "english-in-arabic": 1 };
  for (const [n, r] of [...review.entries()].sort((a, b) => (rank[a[1].why] ?? 2) - (rank[b[1].why] ?? 2) || (b[1].end - b[1].start) - (a[1].end - a[1].start))) {
    if (!Number.isFinite(r.start)) continue;
    const { i, t } = locate(r.start), from = Math.max(pieces[i].from, t - opts.padSecs), to = Math.min(pieces[i].to, t + opts.padSecs);
    const near = want.find((w) => w.i === i && from <= w.to && to >= w.from && Math.max(to, w.to) - Math.min(from, w.from) <= opts.maxWindowSecs);
    if (near) { near.from = Math.min(near.from, from); near.to = Math.max(near.to, to); near.items.push(n); }
    else want.push({ i, from, to, items: [n] });
  }
  const keep = []; let used = 0;
  for (const w of want) if (keep.length < opts.maxWindows && used + (w.to - w.from) <= Math.max(opts.tailSecs, total * opts.maxShare)) { keep.push(w); used += w.to - w.from; }
  return keep;
}

/* → { review (copies with `second` / `confirmedBySecond`), tail, requests, failed } */
export async function verifyByEar({ pieces, review, textLength, endCut, hear, readB64, signal }) {
  const out = { review: review.map((r) => ({ ...r })), tail: "", requests: 0, failed: 0 };
  const packets = [];
  for (const p of pieces) packets.push(oggPackets(new Uint8Array(await p.blob.arrayBuffer())));
  const timed = pieces.map((p, i) => ({ ...p, to: Number.isFinite(p.to) ? p.to : p.from + secsOf(packets[i].slice(2)) }));
  for (const w of planWindows({ pieces: timed, review, textLength, endCut })) {
    const clip = cutPackets(packets[w.i], w.from - timed[w.i].from, w.to - timed[w.i].from);
    if (!clip) continue;
    try {
      out.requests++;
      const heard = await hear({ parts: [{ inlineData: { mimeType: "audio/ogg", data: await readB64(clip) } }], signal, timeoutMs: VERIFY.timeoutMs });
      if (w.tail) out.tail = heard;
      /* shown beside the place for the student to compare; it is not a verdict */
      for (const n of w.items) Object.assign(out.review[n], { second: heard, at: Math.round(w.from) });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      out.failed++; break;                                 // no model, no quota, no network: the transcript is already complete without this
    }
  }
  return out;
}

/* v4.07 · the packets of every piece + a finite end time for each (used by the pointed check, audiocheck.js) → { packets, timed } */
export async function loadPieces(pieces) {
  const packets = [];
  for (const p of pieces) packets.push(oggPackets(new Uint8Array(await p.blob.arrayBuffer())));
  const timed = pieces.map((p, i) => ({ ...p, to: Number.isFinite(p.to) ? p.to : p.from + secsOf(packets[i].slice(2)) }));
  return { packets, timed };
}
