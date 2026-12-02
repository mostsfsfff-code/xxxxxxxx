/* EXPERIMENT (not part of the app): selective acoustic verification.
   1. suspects: numbers, units, and Arabic phrases that sound like a medical term the local corrector could not settle;
   2. their time is ESTIMATED from the position inside the piece (the primary engine gives no word timestamps), with generous context on both sides;
   3. only those windows are heard again by an independent speech model WITHOUT any vocabulary (it must not be pushed toward the first answer);
   4. the two hearings are compared; nothing is applied.  With a reference, each disagreement is judged: who was right?  Auto-correction is only worth building if «second» clearly beats «first». */
import { tokenize, align, isNumber, isLatin, UNITS } from "./asr-metrics.mjs";
import { createCorrector } from "../../src/lib/audiophon.js";

export const VERIFY = { padSecs: 12, maxShare: 0.15, context: 6 };

export function findWindows(pieces, { terms = [], padSecs = VERIFY.padSecs, maxShare = VERIFY.maxShare } = {}) {
  const corrector = createCorrector({ ctxTerms: terms });
  const total = pieces.length ? pieces[pieces.length - 1].to : 0, marks = [];
  for (const p of pieces) {
    const len = p.text.length || 1, at = (i) => p.from + (i / len) * (p.to - p.from);
    for (const m of p.text.matchAll(/[0-9٠-٩]+(?:[.,/٫][0-9٠-٩]+)*/g)) marks.push({ t: at(m.index), why: "number", w: 2, piece: p });
    for (const a of corrector.analyze(p.text).ambiguous) marks.push({ t: at(a.start), why: "ambiguous-term", w: 3, piece: p });
  }
  const win = marks.map((m) => ({ from: Math.max(m.piece.from, m.t - padSecs), to: Math.min(m.piece.to, m.t + padSecs), w: m.w, why: [m.why], piece: m.piece })).sort((a, b) => a.from - b.from);
  const merged = [];
  for (const x of win) {
    const last = merged[merged.length - 1];
    if (last && last.piece === x.piece && x.from <= last.to && x.to - last.from <= 90) { last.to = Math.max(last.to, x.to); last.w += x.w; last.why.push(...x.why); }
    else merged.push({ ...x });
  }
  let used = 0; const keep = [];                                // the strongest windows first, never more than maxShare of the recording
  for (const x of [...merged].sort((a, b) => b.w / (b.to - b.from) - a.w / (a.to - a.from))) if (used + (x.to - x.from) <= total * maxShare) { used += x.to - x.from; keep.push(x); }
  return { windows: keep.sort((a, b) => a.from - b.from), share: total ? used / total : 0, found: merged.length };
}

/* where the second hearing fits inside a longer token list, and what differs.  Only differences that touch a number, a unit or an English word are reported. */
export function disagreements(first, second) {
  const a = tokenize(first), b = tokenize(second), ops = align(a, b);
  let lo = 0, hi = ops.length;                                 // the words of `first` outside the heard window are not disagreements
  while (lo < hi && ops[lo].op === "del") lo++;
  while (hi > lo && ops[hi - 1].op === "del") hi--;
  const out = []; let cur = null;
  for (const o of ops.slice(lo, hi)) {
    if (o.op === "ok") { cur = null; continue; }
    if (!cur) { cur = { at: o.r, first: [], second: [] }; out.push(cur); }
    if (o.r >= 0) { cur.first.push(a[o.r]); if (cur.at < 0) cur.at = o.r; }
    if (o.h >= 0) cur.second.push(b[o.h]);
  }
  const critical = (t) => isNumber(t) || UNITS.has(t) || isLatin(t);
  return out.filter((d) => d.first.some(critical) || d.second.some(critical)).map((d) => {
    const at = d.at >= 0 ? d.at : 0;
    return { first: d.first.join(" "), second: d.second.join(" "), left: a.slice(Math.max(0, at - VERIFY.context), at).join(" "), right: a.slice(at + d.first.length, at + d.first.length + VERIFY.context).join(" ") };
  });
}

/* which reading does the human reference support, in that context?  "first" | "second" | "unclear" */
export function judge(reference, d) {
  const ref = ` ${tokenize(reference).join(" ")} `;
  const join = (...x) => ` ${x.filter(Boolean).join(" ")} `;
  for (const k of [3, 2, 1]) {
    const l = d.left.split(" ").slice(-k).join(" "), r = d.right.split(" ").slice(0, k).join(" ");
    const f = ref.includes(join(l, d.first, r)), s = ref.includes(join(l, d.second, r));
    if (f !== s) return f ? "first" : "second";
  }
  return "unclear";
}
