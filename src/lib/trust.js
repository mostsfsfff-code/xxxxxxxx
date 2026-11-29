/* ───────────── lib/trust.js · the one entry point (v3.43) ─────────────
   verifyText(): F1 (deterministic layer) + F2 (KB check) on any AI text, Part A or Part B. Synchronous, zero network; the KB modules must already be loaded
   (ensureKb() is called when the profile is known, off the critical path). Returns everything the UI needs, including the stats the acceptance test prints. */
import { analyze, render, HIGH_RISK, indexSource } from "./accuracy.js";
import { buildSourceModel, locate, groundSentence } from "./provenance.js";
import { loadKb, kbReady } from "./kb/index.js";
import { checkItems, referenceCards, knownToKb } from "./kb/check.js";
import { repairDecode } from "./decode-coverage.js";

/* loads the modules for the profile, then runs one throw-away pass so every regex is compiled BEFORE the first real result (off the critical path) */
export const ensureKb = (profile) => loadKb(profile).then((f) => {
  try { verifyText({ text: "- The liver makes bile. The stomach has 4 regions. Give 5 mg every 8 hours. Hemoglobin 12 g/dL is normal for a man. Delegate it to the UAP.", source: "warm up", profile, part: "A" }); } catch (e) { /* ignore */ }
  return f;
});

/* ── v3.84.1 · a correction must never delete or rewrite an ANSWER OPTION ──
   Seen on a real question (local-anesthetic toxicity): option D («flumazenil to reverse local anesthetic toxicity», a distractor that is wrong ON PURPOSE)
   matched a KB "forbidden pattern", and the whole line was replaced by the fact's correction sentence: option D vanished. A distractor states a wrong claim by
   design, so (1) an option line and any line marked as wrong is never replaced; (2) a CORRECT option that contradicts the reference keeps its text and is
   flagged as a conflict instead; (3) a last safety net: every option letter present before the pass must still be present after it, else no patch is applied. */
/* «A)» «A:» «**A)**» or «A. Text»; «C. difficile» / «E. coli» / «H. pylori» are organisms, not options (after a dot the next word must not start in lower case) */
export const OPTION_LINE = /^[\s>*•\-]*\**\s*([A-H])\s*(?:[):]|\.(?=\s*[A-Z0-9*\u0621-\u064A]))/;
const WRONG_MARK = /❌|✗|✘|✖/u;
export const optionLetters = (t) => new Set(String(t || "").split("\n").map((l) => OPTION_LINE.exec(l)).filter(Boolean).map((m) => m[1]));
function protectOptions(res, patches, gaps) {
  const kept = [], dropped = new Set();
  for (const it of res.items) {
    if (!it.text) continue;                                           // not corrected
    const own = String(it.sentence || "");
    if (!OPTION_LINE.test(own) && !WRONG_MARK.test(own)) continue;     // an ordinary sentence: the correction stands
    const wrong = WRONG_MARK.test(own);
    const correction = it.text, fact = it.fact;
    it.text = null; delete it.before; it.memorize = false;
    if (wrong) { it.label = "plain"; it.note = ""; it.fact = null; }                       // a distractor may state a wrong claim by design
    else { it.label = "conflict"; it.note = "the reference says otherwise: " + String(correction).slice(0, 160); it.fact = fact;
      gaps.push({ sentence: own, kind: it.kind, why: "option-contradicts-reference" }); }  // the correct option contradicts the KB: flag it, never rewrite it
    dropped.add(it.id);
  }
  for (const p of patches) if (!dropped.has(p.id)) kept.push(p);
  return { patches: kept, dropped: dropped.size };
}

/* `sourceModel` (lib/provenance.js) is the ONE way a source reaches this pass, whatever it was: typed text, Word, audio, a PDF's text layer, an OCR transcript.
   `source` (a plain string) is still accepted and wrapped the same way. */
export function verifyText({ text, source = "", sourceModel = null, profile, part = "A", titles, patient, now = Date.now(), brief = "", tricks = false } = {}) {
  const model = sourceModel || buildSourceModel({ items: source && source.trim() ? [{ t: "text", name: "source", text: source }] : [] });
  const clean = model.text;
  const idxText = part === "B" ? clean + "\n" + (brief || "") : clean;
  text = tricks ? text : repairDecode(text, clean);                      // v3.82: stem sentences the model dropped from "decode the English" are put back verbatim (a question's whole answer runs as Part B, so no part check)
  const res = analyze(text, { index: idxText.trim() ? indexSource(idxText) : null, part, titles, known: (s) => knownToKb(s, profile), locate: model.segments.length ? (s) => locate(model, s) : null });
  const checked = checkItems(res.items, { profile, now, patient, ground: part === "A" ? (c) => groundSentence(model, c) : null, noRangePatch: !!tricks });
  const gaps = checked.gaps;
  let { patches } = protectOptions(res, checked.patches, gaps);
  /* the SOURCE itself against the KB, for every source type and both parts: "source says X, reference says Y" (the source is never silently rewritten) */
  const ref = referenceCards(clean, { profile, now });
  if (part === "B") ref.cards = [];
  let text2 = render(res), preserved = true;
  /* the safety net: no option letter may disappear in this pass */
  const before = optionLetters(text), after = optionLetters(text2);
  if ([...before].some((l) => !after.has(l))) {
    for (const it of res.items) if (it.text) { it.text = null; delete it.before; it.label = "plain"; it.note = ""; it.fact = null; }
    patches = []; text2 = render(res); preserved = false;
    gaps.push({ sentence: [...before].join(","), kind: "options", why: "a correction would have removed an answer option: no patch was applied" });
  }
  /* v3.84.6 · the tricks section is never wiped: if the patches shrank it (fewer paragraphs or a big loss of text) none of them is applied */
  if (tricks && patches.length) {
    const plain = render({ layout: res.layout, items: res.items.map((i) => ({ ...i, text: null })) });
    const paras = (t) => String(t).split("\n").filter((l) => l.trim()).length;
    if (paras(text2) < paras(plain) || text2.length < plain.length * 0.7) {
      for (const it of res.items) if (it.text) { it.text = null; delete it.before; it.label = "plain"; it.note = ""; it.fact = null; }
      patches = []; text2 = plain;
      gaps.push({ sentence: "tricks", kind: "tricks", why: "a correction would have shrunk the tricks section: no patch was applied" });
    }
  }
  return { ...res, text: text2, optionsPreserved: preserved, patches, gaps, cards: ref.cards, conflicts: ref.conflicts, provenance: { ...model.summary, located: res.items.filter((i) => i.prov).length }, stats: stats(res, patches, gaps, ref) };
}

/* the numbers shown in the footer and printed by the acceptance test */
export function stats(res, patches, gaps, ref) {
  const hi = res.items.filter((i) => HIGH_RISK.has(i.kind));
  const by = (l) => res.items.filter((i) => i.label === l).length;
  const resolvedByKb = hi.filter((i) => ["verified", "corrected", "outdated", "reference", "scope", "conflict"].includes(i.label)).length;
  const groundedN = hi.filter((i) => i.label === "grounded").length;
  const labeledOnly = hi.filter((i) => ["unverified", "uncertain"].includes(i.label)).length;
  const unlabeled = hi.filter((i) => i.label === "plain" || !i.label).length;           // must be 0
  const pct = (n) => (hi.length ? Math.round((n / hi.length) * 1000) / 10 : 0);
  return {
    sentences: res.items.length, highRisk: hi.length,
    verified: by("verified"), grounded: by("grounded"), reference: by("reference"), corrected: by("corrected"), conflict: by("conflict"), outdated: by("outdated"), scope: by("scope"), unverified: by("unverified") + by("uncertain"),
    analogies: res.analogies.length, stripped: res.stripped.length, memoAids: res.memoAids.length, patches: patches.length, gaps: gaps.length,
    cards: ref.cards.length, conflicts: ref.conflicts.length,
    pctResolvedByKb: pct(resolvedByKb), pctGrounded: pct(groundedN), pctLabeledOnly: pct(labeledOnly), pctUnlabeled: pct(unlabeled), unlabeledHighRisk: unlabeled,
    memorizable: res.items.filter((i) => i.memorize).length,
  };
}

/* the sentences the student may save to "memorize" (✓ or plain source text only) */
export const memorizable = (res) => res.items.filter((i) => i.memorize).map((i) => (i.text != null ? i.text : i.sentence));

export { kbReady };
