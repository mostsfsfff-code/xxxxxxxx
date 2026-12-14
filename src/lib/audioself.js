/* The lecture is its own dictionary. A term the model wrote in English letters in ONE piece (or that stands in the student's files) restores the same term written in Arabic letters in ANY piece.
   Local: no request, no model, milliseconds. It never invents: the target must already exist, the sound must match closely, and ordinary Arabic is never touched. */
import { arKey, enKey, keySim, isOrdinaryArabic, ARABIC_ONLY, LOAN } from "./audiophon.js";

export const SELF = { sim: 0.8, minArabic: 4, minEnglish: 4, minKey: 3, lengthShare: 0.6 };
const PREFIX = /^(وبال|ولل|وال|فال|بال|كال|لل|ال)(?=.{3})/;

export function restoreFromSelf(text, { terms = [] } = {}) {
  const src = String(text || ""), lex = new Map();
  for (const w of [...(src.match(/[A-Za-z]+/g) || []), ...terms.flatMap((t) => String(t).match(/[A-Za-z]+/g) || [])]) {
    const k = w.toLowerCase();
    if (k.length >= SELF.minEnglish && !lex.has(k)) lex.set(k, { word: w, key: enKey(k) });
  }
  const entries = [...lex.values()].filter((e) => e.key.length >= 2), edits = [];
  if (!entries.length) return { text: src, edits };
  const out = src.replace(/[\u0621-\u064A]+/g, (token) => {
    const p = (PREFIX.exec(token) || [""])[0], stem = token.slice(p.length);
    if (stem.length < SELF.minArabic || ARABIC_ONLY.test(stem) || LOAN.has(stem) || LOAN.has(token) || isOrdinaryArabic(token) || isOrdinaryArabic(stem)) return token;
    const key = arKey(stem);
    if (key.length < 2) return token;
    let best = null, second = 0;
    for (const e of entries) {
      if (stem.length < e.word.length * SELF.lengthShare) continue;
      const s = keySim(key, e.key, SELF.sim);
      if (Math.min(key.length, e.key.length) < SELF.minKey && !(s === 1 && stem.length >= SELF.minArabic)) continue;   // a 2-consonant key («ديزيز») only on an exact sound
      if (!best || s > best.s) { second = best ? best.s : 0; best = { ...e, s }; } else if (s > second) second = s;
    }
    /* two different words that sound equally close: leave it */
    if (!best || best.s < SELF.sim || (second === best.s)) return token;
    const to = p ? `${p}ـ ${best.word}` : best.word;
    edits.push({ from: token, to, why: "english-from-lecture" });
    return to;
  });
  return { text: out, edits };
}
