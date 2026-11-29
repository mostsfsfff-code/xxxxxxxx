## v3.84.5 — architectural clean-up of the screen layer (5 recurring cosmetic faults, fixed at the root; the analysis engine is untouched)

1. **The footer version is injected**: `vite.config.js` defines `__APP_VERSION__` from `package.json`; `lib/version.js` exposes it (a safe `dev` outside Vite) and the footer renders `versionLabel()`. The hand-typed «v3.77» is gone; package.json / lock = 3.84.5.
2. **Option hydration**: in «كل اختيار لوحده» the text inside **A) …** is replaced by the LITERAL option text of the source (`stem-split.js optionTexts` → `one-call-check.js hydrateOptions`, used by `composeLesson`). Units («mL») and doses can no longer be dropped or changed by the model; the verdict, the Arabic reason and the ✅ / ❌ (put by code) are unchanged. A letter the source does not have, or a source with no options, is left as written.
3. **BiDi isolation + whole list items**: `emphasis.js LATIN_RUN` now keeps «38.5 °C», «5 μg/kg/min», «V2–V4», «α-blocker» as ONE `<bdi dir="ltr">` island (CSS `unicode-bidi: isolate`). `lib/blocks.js` (parseBlocks moved out of rich.jsx): a wrapped numbered step is ONE step (line breaks → one space), a bullet with an open bracket takes its continuation, and every opened-but-never-closed bracket in a list item is closed.
4. **Card titles**: `lib/cardtitle.js`. A saved question has no transcript, so its title came from the first bullet of «السؤال بيسأل عن إيه؟» (type + what the examiner wants). The title is now the SUBJECT (the 2nd bullet = `exam_topic`, saved as `exam_topic` + `titleAuto`), with a fallback that strips «MCQ», «Multiple choice question», «and what the examiner wants» and the template labels. A title the student typed is never replaced. The «0 كلمة» badge is hidden.
5. **Arabic stability**: the lesson temperature is 0.2 (`gemini.js tempFor`, 2.x models only — Gemini 3 and the one-call request still carry no sampling parameter, enforced by `lintBody`), and `nursing-dict.js normalizeEcgTerms` / `fixBadForms` turn «كيو-آر-إس» → QRS, «موجة بي» → P wave, «موجات تي» → T waves (+ QT / ST / PR) deterministically.
- Tests: `tests/v384-5-cleanup.test.mjs` (20). `npm test` 752 / 752 · `npm run build` OK.

## v3.84.4 — DKA item: no phantom conflict, no blanket block, no raw English on screen (4 root causes)

The DKA question with IV fluids in its options blocked the whole reply and cost 53 s: «3% hypertonic sodium chloride 100 mL» was read as «chloride = 100 mmol/L», contradicted the patient's «chloride 93 mEq/L», and every later gate escalated.

1. **Stem ≠ options** (`stem-split.js`, new): patient readings and vital signs are extracted from the STEM only (`extractLabelledClinicalData`, `groundedInSource`). Option blocks (A) / B. / (C) / **A.**, wrapped, blank-separated, one-line lists) are cut; multi-question documents keep every stem. **Name guard** (`clinical-measurements.js`): sodium/potassium/calcium/magnesium + chloride/bicarbonate/gluconate/sulfate/… are never analyte labels. **Unit guard**: a blood electrolyte (Na, K, Cl, HCO₃, Ca, Mg) is rejected when its number is followed by mL, L, mg, g, units, %, mL/hr, mEq/mmol without «/L», IV, bolus, infusion, «over N min», or «in D5W / in 1 L» (also in the key=value path). The guards work even without the split (defence in depth).
2. **Direct text** (`sourceIsDirectText`): the cleaned stem is the source of truth. The solver DATA channel no longer has to re-find every input; a solver copy that differs from the stem is overridden by the stem (quiet log note); mmol/L ≡ mEq/L is not a disagreement.
3. **Graceful degradation**: unconfirmed / missing / ambiguous inputs are `impact: "advisory"` or `"formula-withheld"` → only that formula is withheld, the answer, explanation and tricks stay, and one calm Arabic review line appears. **Only a proven mathematical contradiction in the model's own result blocks** (`reported-*-mismatch`, `arithmetic-inconsistent`, the triple-disorder claim). A model-computed value in DATA (anion gap, Winter, osmolality…) no longer buys an escalation.
4. **No debug on screen** (`debuglog.js`, new): raw English diagnostics go to `console.debug` + `window.__clinixDebug`; the banner and lesson show Arabic only (`studentSafeLine`, `calcConflictAr` with the real numbers).
- Tests: `tests/v384-4-fixes.test.mjs` (31, incl. the exact chloride 93 / sodium chloride 100 mL / sodium bicarbonate 100 mEq / 0.1 units/kg/hr case and 3 end-to-end runs through `createAnalysis`). Seven older tests that pinned «unconfirmed input blocks» were rewritten to the new policy; every test about a PROVEN conflict is unchanged.
- Known limit: an option block is recognised by lettered lines (A–H, ≥ 2 letters); options written without letters are protected only by the name / unit guards.

## v3.84.2 — a thinking floor («low» / «minimal» are gone) + 4 fixes from the second phone test

The same double-trap question (methemoglobinemia + a documented G6PD deficiency, answer B) on v3.84.1: 27 s → 5 s and the layout was clean, but at `thinkingLevel "low"` (0.9 s, no inner thinking) the model rushed to **methylene blue (contraindicated in G6PD deficiency)** and then invented a justification («above 30 % it stays the first rescue»).

1. **HARD RULE: `low` and `minimal` are never sent, anywhere.** One choke point, `clampLevel` (`models.js`): any value except `high` becomes `medium` (minimal / low / unknown / missing). It is applied by `buildBody` (one-call), by `ladderFor` (the shared engine, `gemini.js`), by `planFor` (every step of every plan) and by `effortFor` (other providers). The request linter now REFUSES a body that carries `low` / `minimal`; a Gemini 2.x token budget is never under 1024. Every spec literal in `src/` (config / chat / analysis / topics / exam / audio / photos / imagegen / batch) was rewritten to `medium`. `FIRST_BYTE_MS` has only `medium` / `high`.
2. **Automatic `high`** (`think-router.js`): a clinical calculation · a select-all item (SATA) · a safety-critical item (G6PD, contraindication, allergy, pregnancy, antidote, toxicity / overdose, interaction …) · a multi-condition case (2+ patient factors) · a negated question inside a case · a long case · many measurements · «أقوى تحليل» (always) · the escalation request. The tutor chat does the same (`thinkFor`). Everything else is `medium` (about 3 s).
3. **Numbers stay digits** (prompt): 28, 85 %, 100 %, 34 %, 20 mg — never «ثمانية وعشرون» / «خمسة وثمانين في المية».
4. **«(English)» in the trap titles**: removed from the prompt template and cleaned in code (`stripLangTag`, `text.js`, called from `cleanField` and `polishField`).
5. **ONE memory section, no invented acronyms**: the `memo` part is only for a list / sequence / criteria with a STANDARD mnemonic; an acronym that is neither standard (`STD_ACR`) nor written in the question is dropped in code (`inventedAcronyms` / `gateMemo`, e.g. «MAB — Methylene And Benzocaine»); the tricks carry no memory line when the memo is shown (`gateTricks`); the «💡 AI memory aid» box is not drawn when the lesson already has its own memorization part (`lessonView(trust, { memoShown })`).
6. **Three wording fixes** (`nursing-dict.js`, `BAD_FIXES`): تاريخ مريض → تاريخ مرضي · أزرقاق → ازرقاق (strict: the correct form is untouched) · جهاز تحليل الدم المؤكسد → Co-oximetry.
- Tests: `tests/v384-2-thinking-floor.test.mjs` (18). It scans the whole source for `low` / `minimal`, checks the clamp matrix, the linter, every plan, the shared engine, the effort knob, the routing (the ambush question → high, an ordinary one → medium, deep → high, SATA, a calculation), and the end-to-end requests of `createAnalysis`. Older tests that pinned `low` / `minimal` now pin the `medium` floor.
- Not done in code: a spelled-out number is only forbidden in the prompt (no automatic digit conversion: a wrong conversion in a dose is worse than the words).

## v3.84.1 — fixes from the first phone test of v3.84.0 (a double-trap question: methemoglobinemia + G6PD)

1. **«✅ or ❌» leak** (the cause of the false «not sure» and of the 27 s): the options instructions named the marks, the model copied the template onto every option, the check read "all options correct", raised a false contradiction and paid an escalation request. Now the prompt names **no mark at all** (not even in the schema), any mark or template pair the model writes is stripped, and **the ✅ / ❌ are put by code** from `answer_letter` (✅ on its option(s), ❌ on the rest). The old "marks vs letter" check is removed because it cannot fail any more. `done.escalated` / `done.firstIssues` now say whether (and why) a second request was needed.
2. **A correction must never delete an option** (`trust.js`): an option line, and any line marked wrong, is never replaced by a KB correction (a distractor states a wrong claim on purpose); a CORRECT option that contradicts the reference keeps its text and is flagged `conflict` (+ a gap); and a final safety net refuses every patch if one option letter would disappear. «C. difficile» / «E. coli» / «H. pylori» are not options.
3. **Why 27 s**: one request (2.4 s) + one needless escalation to `gemini-3.6-flash` (≈ 20 s) caused by item 1. The path is single-call (tests assert exactly one reasoning request for a normal question).
4. **Language**: the explanation is Arabic (basics, analogies «تشبيه:», steps, vary, tricks, answer); English stays for the question's own words, option texts, terms, drugs, abbreviations (G6PD, Methemoglobinemia, Co-oximetry …), units and numbers; every English line carries its Arabic meaning after « — »; a new field `why_ar` (the Arabic reason, 3rd field) joins the answer section and the preliminary card; numbered lines are always «N. text» («2Check» → «2. Check»). An English line with no Arabic in a part that must explain counts against the reply: ≥ 2 → ONE rewrite by the stronger model (same guard budget), otherwise the repaired text is shown.
5. **Real translation errors** → `BAD_FIXES` in `nursing-dict.js` (loose letters ا/أ/إ/آ ي/ى, any spacing, a one-letter prefix): الانبوب التداخلي → التنبيب الرغامي (Endotracheal intubation) · التداخل التمريضي/البديل → التدخل التمريضي/البديل · جي 6 بي دي → G6PD · يعتمد على نقص → يعاني من نقص · بزرقاء شديدة → بازرقاق شديد (Cyanosis) · التأكسد النبضي → التأكسج النبضي (Pulse oximetry) · التأكسد المشترك → Co-oximetry; the glossary keeps G6PD, Methemoglobinemia and Co-oximetry in English and renders Endotracheal intubation / Pulse oximetry / Cyanosis / Nursing + Alternative intervention.
- Tests: `tests/v384-1-fixes.test.mjs` (17) — it pins the «✅ or ❌» leak, the vanished option D (with the real KB) and every real translation error.

## v3.84.0 — ONE request per question · Flash-Lite first · zero-sleep · fixed model names

Built from the Phase-0 bench (100 hard NCLEX items on a real free key): `high` 100/100, `low` 96/100 in 0.5–2.5 s; all four misses were multi-step clinical calculations.

- **One request per question** (`src/lib/one-call.js`, default ON; emergency switch `VITE_ONE_CALL=0` brings the old pipeline back). A streaming structured reply: a flat schema whose first two fields are `answer_letter` and `short_rationale`. The schema lives in `responseSchema` only; the instructions never describe it (`buildOneCallPrompt` in `prompts.js`).
- **Answer first** (`VITE_ANSWER_FIRST=0` hides it): the letter and its one-line reason appear in a dashed «إجابة مبدئية» card seconds into the request. The finished lesson, tricks and the trust banner still arrive together after the checks (the rule that a clinical question never streams its explanation before the final guards is unchanged). The card is withdrawn when the analysis fails and replaced when the final trust pass lands.
- **Adaptive thinking** (`think-router.js`, a regex, no request): `low` by default, `high` for a question that looks like a clinical calculation (Parkland, mL/hr, mcg/kg, units/kg/hr, gtt/min, osmolality, anion gap, corrected Ca, CPP/MAP, Holliday-Segar, weight + dose ask …). «أقوى تحليل» = one request on `gemini-3.6-flash` at `medium` (`high` for a calculation). An image whose text could not be read is analysed at `high`.
- **Fixed model names** (`models.js`): `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → escalation `gemini-3.6-flash` / `gemini-3.8-flash` (never `minimal` for 3.8). No `-latest` anywhere: lists, defaults, ListModels results and every request are filtered, and `fetchStream` / `nativeOnce` refuse a banned name.
- **Request bodies** are linted: no `temperature` / `topP` / `topK` / `frequencyPenalty` / `presencePenalty` / `thinkingBudget` / `responseLogprobs`, no prefilled model turn, `thinkingLevel` only, `includeThoughts` off, `maxOutputTokens` 16384. The shared engine no longer adds a thinking-budget rung or asks for logprobs on Gemini 3.
- **Zero-Sleep, no hedging**: `HEDGING = false`, `withBackoff` / `BACKOFF` removed, `NET.maxWait` / `maxHint` 4 s (they were 40 s / 25 s on a free key). A request that fails (429 / 5xx / network) or stays silent past its first-byte limit (low 11.7 s · medium 20.8 s · high 32.5 s) is given up at once and the next model / key is asked. `quota.js` is the pacer: a model with no room is passed over for one that has room.
- **Deterministic post-check** (`one-call-check.js`): the chosen letter vs the ✅ marks vs "the correct answer is X", numbers the source never gave, the patient's value restated differently; observed bad renderings are replaced in code. A contradiction costs at most ONE extra request (escalation model) or shows the «راجع» badge.
- **Glossary** (`nursing-dict.js`): 140 starter entries (a reviewed-by-nobody seed, below the ~300 target); only the entries found in the question are injected (≤ 8, ≈ 50 tokens), rare ones first. `bad` (observed wrong renderings) is empty until real errors are seen.
- **Arabic + English, root fix** (`one-call-polish.js`): the one-request path bypassed `runTask()`, so the output guard (prompt-leak stripper, Arabic spelling repair, foreign-script / glued-Latin-fragment removal) never ran on it. It now runs on every text part, plus spacing between Arabic and Latin runs and **untangling**: a line that switches language 3+ times becomes one "English — Arabic" line per pair (no word dropped, none reworded). A badly written reply (≥ 2 repairs) earns ONE rewrite by the stronger model, inside the guard's own budget (4 per 10 min); when the budget is spent the repaired text is shown anyway.
- **Translation contract in the prompt**: English for the question's words / terms / drugs / units, Arabic for meaning and reasoning; one language per clause; translate the meaning, never word by word, each term once; the glossary renderings exactly; **when unsure of the standard Arabic term keep the English term and explain it in one Arabic sentence; never invent an Arabic term**.
- **Depth by difficulty** (`difficulty.js`, local): easy ≈ 230 words (no "vary", one concept, one line per option) · medium ≈ 480 · hard ≈ 850 (calculations, select-all, labs, several traps); the mode's cap stays the ceiling; «أقوى تحليل» is never easy. The prompt forbids essays: short bullets, one idea each, no intro / conclusion, no repeating the answer.
- **Memorization only when needed**: `memo` is written only for a list / sequence / criteria set (ONE short mnemonic + its Arabic meaning); on an easy item it is kept only if it holds a real acronym; a memo that merely restates the answer is dropped; at most 4 lines.
- Tests: `tests/v384-one-call.test.mjs` (28) and `tests/v384-language-depth.test.mjs` (13). The older hedging / backoff / logprobs / `-latest` tests were rewritten to assert the new behaviour; the pipeline tests run on the emergency switch (`tests/register.mjs`).

## v3.83.0 — v3.82's decode repair now really runs · false "Platelets 400 /mm3" correction fixed

Third run of the heparin / HIT item. (1) v3.82's decode repair never ran in the app: it was gated on «Part A», but a question's whole answer goes through the trust pass as Part B. The gate is gone, and a pipeline test (real `createAnalysis` with a mocked model) now proves the dropped stem sentences come back and an invented acronym disappears; a partial chunk («aPTT: 96 seconds») is widened to its whole sentence instead of duplicated. (2) `kb/ranges.js` read «400,000/mm³» as 400.000 = 400, so a TRUE «normal platelets 150,000–400,000» was «corrected» into the false «Platelets 400 /mm3 is below the reference range» (and any normal count written with a comma was at risk). A comma followed by exactly three digits is now a thousands separator (also in `provenance.js`). (3) The timing line separates sleeping (all models cooling) from failed attempts. 618/618 tests, build OK.

---

## v3.82.0 — Decode never drops a deciding sentence · no invented acronyms

(1) «فكّ السؤال بالإنجليزي»: the model kept 3–6 chunks and silently dropped the weight, the protocol with its numbers, «Hemoglobin: stable», «No bleeding». `decode-coverage.js` now puts every stem sentence that holds a number, a rule/protocol, a negation or the question back VERBATIM, in stem order, when the model did not cover it (local, zero tokens; options are never added; covered sentences are never repeated). The prompt rule says the same in the same number of characters. (2) `inventedAcronym` (accuracy.js): «HIT = Halt It Today»-style acronyms (ordinary words picked to spell letters) are removed in Part B too, not boxed; standard mnemonics (ABC, SBAR, MONA…) and real expansions (defined in the answer/source, or built from long medical words) stay. 616/616 tests, build OK.

---

## v3.81.0 — Broken sentences fixed (root cause) + timing line names the failing model

Found by the second run of the heparin / HIT test item. (1) `accuracy.js` split a sentence after EVERY closing `**bold**`, which cut "Heparin activates **antithrombin III** (a natural…)" in two: the tail was boxed as a "mnemonic", translations lost their end and orphan fragments ("النهاردة وفورا.") were left in the body. A closing `**` is now a boundary only when the bold span itself ends a sentence. (2) My v3.79 `splitMixed` over-split: a long English term inside an Arabic sentence, or the first Arabic word after the dash, became separate lines. It now makes exactly one cut between two whole sentences, at the dash. (3) The timing line lists each failed attempt (status, model, seconds) so a 503 can be traced to a model. 612/612 tests, build OK.

---

## v3.80.0 — Exam items: lean and sharper (fewer tokens, no search wait)

Found by a hard test item (HIT vs heparin protocol): a question with lettered options was treated like a real patient-care request. Every answer request carried the ~2,400-token universal healthcare protocol and the first one a live Google Search (slow, 429-prone, returned no links), and the student saw generic real-world warnings («dose frequency not explicit», «claim not linked to a source», «search returned nothing»). A patient's weight («80 kg») was also read as a medication dose. Now, for exam items (`isExamItem`, switch `EXAM_LEAN` in config.js): no search, a 7-rule exam protocol (~340 tokens) instead of the universal one (~2,440), no generic advisories; «kg» alone is no longer a dose. 609/609 tests, build OK. Live-model effect not measured.

---

## v3.79.0 — Arabic / English reading order (display only, zero tokens)

A line holding a whole English sentence and a whole Arabic sentence is now shown as two lines (English together, Arabic together, each in its own direction); short English terms stay inside the Arabic sentence. Arabic phrases are isolated like the English ones, so spaces and punctuation no longer jump sides. Pure local rendering in `emphasis.js` (`splitMixed`) and `rich.jsx`: no request, no tokens, no waiting. 605/605 tests, build OK.

---

## v3.78.0 — No Director, no Auto

The «تلقائي» (Auto) mode and the local Director (question-difficulty rater, its learning, the strictness selector, the self-rating and the automatic escalation) are removed completely. The student now picks one of two modes by hand: **متوازن** (default) and **أقوى تحليل** (deepest thinking, a short note says it takes more tokens and time). An old saved choice of "auto" falls back to متوازن. Removed with it: `director.js`, `director-learn.js`, `difficulty.js`, the two audit scripts and their tests. 601/601 tests, build OK.

---

## v3.77.0 — Audit of ten student questions

One under-rated hard item (Bayes/PPV written as prose) and one false "second ask" found and fixed; 672/672 tests. See [report](docs/USER10_AUDIT_v3.77.0.md).

---

## v3.76.0 — Strictness: "never rated below what it needs"

Label accuracy cannot be 100 % (subjective; BEA 2024). A rule that can be: under `max` only a provable recall item stays below hard, so nothing is under-rated whatever the rater misses (0 of 252 under-rated, also with whole signal families removed; price: every non-recall question uses the careful preset, same requests, longer thinking, unmeasured). Selector next to Auto (default max); `strict` is the middle. 668/668 tests. See [report](docs/STRICTNESS_v3.76.0.md).

---

## v3.75.0 — Auto, safe to be the only button

Safety nets on every preset (light answer self-rating, balanced solve `LEVEL`), local learning from the model's ratings and from Retry, and `scripts/route-audit.mjs` to calibrate the rater against the model on your own questions. 100 % label accuracy is impossible (subjective labels; BEA 2024); the guarantee is "no answer shallower than the model's own judgement", with extra requests only on disagreement. 661/661 tests. See [report](docs/ACCURACY_ARCHITECTURE_v3.75.0.md).

---

## v3.74.0 — Pure-theory difficulty + model self-check + learning from Retry

Concept model for questions with no numbers/drugs/patient (first-run accuracy on four fresh theory sets: 87.5 / 77.8 / 79.2 / 70.8 %, was 45.8 % before; tuned sets now 95–100 % = not estimates), a free self-rating (`@@LEVEL@@`) that escalates a wrongly-light answer once, and per-type learning from Retry. Research basis: BEA 2024 (text-only difficulty prediction barely beats baseline) and Bloom-taxonomy classification. 654/654 tests. See [report](docs/THEORY_AND_SELFCHECK_v3.74.0.md).

---

## v3.73.0 — The Director (local question analyser)

Replaces the keyword rater: estimates reasoning steps from structure (clinical panels with values, calculations, drug interactions, multi-step topics, option patterns), with confidence and visible reasons. Held-out first run 94.4 % vs 75.0 % for the old rater; fresh validation set 96.7 %; ≈ 0.5 ms per question; 644/644 tests incl. accuracy/safety/speed gates. Corpora are self-labelled: add your own and run `node scripts/difficulty-eval.mjs`. See [report](docs/DIRECTOR_v3.73.0.md).

---

## v3.72.0 — Local difficulty rating for every question

All questions are rated by local rules (no router request); easy needs positive evidence, otherwise medium. `ROUTER_POLICY.mode` can switch back to "hybrid" or "model". 631/631 tests. See [report](docs/LOCAL_ROUTING_v3.72.0.md).

---

## v3.71.0 — Fast path for easy questions

A trivial question took 30 s: it was routed "medium" (a rule counted `mEq/L` as dosing), the router waited on the critical path, and easy still cost 3 requests. Now: rules decide obvious cases locally, `light` = one compact request on the lightest lane, the report shows the route, empty `Mnemonic:` labels are dropped. Google's first-byte latency itself is not fixable here. See [report](docs/FAST_PATH_v3.71.0.md).

---

## v3.70.0 — Adaptive difficulty router + optional words

New first mode **تلقائي**: a small Gemini model rates each question easy / medium / hard and the app picks the preset (easy → no silent solve; hard → deep, or Flash-with-high-thinking on a free key); the free rule-based estimate is the fallback and a safety floor. The new-words list is now an **off-by-default switch** (off = no card, no request). `npm test` **619/619**, build OK; classifier accuracy and the UI in a browser are **not** verified. See [report](docs/ADAPTIVE_ROUTING_AND_OPTIONAL_WORDS_v3.70.0.md).

---

## v3.69.0 — Task contract in ONE request

v3.68's plan (5–6 strong requests) is impossible on a free key (Pro quota 0, Flash ≈ 20/day). Now: 1 generative request on the clean path, ≤ 1 batched repair for audit-proven defective items, 0 for a repeat (cache). Item-addressed output, headings/labels/audits/citations/references in code, proofreader scope restored. `npm test` **601/601**, build OK; no live-model run claimed. See [report](docs/RE_ENGINEERING_v3.69.0.md) and `scripts/contract-bench.mjs`.

---

## v3.68.0 — Task contract path, verified anchors, guard fix

Root causes found by auditing a 10-task consultant case (v3.67.0 scored ≈ 20/100 on the supplied rubric): the output guard never matched the main lesson writers (`PROSE_TASK`); sources that prescribe numbered tasks were forced into the exam-lesson template with a fast writer; template sections invite fabricated counterfactuals/mnemonics; no verified reference layer; no audit of reasoning shape. New: `taskcontract.js`, `clinical-anchors.js`, `reasoning-traps.js`, the contract path in `analysis.js`.

Verification: `npm test` → **593/593 passed**; `npm run build` OK. No live Gemini run or clinician review is claimed. See [report](docs/ROOT_CAUSE_AND_REMEDIATION_v3.68.0.md).

---

## v3.67.0 — Shared Root-Cause Remediation: Calculation Claims, Per-Measurement Extraction, Tiered Gating

Fixes five shared defects behind the v3.59–v3.66 recurring failures: the verifier read the first operand of a worked formula as the reported result (`AG 129`, `Winter 1.5` were operands of correct formulas); source extraction scoped baseline/current per line and required glued units; corroboration required the regex to re-derive a value and one unconfirmed formula blocked everything; the same finding was printed several ways; and the approval state was not shared by the solve banner, chat and handoff. New modules: `calc-claims.js`, `clinical-measurements.js`, `arith.js`.

Verification: `npm test` → **580/580 passed** (536 existing + 44 new), 0 failed/skipped; `npm run build` exit 0. No live Gemini run, clinician review or medical-accuracy improvement is claimed. See [the root-cause and remediation report](docs/ROOT_CAUSE_AND_REMEDIATION_v3.67.0.md) and [test/build record](docs/TEST_RESULTS_v3.67.0.md).

## v3.63.0 — Close TrustPanel Supplementary-Content Bypass

- **Confirmed leak fixed:** when the critical clinical synthesis gate blocked the generated explanation, AI-authored analogies and memory aids were still emitted on a separate TrustPanel payload and could contain patient-specific advice.
- **Fail-closed trust payload:** a blocked synthesis now strips analogies, memory aids, reference cards, source/reference conflict snippets, patches, sentence items, and other generated leftovers from the student-facing trust payload.
- **Defense in depth:** `lessonView()` and developer-mode TrustPanel rendering independently honor the block flag. The safety banner, source-reading display, aggregate counters, and deterministic calculation audit remain available.
- **No bypass:** the original numeric conflict remains blocked; this change does not accept the model's incorrect anion-gap value.

Verification: `npm test` → **526/526 passed**. `npm run build` did not complete because `vite` is not installed in this environment. No live Gemini run, deployment, or clinician review is claimed. See [the v3.63.0 root-cause report](docs/ROOT_CAUSE_TRUST_PANEL_LEAK_v3.63.0.md) and [test/build record](docs/TEST_RESULTS_v3.63.0.md).

---

## v3.62.0 — Pre-generation Calculation Handoff to Every Lesson Writer

- **Universal calculation preflight:** calculate supported quantities from the already-read source before any explanation writer begins, including the early parallel Part A writer.
- **All lesson-generation paths receive the handoff:** single, fast, and split flows pass the deterministic application audit to each relevant writer. When a verified solve brief already contains the audit, it is not duplicated.
- **Non-negotiable numeric authority:** prompts tell the model to copy application-computed values and substitutions, not independently recalculate or substitute an input (such as Na) for a derived result (such as anion gap).
- **Safety remains independent:** the final source-backed calculation audit still runs after generation. Any material mismatch continues to withhold the full generated clinical explanation; the new handoff does not bypass the gate or certify transcription accuracy.

Verification: `npm test` → **524/524 passed**. `npm run build` did not complete because `vite` is not installed in this environment. No live Gemini run, deployment, or clinician review is claimed. See [the v3.62.0 root-cause report](docs/ROOT_CAUSE_CALCULATION_HANDOFF_v3.62.0.md) and [test/build record](docs/TEST_RESULTS_v3.62.0.md).

---

## v3.61.0 — Critical Calculation Conflict Gate and Explicit Numeric Substitutions

- A high-impact acid-base calculation conflict in a clinical open case now withholds the entire generated explanation and tips, not only the final-answer section.
- The user receives a deterministic calculation audit when source readings agree, including explicit substitutions for anion gap and albumin-corrected anion gap. If input readings conflict or are not independently corroborated, derived values are not presented as reliable.
- A model-reported anion-gap number without verified Na, chloride and bicarbonate inputs is now a hard conflict.
- Regression tests reproduce the submitted `AG = 129` versus extracted `Na 129, Cl 94, HCO3 14` case.

Verification: `npm test` result is recorded in [the v3.61.0 test/build record](docs/TEST_RESULTS_v3.61.0.md). The production build status is explicitly recorded there. See [the v3.61.0 root-cause report](docs/ROOT_CAUSE_AG_MISMATCH_v3.61.0.md).

## v3.60.0 — Open-Case Table Parsing, Source Fusion and Safety Reliability

- **OCR-table format parity:** parse pipe-separated lab rows whether or not the transcription includes Markdown's optional outer pipes. Historical and current columns retain separate identities.
- **No first-nonempty-source loss:** combine all available original-source representations (vision transcription and document text layer); disagreements remain conflicts instead of one partial pass masking another.
- **Open-case classification:** explicit open-ended source wording now takes precedence over a broad `priority` brief label; model-invented options do not activate MCQ polarity/shape checks.
- **Calculation consistency:** compare a `CALC` result against a ✅ option only when the original question really contains answer options.
- **Potassium safety:** a valid K 6.0–6.4 mmol/L plus ECG toxicity/acute illness is no longer ignored just because a preceding sample was hemolyzed; the non-hemolyzed repeat takes precedence.
- **Duplicate warning control:** the final audit replaces identical preliminary calculation flags/concerns rather than displaying the same warning twice.
- **PWA cache invalidation:** the service-worker cache key is advanced so deployed clients discard the previous shell on activation.

Verification: `npm test` → **520/520 passed**. `npm run build` could not complete because Vite is not installed in this offline source environment. No production build, deployed-app verification, live Gemini A/B, or clinician adjudication is claimed. See [the v3.60.0 root-cause report](docs/ROOT_CAUSE_OPEN_CASE_v3.60.0.md) and [test/build record](docs/TEST_RESULTS_v3.60.0.md).

---

## v3.59.0 — Open Clinical Case, Temporal Data and Safety-Guard Fixes

- **Open-case fidelity:** the solver now handles open clinical reasoning without forcing MCQ labels/options or misreading general “Do NOT” instructions as exam polarity.
- **Temporal lab identity:** baseline and current results remain distinct, and pipe-separated table values are parsed by the independent extraction pass.
- **Clinical calculations:** combined BP rows are split into SBP/DBP; MAP and anion gap are independently recomputed when source inputs support them.
- **Safety rules:** TMP-SMX warnings require an actual start/continuation proposal and do not contain PJP boilerplate.

Verification: `npm test` → **514/514 passed**. `npm run build` could not complete because Vite is not installed. See [the submitted stress-case root-cause report](docs/ROOT_CAUSE_STRESS_CASE_v3.59.0.md) and [test/build record](docs/TEST_RESULTS_v3.59.0.md).

---

## v3.58.0 — General Healthcare Reliability and Evaluation Integrity

This release uses the supplied 26-case baseline/candidate response file to find real failure modes and repair the causes in the prompt, generation and evaluation pipeline.

- **Observed A/B defects:** the candidate file has four case-ID swaps (HQA-023/024 and HQA-025/026), four incomplete outputs (HQA-021/022/025/026), nine cross-question memory links, and no controlled-run metadata or independent ratings. No clinical quality score is fabricated.
- **Task-adaptive output:** no invented options or answer letters when the input is open-ended; direct clinical/emergency requests are action-first rather than forced into an exam lesson.
- **Memory isolation:** saved-question links are opt-in rather than automatically injected into self-contained clinical cases.
- **Partial-output integrity:** generation failures now mark surfaced partial text as incomplete and not a final answer.
- **Evidence safeguards:** added general checks for subgroup statistics/p-values, trial eligibility and exclusions, retired classification frameworks, and antimicrobial susceptibility context.
- **Evaluation integrity:** benchmark v1.1.0 binds each response to a prompt hash and benchmark version, checks content alignment, requires exact model/settings/search metadata and explicit completion status, and refuses to blind-score invalid or incomplete files.

**Verification:** `npm test` → **509/509 passed**. `npm run eval:healthcare:prepare` succeeded. `npm run build` could not complete because `vite` is not installed. No clinician-adjudicated clinical score, live Gemini A/B or production build is claimed. See [the response audit and root-cause report](docs/AB_COMPARISON_AND_ROOT_CAUSE_v3.58.0.md) and [test/build record](docs/TEST_RESULTS_v3.58.0.md).

---

## v3.57.0 — Research-Informed General Healthcare Evaluation (not a case-specific expansion)
---

## v3.56.0 — General Healthcare Answer-Quality Foundation

This release changes the development target from one-case-at-a-time patches to a reusable quality layer for healthcare answers across specialties and task types.

- **Cross-specialty routing:** broad healthcare detection and intent classification now cover clinical care, exams, medication/dose questions, calculations, diagnostics, laboratory and imaging interpretation, mental health, maternal/child health, dental care, public health, rehabilitation and veterinary medicine.
- **Anti-anchoring correction:** removed the old instruction to decide the answer first and make every sentence agree with it. The new rule requires alternatives, active disconfirmation and revision when evidence warrants it.
- **Universal healthcare protocol:** answer generation must distinguish observed facts, assumptions, inferences, differentials and actions; preserve units/time/specimen/population; check test limitations and pre-test probability; reconcile medicines; show calculations; sequence management by urgency and risk; calibrate certainty.
- **Live evidence grounding:** health answer-writing now attempts one Google Search grounding pass per analysis when supported. Returned source links and queries are surfaced. Search fallback or no usable links are disclosed rather than represented as verified research.
- **General quality audit:** advisory checks cover absolute certainty, unsupported currentness, single-test diagnostic overclaim, incomplete dose instructions, medication-interaction screening, special-population applicability, management trade-offs and loss of measurement context. These are finite advisories, not proof of safety or a substitute for clinician judgement.
- **General regression coverage:** includes multiple health domains, evidence/source checks, anti-anchoring, medication and diagnostic patterns, and an end-to-end mocked search-grounding path.

**Verification:** `npm test` → **495/495 passed**. `npm run build` was attempted but did not start because `vite` is absent; offline dependency installation failed because `zip-stream@4.1.1` is not cached. No production build, live Gemini A/B, clinician adjudication or prospective clinical study is claimed.

This is a general healthcare answer-quality engineering foundation, not a clinically validated product and not a guarantee of 100% accuracy. See [the general quality architecture and research report](docs/GENERAL_HEALTHCARE_QUALITY_v3.56.0.md) and [the test/build record](docs/TEST_RESULTS_v3.56.0.md).

---

## Previous release history

## v3.55.0 — Ameloblastic Fibrosarcoma / APS / Mandibular Reconstruction

This release adds a multidisciplinary root-cause regression for the new mandibular odontogenic-sarcoma case and fixes a temporal INR parsing defect found while testing it:

- **Compartment-aware pathology:** bland ameloblastic epithelium with overtly malignant spindle-cell ectomesenchymal stroma supports ameloblastic fibrosarcoma (AFS). The safety layer blocks an affirmative carcinoma/carcinosarcoma/benign-fibroma label when these findings are present, and prevents BRAF V600E alone from being treated as pathognomonic.
- **BRAF evidence and radiotherapy:** bulk NGS does not prove which histologic compartment carries a variant unless separately localised. BRAF/MEK targeted therapy is not treated as a routine adjuvant AFS standard. Unmodified concurrent targeted therapy with high-dose head-and-neck RT is blocked; current 2026 ESMO–ESTRO consensus calls for scenario-specific major adaptation, not a universal single hold rule. A BRAF inhibitor is not assumed to be prescribed merely because a mutation is present.
- **Jewer LC classification:** the source phrase “Jewel L-C” is recognised as a likely spelling variant of the Jewer LC mandibular-defect classification (lateral plus central). The check now requests condyle, soft-tissue and muscle-attachment details rather than incorrectly calling LC an undefined term.
- **Peronea arteria magna:** bilateral sole/dominant peroneal supply blocks routine fibula harvest unless vascular testing (e.g. balloon-occlusion testing plus duplex/collateral assessment) demonstrates independent adequate foot perfusion and a vascular team clears it. DCIA is a reasonable alternative, not the only one; scapular options are also considered.
- **Triple-positive thrombotic APS:** routine transition from warfarin to apixaban/another DOAC is blocked in a patient with prior arterial thrombosis. Unbridged warfarin interruption is also blocked as an unqualified plan. High-risk bridging is flagged unless timing is linked to the INR falling below target, the pre-op last dose, renal function, haemostasis, and staged post-op escalation.
- **Fluconazole–warfarin:** INR parsing now prefers an explicitly measured/admission INR or the last scalar INR rather than mistaking the target range (2.5–3.5) for the measured admission INR (4.8). The plan is flagged for stopping/reviewing the interaction and repeating INR; reversal depends on bleeding and surgical urgency.
- **AFS treatment limits:** segmental resection with negative margins remains the mainstay; adjuvant RT, the 60–66 Gy dose and the V3/foramen-ovale volume remain individualized by final margins, mapped perineural extent, skull-base imaging and a rare-tumour/head-and-neck MDT. Chest staging is flagged when absent.

The selected exam option C is the closest among the supplied choices, but the system deliberately does not label it a complete, uniquely established clinical protocol: LMWH timing is underspecified, RT dose/indication are not universal, and the medication history does not state that the patient is already taking BRAF/MEK inhibitors to be “held.”

See [the full case audit](docs/ROOT_CAUSE_MAXILLOFACIAL_APS_v3.55.0.md) and [test/build record](docs/TEST_RESULTS_v3.55.0.md). Automated tests are not medical validation; no live Gemini A/B or clinician sign-off is claimed.

---

## v3.54.0 — VA-ECMO / TAAA Root-Cause Regression

This release fixes two general validation defects surfaced by the latest ECMO case:

- **Measurement identity:** values from the right radial artery, lower-extremity arterial territory, and post-oxygenator blood gas retain their site/sample qualifiers. A MAP or pH difference between distinct sites/samples is not automatically reported as a duplicate conflict; repeated values from the same site remain reviewable.
- **Domain leakage across answer choices:** the mention of CRRT in one distractor and 5% albumin in another no longer activates the drug-binding/CRRT infusion-rate calculator. Explicit protein-binding/PK language is still required.
- **ECMO and aortic-surgery safety checks:** differential hypoxaemia, LV distension, ACS, bloody lumbar CSF on bivalirudin/coagulopathy, spinal rescue MAP/oxygen delivery, dampened pressure-waveform validation, drainage-line chatter, non-pulsatile toe pulse-oximetry limitations, hyperkalaemia/rhabdomyolysis, limb perfusion, and bivalirudin/protamine are covered by targeted regression rules.
- **Answer assessment:** option B is flagged as the closest exam option, but a version of B that recommends unqualified flushing of the bloody lumbar drain is not cleared as fully safe.

See [the complete case and evidence audit](docs/ROOT_CAUSE_ECMO_TAAA_v3.54.0.md) and [the test/build record](docs/TEST_RESULTS_v3.54.0.md). Automated tests are not medical validation; no live Gemini A/B or clinical sign-off is claimed.

---

## v3.53.0 — Root-Cause Clinical Safety Layer

This release addresses cross-cutting failure paths found in the v3.52.0 code review, rather than simply adding more medical knowledge or prompt warnings.

- **Fail-closed clinical validation:** validator exceptions do not release unchecked exam answers; question explanations/options are withheld while streaming and evaluated only after final checks.
- **Visual source-reading first:** image/scanned-PDF questions receive a separate model transcription before solving; unclear values must remain `[unclear]`. This is not a separate OCR engine or human verification.
- **Data-integrity controls:** repeated measurements are preserved, conflicting values block calculations, labelled extraction captures repeated values, and Arabic/Persian numerals are normalized.
- **Claim-specific source mapping:** a trusted URL cannot be attached to unrelated claims merely because it appears elsewhere in the response.
- **Patient-specific high-risk checks:** partial HScore handling; non-specific fungal biomarkers; negative serum galactomannan in SOT; tacrolimus level/AKI and voriconazole interaction; TMP-SMX in hyperkalaemia/renal dysfunction; biopsy risk under hypoxaemia/coagulopathy; stress-dose hydrocortisone indication (documented septic shock/adrenal indication).

See [the full v3.53.0 root-cause report](docs/ROOT_CAUSE_SAFETY_v3.53.0.md). Passing unit tests is not clinical validation. No live Gemini A/B comparison or successful Vite production build was claimed in that release.

---

