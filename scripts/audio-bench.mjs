/* v3.94 · offline before / after for the medical correction stage.  Run:  npm run audio:bench
   What it measures (no network, no key): the size of the request the stage sends, the local correction time, and the accuracy of the sound match on a fixed set of Arabic spellings.
   What it CANNOT measure: Google's latency, the real tokens Google bills, the accuracy of the Lite / Flash models, or the old engine's accuracy (that needs the API: scripts/audio-ab.mjs). */
import * as P from "../src/lib/audiophon.js";
import * as D from "../src/lib/audiodict.js";
import * as G from "../src/lib/audioger.js";
import { estimateTokens } from "../src/lib/router.js";
import { readFileSync } from "node:fs";

const FILL = readFileSync(new URL("../tests/fixtures/audio-negatives.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
/* [English term, Arabic spellings a speech model plausibly writes]  — written by hand, NOT taken from real model output */
const SET = [
  ["Taenia coli", ["تينيا كولاي", "تنيا كولي", "تينيا كولى"]], ["Appendices epiploicae", ["أبنديسس إيبيلويكا", "ابنديسس ايبيلويكي"]], ["Hepatic duct", ["هيباتك ضغط", "هيباتك داكت", "هيباتيك دكت"]],
  ["Duodenum", ["ديودينام", "ديودينم", "ديودينوم", "دودينام"]], ["Gastrointestinal tract", ["الجسترو انتستاينال تراكت", "جاسترو انتستينال تراكت", "جاستروانتستاينال تراكت"]],
  ["Jejunum", ["جيجونم", "جيجونوم", "جيجنم"]], ["Cecum", ["سيكم", "سيكوم"]], ["Esophagus", ["ايسوفاجس", "ازوفاجس"]], ["Peritoneum", ["بيريتونيم", "بريتونيوم"]], ["Mesentery", ["ميزنتري", "مزنتري"]],
  ["Omentum", ["اومنتم", "اومينتم"]], ["Peristalsis", ["بيريستالسس", "بريستالسيس"]], ["Mucosa", ["ميوكوزا", "موكوزا"]], ["Gallbladder", ["جول بلادر"]], ["Haustra", ["هاوسترا"]], ["Cancellous", ["كامسل"]],
  ["Superior mesenteric artery", ["سوبيريور ميزنتريك ارتري"]], ["Common bile duct", ["كومون بايل داكت"]], ["Ligamentum teres", ["ليجامنتم تيريس"]], ["Sphincter of Oddi", ["سفنكتر اوف اودي"]],
];
const sentence = (ar, i) => `${FILL[i % FILL.length]} وبعدين ${ar} هنا مهم. `;
const rows = SET.flatMap(([en, ars]) => ars.map((ar) => ({ en, ar })));

function accuracy(label, cor, { latin }) {
  let ok = 0, wrong = 0, asked = 0, askedRight = 0, miss = 0;
  rows.forEach((r, i) => {
    const text = (latin ? `ذكرنا ${r.en} قبل كده. ` : "") + sentence(r.ar, i);
    const a = cor.analyze(text), at = text.indexOf(r.ar);
    const hit = a.confirmed.find((c) => c.start <= at + 1 && c.end >= at + r.ar.length - 1), amb = a.ambiguous.find((c) => c.start <= at + 1 && c.end >= at + r.ar.length - 1);
    if (hit) { if (hit.term.toLowerCase() === r.en.toLowerCase()) ok++; else wrong++; }
    else if (amb) { asked++; if (amb.cands.some((c) => c.toLowerCase() === r.en.toLowerCase())) askedRight++; }
    else miss++;
  });
  const n = rows.length, pct = (x) => `${Math.round((x / n) * 100)}%`;
  console.log(`${label.padEnd(46)} fixed locally ${String(ok).padStart(2)}/${n} (${pct(ok)})  wrong ${wrong}  → GER ${asked} (right term among candidates: ${askedRight})  untouched ${miss}`);
  return { ok, wrong, asked, askedRight, miss, n };
}

console.log(`\n== accuracy of the sound match on ${rows.length} hand-written spellings of ${SET.length} terms ==`);
const noAlias = D.BASE_DICT.map((e) => ({ ...e, aliases: [] }));
accuracy("sound only · term NOT seen elsewhere in the text", P.createCorrector({ dict: noAlias }), { latin: false });
accuracy("sound only · term also written in Latin elsewhere", P.createCorrector({ dict: noAlias }), { latin: true });
accuracy("default dictionary (curated spellings) · not seen", P.createCorrector(), { latin: false });
accuracy("default dictionary · also written in Latin", P.createCorrector(), { latin: true });

console.log("\n== false positives: ordinary Egyptian lecture Arabic with no English term (must stay untouched) ==");
{
  const neg = FILL.join("\n"), a = P.createCorrector().analyze(neg);
  console.log(`${neg.length} chars: confirmed (changed text) ${a.confirmed.length} · ambiguous (would be shown to GER) ${a.ambiguous.length}: ${a.ambiguous.map((x) => x.from).join(" | ") || "-"}`);
}

console.log("\n== a 23-minute lecture (≈ 25 000 characters): request size and local time ==");
const lecture = []; let k = 0;
while (lecture.join(" ").length < 25000) { lecture.push(sentence(k % 9 === 0 ? SET[(k / 9) % SET.length | 0][1][0] : "", k)); k++; }
const text = lecture.join(" ").replace(/وبعدين\s+هنا مهم\./g, "وبعدين نكمل.") + " " + SET.map(([en, ars]) => `وبعدين ${ars[0]} هنا. ذكرنا ${en}.`).join(" ");
const OLD_SYSTEM = "You proofread a speech-to-text transcript of a medical / scientific lecture (Arabic explanation with English terms).\nFind places where an English medical or scientific term, drug name, abbreviation, unit, or a number with its unit was written phonetically in Arabic letters, and return patches that restore the correct form.\nRules:\n- Return ONLY patches {from, to}. \"from\" is the exact Arabic-letter text copied verbatim from the transcript (a term or a short phrase, one line); \"to\" is the correct replacement.\n- Fix only phonetic Arabization of terms, drug names, abbreviations, units and numbers. Examples: «كامسل» → Cancellous, «سمايل» → Sesamoid, «77% مم هغلس» → 0.77 mmHg.\n- Never touch the Arabic explanation, grammar, dialect, wording or order; never summarize, translate or explain; a word that is genuinely Arabic is not a patch. When unsure, no patch.";
const before = { requests: 1, tokens: estimateTokens(OLD_SYSTEM, [{ text: `TRANSCRIPT:\n${text}` }], 8192) };
const an = P.createCorrector().analyze(text), items = G.buildItems(text, an.ambiguous);
const body = items.length ? G.buildPickBody({ model: "gemini-3.6-flash", items }) : null;
const after = { requests: items.length ? 1 : 0, tokens: body ? estimateTokens(G.GER_SYSTEM, [{ text: body.contents[0].parts[0].text }], G.GER.maxOut) : 0 };
console.log(`transcript ${text.length} chars · local pass ${an.ms} ms · confirmed locally ${an.confirmed.length} · ambiguous ${an.ambiguous.length} (${items.length} distinct)`);
console.log(`BEFORE (v3.91, whole transcript): ${before.requests} request · ≈ ${before.tokens} tokens (input + the 8 192 output reserve)`);
console.log(`AFTER  (v3.94, ambiguous only)  : ${after.requests} request · ≈ ${after.tokens} tokens (input + the ${G.GER.maxOut} output reserve)`);
console.log(`input only: before ≈ ${estimateTokens(OLD_SYSTEM, [{ text: `TRANSCRIPT:\n${text}` }], 0)} · after ≈ ${body ? estimateTokens(G.GER_SYSTEM, [{ text: body.contents[0].parts[0].text }], 0) : 0}`);
console.log("(token counts use the app's own estimator, not Google's tokenizer)\n");
