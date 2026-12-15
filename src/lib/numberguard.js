/* v5.13 · numbers in the sheet with no origin in the lecture. Deterministic. A number is accepted when it is in the lecture, or follows from lecture numbers
   (sums of up to four, differences, products, ratios as %, ×1000). It FLAGS and never deletes: deleting a token corrupts the sentence around it. */
const NUM = /(?<![A-Za-z\d.,])\d+(?:[.,]\d+)?(?![A-Za-z\d])/g;
const val = (x) => parseFloat(String(x).replace(",", "."));
export function derivable(source) {
  const base = [...new Set([...(String(source || "").match(NUM) || [])].map(val).filter((n) => n > 0))];
  const S = new Set(base), A = base.slice(0, 40);
  for (const a of A) { S.add(a * 1000); S.add(a / 1000); for (const b of A) { S.add(a + b); S.add(Math.abs(a - b)); if (a * b < 1e7) S.add(a * b); if (b) { const p = (a / b) * 100; S.add(Math.round(p)); S.add(Math.round(p * 10) / 10); } } }
  for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) for (let k = j + 1; k < A.length; k++) { const t = A[i] + A[j] + A[k]; S.add(t); for (let m = k + 1; m < A.length; m++) S.add(t + A[m]); }      // sums of three or four
  return S;
}
export function flagUnsourced(text, source) {
  if (!String(source || "").trim()) return { text: String(text || ""), flagged: [] };
  const ok = derivable(source), near = (n) => ok.has(n) || [...ok].some((s) => Math.abs(s - n) <= 0.011), flagged = [];
  const out = String(text).split("\n").map((l) => {
    if (/^\s*#/.test(l) || /⚠️/.test(l)) return l;
    const bad = [...new Set((l.match(NUM) || []).filter((x) => x.replace(/\D/g, "").length >= 2 || /%/.test(l)))].filter((x) => !near(val(x)) && !flagged.includes(x));
    if (!bad.length) return l;
    flagged.push(...bad);
    return l + ` (⚠️ الرقم ${bad.join("، ")} مش مذكور في المحاضرة)`;
  }).join("\n");
  return { text: out, flagged };
}
