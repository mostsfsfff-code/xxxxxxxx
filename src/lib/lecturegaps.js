/* NUMBERS the lecturer said and the sheet lost. Local: no request, no model, no dictionary. Numbers are exact, so «missing» is not a guess
   (the v5.08 version matched English words and quoted long raw speech, which was noise). It quotes a short piece of the transcript and adds nothing. */
const NUM = /\d+(?:[.,]\d+)?/g;
const ASIDE = /صفحة|صفحه|جنيه|page\b/i;                      // a page number or a price is not study content

export function missedNumbers(source, sheet, { max = 8 } = {}) {
  const have = new Set(String(sheet || "").match(NUM) || []), out = [];
  for (const s of String(source || "").split(/[\n؟?!]+|\.(?!\d)/)) {
    if (ASIDE.test(s)) continue;
    const line = s.trim().replace(/\s+/g, " ");
    for (const m of line.matchAll(NUM)) {
      if (m[0].length < 2 || have.has(m[0])) continue;
      have.add(m[0]);                                        // each number once
      const from = line.lastIndexOf(" ", Math.max(0, m.index - 45)), to = line.indexOf(" ", m.index + 40);
      out.push(line.slice(from < 0 ? 0 : from + 1, to < 0 ? line.length : to));
      if (out.length >= max) return out;
    }
  }
  return out;
}
