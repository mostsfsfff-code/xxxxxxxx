/* ───────────── lib/stem-split.js · stem ≠ options (v3.84.4) ─────────────
   ROOT CAUSE (DKA item, v3.84.3): the lab extractor read the WHOLE source. The answer options of a clinical item are full of drugs, fluids and doses
   («3% hypertonic sodium chloride 100 mL», «sodium bicarbonate 100 mEq», «insulin 0.1 units/kg/hr») and none of them is a patient reading, but
   «sodium chloride 100 mL» was read as «chloride = 100 mmol/L», which contradicted the patient's real «chloride 93 mEq/L» and blocked the whole reply.
   → patient readings and vital signs are taken from the STEM only. The options are cut out here, before any extractor runs.

   splitStemAndOptions(text) → { stem, options, hasOptions }
     · an option block = ≥ 2 consecutive lettered lines (A) … / B. … / (C) …) with their wrapped continuation lines; blank lines between lettered lines are tolerated
     · a one-line option list («A) … B) … C) …») is cut from its first marker to the end of the line
     · text between / after option blocks (the next question of a multi-question document, a trailing directive) stays in the stem
     · an «Options:» / «Choices:» / «الاختيارات» heading right before a block goes with it
   Nothing is guessed: a lone «A. Patient…» line (no second marker) is NOT an option block. */

const MARK = /^\s*(?:[-*•]\s*)?(?:\*\*)?\(?([A-H])(?:\)|\.(?=[\s*])|:(?!\s*[0-9٠-٩]))(?:\*\*)?\s*(?=\S)/;
const INLINE_A = /(?:^|\s)\(?A[).]\s+\S/;
const INLINE_B = /\s\(?B[).]\s+\S/;
const HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(?:answer\s+)?(?:options|choices|answer\s+choices|الاختيارات|الخيارات|الإجابات)\s*(?:\*\*)?\s*[:：]?\s*(?:\*\*)?\s*$/i;
const QUESTION_START = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(?:(?:question|q)\s*\.?\s*#?\s*\d+|\d{1,3}\s*[.)]\s+\S|سؤال\s*\d+)/i;

const letterOf = (line) => { const m = MARK.exec(line); return m ? m[1] : ""; };

export function splitStemAndOptions(text = "") {
  const src = String(text == null ? "" : text).replace(/\r/g, "");
  if (!src.trim()) return { stem: "", options: "", hasOptions: false };
  const lines = src.split("\n");
  const isOpt = new Array(lines.length).fill(false);

  // 1 · block detection (lettered lines + wrapped continuations)
  let i = 0;
  while (i < lines.length) {
    if (!letterOf(lines[i])) { i++; continue; }
    const start = i, letters = [];
    let end = i, j = i;
    while (j < lines.length) {
      const L = letterOf(lines[j]);
      if (L) { letters.push(L); end = j; j++; continue; }
      if (!lines[j].trim()) {                                           // a blank line: the block goes on only when the next non-blank line is the NEXT letter
        let k = j; while (k < lines.length && !lines[k].trim()) k++;
        const nl = k < lines.length ? letterOf(lines[k]) : "";
        if (nl && nl > letters[letters.length - 1]) { j = k; continue; }
        break;
      }
      if (QUESTION_START.test(lines[j]) || HEADING.test(lines[j])) break;
      end = j; j++;                                                      // a wrapped continuation of the last option
    }
    if (new Set(letters).size >= 2) {
      for (let k = start; k <= end; k++) isOpt[k] = true;
      if (start > 0 && HEADING.test(lines[start - 1])) isOpt[start - 1] = true;
    }
    i = Math.max(end + 1, start + 1);
  }

  // 2 · a one-line option list: cut from the first marker to the end of the line
  const stemLines = [], optLines = [];
  lines.forEach((line, idx) => {
    if (isOpt[idx]) { optLines.push(line); return; }
    const a = INLINE_A.exec(line);
    if (a && INLINE_B.test(line.slice(a.index + a[0].length - 1))) {
      const cut = a.index + (/^\s/.test(a[0]) ? 1 : 0);
      stemLines.push(line.slice(0, cut)); optLines.push(line.slice(cut));
      return;
    }
    stemLines.push(line);
  });
  const options = optLines.join("\n").trim();
  return { stem: stemLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), options, hasOptions: !!options };
}

/* the patient-facing part of a source: what every extractor of readings / vital signs / doses-as-facts must read */
export const stemOf = (text = "") => splitStemAndOptions(text).stem;
