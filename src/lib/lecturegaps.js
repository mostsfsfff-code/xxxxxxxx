/* What the lecturer named and the study sheet lost. Local: no request, no model, no dictionary. It quotes the transcript itself, so it can never add a wrong fact.
   Only a sentence with TWO or more missing English terms counts (an enumeration that was dropped), which keeps asides out. */
const PLAIN = new Set("this that these those with from into they them their there then than what when where which while have has had will would can could should must also only very more most some such each other another between about after before over under because here your yours dont yes okay right left part parts side body called means like just".split(" "));
const words = (s) => String(s || "").match(/[A-Za-z]{4,}/g) || [];
const key = (w) => w.toLowerCase().replace(/(?<!s)s$/, "");

export function missedFromLecture(source, sheet, { max = 8 } = {}) {
  const have = new Set(words(sheet).map(key)), out = [];
  for (const s of String(source || "").split(/[\n.؟?!]+/)) {
    const miss = [...new Set(words(s).map(key).filter((k) => !have.has(k) && !PLAIN.has(k)))];
    if (miss.length < 2) continue;
    miss.forEach((k) => have.add(k));      // each term is reported once
    const line = s.trim().replace(/\s+/g, " ");
    out.push(line.length > 220 ? `${line.slice(0, 220)}…` : line);
    if (out.length >= max) break;
  }
  return out;
}
