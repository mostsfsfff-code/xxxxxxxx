# v5.0 · root solutions instead of patches (the fifth real run, and a plan written first: PLAN-v5.0-root-solutions.md)

The fifth run's report showed what the earlier fixes could not reach.  Facts from it, then what changed.

| Fact in the real report / transcript | Root cause | What v5.0 does |
|---|---|---|
| the audio verification asked 9 questions, applied 0 (≈ 25 asked, 1 applied over three runs) | a feature that never earned its requests | **OFF by default** (`clinix:audio:verify = "1"` brings it back) |
| «ثلث» (one third) → `cells`; earlier «أنتم» → Anatomy, «بلد» (a country) → blood | the sound key of an ordinary word equals that of an English term; the defence was a hand list of words not to touch | `src/data/arcommon.js`: the 13 000 most frequent dialect words of a 5.8-billion-word corpus (CAMeL, CC BY-SA 4.0), with clitics stripped. A word that is ordinary by the corpus is never turned into English by sound alone. **Measured:** over those 13 000 words the corrector put English on 104 of them without the gate, on 0 with it |
| English in Arabic letters left behind (بيتنق، ثرومبين، الفايبنوجين، مينتال ريتاردد، الأريس أوف نيرفز سيستم) and `not-in-text 16`, `already-latin 18`, `nested 20` in the log | no list can hold every term; and the model was asked to hand back the exact Arabic text of each place, which then had to be found again | `src/lib/audioresolve.js`: every Arabic-letter word of the piece carries a number; the model answers «words 40 to 43 are "arrest of nervous system"» — nothing to find, nothing to overlap. Guard: the sound must match, no negation or number, an ordinary word only next to an English one, ≤ 8 words, no overlap |
| administrative sentences kept because they hold a Latin word («midterm», «blood») | deciding «lecture or not» by the words a sentence contains | the SAME request also names the sentences that are not the lecture (what the sentence does: management, talk to one student, exam dates/times/platform), by number. Guards: never a sentence with a term of the student's files or a resolved English term, never one of > 60 words, never more than 30 %. The v4.09 lexicon filter stays as the safety net when the request fails |
| one piece took 90 s (the others 6–37 s): 149 s instead of 79 s | no control of the tail of the requests | **hedged request**: a piece slower than 2.5 × the median time per audio second of the finished pieces (at least 40 s) gets a second identical request; the first answer wins, the other is cancelled |
| the slowest piece: hearing ended at 111 s, its second hearing at 126 s, its check at 147 s — one after the other | the text request waited for the second hearing, and both held a lane | the text request starts the moment the first hearing ends, beside the second hearing; both are finished after the pool, and the second hearing is merged into the text the request already repaired |

**Decided against, with the evidence:** (1) a Bloom-filter lexicon to FIND English: the measurement showed that words such as «هارت», «ماوس», «سيستم» are frequent in Arabic text too, so the corpus recognises only 62 % of the English that was in the real transcripts: it cannot be the detector, it is an excellent protector of ordinary words. (2) a trained character-n-gram classifier: the same reason, plus it would learn the artefacts of the transliteration generator.

**Not measured, and it matters:** how well Gemini answers the numbered request (which words it finds, which sentences it names).  Everything the model says goes through the guards above, so a bad answer can cost recall, not text; but its recall on real audio-derived text is unknown here (no key).  Licence: `src/data/arcommon.js` is CC BY-SA 4.0 (see NOTICE-arcommon.md; not legal advice).

# v4.10 · the fourth real run (a cardiovascular lecture) — everyday English in Arabic letters, and more classroom talk

| Seen in the transcript | Root cause | Fix |
|---|---|---|
| «الهارت», «ليفت atrium», «تو لانجس», «أوفر لود», «كافيتي», «اوتر وأينر», «البوزيشن» (and the same word as «heart» in Latin letters a few lines away) | the local corrector never touches short everyday English words on purpose: their sound keys collide with ordinary Arabic, and the lecture's own vocabulary only counts words of ≥ 5 letters that are not «easy» | `audiodict.js`: ~45 everyday lecture words are confirmed ON SIGHT by their usual Arabic spelling, in the **lower case** of the lecture (heart, left, lungs, two lungs, position, cavity, outer, inner, layer, valve, overload, pumping, reservoir …) |
| «النص اليمين جاي له **بلد** deoxygenated», «دخل **بلد** في الـ pulmonary artery» (the lecturer's «blood»), «**رايت** atrium» | «بلد» (a country) and «رايت» (I saw) are real Arabic words | `audiophon.js` `HOMOGRAPH`: «بلد», «رايت», «تو» become English only next to an English word (up to two short Arabic words between); «في بلد زي مصر» stays a country |
| «وأنتم» → «Anatomy» (the v4.08 guard missed a glued «و») | the ordinary-word list and the 60 % length rule looked at the whole token, not the stem | both now look at the stem (the token without a glued و/ف/ب/ل/ك/ال) |
| 190 words of classroom talk («شباب أنا مش عايز صوت», «اللي أشوفه بيتكلم هطلعه», «شيلي الشنطة من قدامك», «ممكن تبطلوا كلام», «يا تسمع يا تطلع», «مشاكل نفسية؟ جيناتكم؟», «الناس اللي واقفة عند الباب») | the cue list did not know them | `audiooffTopic.js`: new cues; fillers («دكتور», «بعد إذنكم», «براحتك») go only when they touch a removed clause; a plain clause inside a quarrel goes only if it is very short or talks TO a person; «جسم» counts as lecture. On the real sentences of the four lectures: **0 teaching sentences touched**, the pure-teaching text of all four comes back byte for byte, and 63 % (anatomy), 29 % (calcium), 66 % (thyroid), 80 % (cardiology) of the talk's words are removed |
| the repair pass (text) keeps returning few spans | an Arabic word that is English in context was always «skipped» | its instruction now says: an ordinary Arabic word inside an English phrase counts as English («بلد deoxygenated» = «blood deoxygenated») |

Not fixable from the text: «الـ aqua» for «vena cava», «اللي لسه بيتهالها», «الأورطة ده … موزع branches» are mishearings; the transcript ends inside a word («الـ righ»: the audio ends there, and the app says so).

# v4.09 · classroom talk is taken out of the transcript (and what the third real run showed)

Asked for: «لماذا أكتب في التفريغ عركة الدكتور مع أحد الطلبة؟ الكلام اللي ملوش لازمة يتفلتر بسرعة جدًا».  `src/lib/audiooffTopic.js`, wired after every other step in `audio.js`; ON by default, `localStorage "clinix:audio:offtopic" = "0"` turns it off (the legacy test seam keeps it off for the older tests).

* **Fast and safe by construction:** local, a few milliseconds, **no request, no model**; the filter works on a lexicon of classroom-MANAGEMENT cues (never of topics).  Three kinds: management («اطلع بره», «ما أسمعش صوت», «هاخد اسمكم», «الباب يفوت»), banter with a student («الواد اللي قاعد ورا … يا واد», «قوم ياض») and administration (the platform, exam dates, times and the number of questions: **two different administrative cues in one sentence**; one cue, such as «هيجي في الامتحان», is an exam hint and stays).
* **Never at the lecture's expense:** a clause that holds an English term, a word of the student's files, or a medical/nursing noun in Arabic (matched as a word) is never removed (so «قوم المريض على جنبه», «اقعد المريض», «اطلع النبض» are teaching and stay); a filler right BEFORE a cue («صح؟», «تمام؟») closes the teaching sentence before it and stays; if more than 30 % of the text would go, nothing goes.
* **Reversible and visible:** the first hearing stays in `heard` (the «النص قبل التوحيد» button), every removal is an entry in `edits` (`why: "off-topic"`), the student sees «اتشال N جملة مش من الشرح…», and the report holds only the count.
* **Measured on sentences from the real runs** (tests/fixtures/v409-lecture-*.json; tests/v409-offtopic.test.mjs): anatomy, calcium and thyroid lectures — **0 teaching sentences touched** in all three, and the pure-teaching text of the three lectures comes back byte for byte; about 65 % (anatomy), 66 % (thyroid) and 29 % (calcium) of the talk's words are removed.  The rest stays: it is talk the lexicon does not know (e.g. the gibberish «سفسنة أولى متمرفعة»).  Add cues as new lectures show them; this is a heuristic, not a classifier.

What the third real run (a 46-minute thyroid lecture, 10 pieces, **79 s end to end**: packing 37 s overlapped with the transcription) showed besides the talk:
* several pieces came back with `repairEdits: 0` although they hold «بافسنس», «سومنولينس», «مينتل سلجيش», «ديبيرسيد ريفليكسس», «ميوكوبورتين»: the repair instruction told the model to skip when unsure; it now names five such terms, asks for the rare ones too ("the app checks that the sound matches") and keeps the loanword exception.  **Unmeasured:** whether the model now lists them;
* one repair request hit «Google busy» on the 3.5 Lite engine: the text went on unchanged and the next request used the other engine (as designed);
* the lonely-article note («6 مكان») counted restarts such as «الـ الغدة»: fixed in v4.08.

# v4.08 · fixes from the FIRST REAL RUN (22-minute anatomy lecture, 5 pieces) — included in this package

What the real report and transcript showed, and the root fix for each (tests/v408-real-run.test.mjs uses the real sentences):

| Seen in the run | Root cause | Fix |
|---|---|---|
| «عشان كده **Anatomy** عارفين» — the pronoun «أنتم» became a term | the sound key drops vowels: «انتم» and «اناتومي» are both `NTM`, and «Anatomy» was in the student's files | `audiophon.js`: a single Arabic word must have ≥ 60 % of the letters of a long English word it claims to be (4 of 7 fails, 7 of 7 passes), and the list of ordinary words that never become a term is much longer (pronouns, particles, common verbs) |
| «**GIt**» in one piece, «GIT» in another | nothing unified the case of the same Latin word across pieces | `audionorm.js`: one spelling per Latin word (an ALL-CAPS short acronym wins, then the student's own spelling, then the most frequent); «The/the», «Colon/colon» and a spelling seen once are never touched |
| English written in Arabic letters left everywhere («الماوس كافتي بروبر», «السمول», «الجيجينم», «سكند بارت أوف», «ميكسد جلاند») although the check ran | (1) the repair was asked only when a closed-class detector (function words, -tion/-ing) fired: it fired in 1 piece of 5; (2) the model's spans were cut by the 8 % cap (`over-the-cap: 26`); (3) spans with an English-letter word inside were all refused (`already-latin: 17`); (4) a nested span was dropped as «overlap» (6) | `audiocheck.js`: the repair is asked for every segment that holds Arabic speech (≥ 8 Arabic words); its own cap is 60 % of the words (script repair does not change meaning; the sound guard stays); a mixed span is trimmed («السمول intestine» → «السمول» ↔ «small»); the longer span wins over one nested in it; a spelling is replaced everywhere it stands; the instruction names the case and gives two examples |
| «1 مكان فيه ال من غير كلمة» | «بين الـ السنان»: the lecturer restarts the word; the detector counted it as a dropped word | `audioenglish.js` and `audiosuspect.js`: «الـ» followed by another «ال…» word is a restart, not a gap |
| «الشكل الـ **Bolus** ده … فقاقيع» (bubbles) | the glossary of the first pieces (which had really said «bolus») pulled a later piece towards it — a hypothesis from the log (`glossary: true` in the pieces where it appears), not proven | `audiosuspect.js`: «bolus ↔ bubbles» is asked of the audio (a high-stake pair) |

**Second real run (40-minute calcium lecture, 8 pieces)** — two more root causes found in its log:

| Seen in the run | Root cause | Fix |
|---|---|---|
| `check … "rejected":{"not-in-text":37}`: the model proposed 37 repairs, one was applied | the model hands back «ديبوزيشن اوف» for the written «الديبوزيشن اوف» (it drops the attached article) and normalises letters; the guard searched the exact text with only a one-letter prefix allowed | `audiocheck.js` `locateAll`: found on normalised letters (hamza, ى/ي, ة/ه, tatweel, white space); an attached prefix (و ف ب ل ك، ال، وال، بال، لل) is part of the word and stays Arabic («الـ deposition of …») |
| English written around an English word inside one span («ديبوزيشن of كالسيوم») refused as `already-latin` | the span holds an English-letter word in the middle | `splitMixed`: the English-letter words are anchors; each Arabic-letter run is paired with the English between the same anchors (a loanword such as كالسيوم stays Arabic) |
| «فيه 12 مكان فيه ال من غير كلمة بعدها» | the detector counted every detached «الـ»: «الـ غدة», «الـ مرض ده», «الـ جسمنا» (the lecturer hesitating before a content word) and «الـ الغدد» (a restart) | `audiophon.js` `gapAfterArticle`: a detached article is a gap only before the end / punctuation / an ordinary function word / a verb form; the same rule feeds the review counter and the pointed check |
| «…حرف الـ J.» + «j. أجزاءها…» (a doubled letter at a piece boundary, first run) | a one-word overlap was below the 2-word minimum | `audiochunks.js`: on a boundary that WAS overlapped, one identical Latin word at the join is the overlap itself |

Also visible in this log (not a defect): pieces 2–3 finished at 24 s and 32 s while packing finished at 33 s — streaming works on a real device.
Not fixed, and why: a stretch in the middle of the lecture is gibberish («سفسنة أولى متمرفعة، نايت دي»: the lecturer scolding a student, misheard); nothing in the text can tell it from speech, and inventing a replacement is exactly what must not happen. The end «في ناس كانت» is flagged correctly (the audio ends mid-sentence).

Not changed on purpose: the second hearing's `too-many-additions: 62` (the guard is working: it refused them), the verify answers `same-as-draft` (the audio agreed with the draft).
Still unknown: whether the repaired English is right on the real audio (the model decides what a span means; the sound guard only checks that it sounds alike).

# v4.07 · accuracy pipeline — ALL features ON by default, each with an off switch and an automatic fall-back

**Read this first.** Every feature below is now ON in the app: the plan (ClinixStudy-ASR-Accuracy-Plan-v4.07.md) said «measure first, then switch on»; this release switches them on at the owner's request, **before any human reference exists**. Nothing here has met a real recording, a real device or the real API; the tests are simulations. The first real runs should be watched, and `npm run asr:eval` (whose defaults are now the app's defaults) is how to compare against the old behaviour (`--prompt v400 --check off --terms all --english off`).

## Defaults (src/lib/audioflags.js)
| Feature | Default | Switch to go back to v4.06.1 behaviour |
|---|---|---|
| First-hearing instructions v407 (English around the audio, soft language hint, no «don't guess», English context note) | ON | `localStorage "clinix:audio:prompt" = "v400"` |
| Pointed check (text repair on the other Lite engine + short clip question, per piece, guarded) | ON | `"clinix:audio:check" = "0"` |
| Streaming (pieces sent while the recording is still being packed) | ON | `"clinix:audio:stream" = "0"` |
| Terms by position in the student's files | ON | `"clinix:audio:terms" = "all"` |
| Second hearing | `"suspect"` (only a doubtful piece) | `"clinix:audio:english" = "lite"` (every piece, the old default) / `"flash"` / `"off"` |
The old opt-in values (`check = "1"`, `stream = "1"`, `terms = "pos"`, `prompt = "v407"`) still mean ON. A junk value changes nothing. A storage that throws never breaks the defaults.

## Automatic fall-backs (each one leaves the text as the plain pipeline would have made it; tests/v407-defaults.test.mjs)
* a packer that cannot stream, or a streamed result that differs from the final plan, or a packer failure after pieces left → the streamed work is dropped and the normal path runs;
* a real error of a piece while packing goes on → the packer is stopped and THAT error is shown (never «abort»); the student's cancel is an AbortError;
* a failing, silent or unreadable model in the check, a deadline (30 s per piece, 45 s for the final stage) → no change to the text;
* a failing second hearing → the first hearing's text stands.
Cost to expect with everything on: per piece up to 1 text request (3.5 Lite) + 1 short audio request (3.1 Lite) beyond the transcript itself, plus a second hearing for doubtful pieces only. Quotas are the user's own key; the scheduler paces by RPM.

## Tests
`tests/register.mjs` sets `globalThis.__CLINIX_ASR_LEGACY__ = true` (the same kind of seam as `__CLINIX_PROOF_OFF__`), so the 1026 older tests keep exercising the v4.06.1 pipeline; `tests/v407-defaults.test.mjs` removes it and proves the production defaults, every off switch, all switches off = v4.06.1, and the fall-backs above.


Source: `ClinixStudy-ASR-Accuracy-Plan-v4.07.md`. **None of this has been run against a real recording or the real API.** The tests are simulations: they prove what the
app sends and that an unsafe answer is never applied. They say nothing about recognition quality. Turn nothing on by default until `npm run asr:eval` says it helps
(rule 5.4 of the plan: better on ≥ 2 of 3 lectures, by more than twice the run-to-run spread, with no more deletions / meaning flips / unsupported English, and ≤ 125 s per 40 min).

## What was added (details)

| Piece | File | Switch | Request cost |
|---|---|---|---|
| Rewritten first-hearing instructions (English, soft language hint, wanted form only, whole slide sentences, no «don't guess») | `src/lib/audioprompt.js`, wired in `audio.js` | `localStorage "clinix:audio:prompt" = "v407"` · eval `--prompt v407` | none |
| Local detectors: lonely «ال», English-in-Arabic runs, term look-alikes (151 close pairs + near-miss against the student's files), sparse pieces | `src/lib/audiosuspect.js` | used by the check below | none |
| Pointed questions + deterministic guard: VERIFY (clip + JSON) and REPAIR (text only, other Lite engine first) | `src/lib/audiocheck.js`, stage in `audio.js` | `localStorage "clinix:audio:check" = "1"` · eval `--check on` | ≤ 4 text + ≤ 6 short audio requests, 45 s deadline, any failure keeps the text |
| **Streaming** (opt-in): the recording is cut while it is still being packed and each piece is sent at once; any failure drops back to the normal path | `audiochunks.js` (`planNextCut`, `finishPlan`, `createStreamPool`, `meter.peek`), `audiopack.js` (`packAudio({ stream })`, `finishStreamed`), `audio.js` (`live`) | `localStorage "clinix:audio:stream" = "1"` | none |
| **Per-piece check**: each piece's repair + clip question starts when ITS text is ready and runs beside the pieces still being heard (awaited once after the pool) | `audio.js` (`makeCheckIO`, `PIECE_RUN`) | the same switch as the check | ≤ 1 text + ≤ 1 clip request per piece, 30 s deadline each |
| Words located by **speech time** (a long pause no longer shifts a word) | `audioverify.js` (`timeAt`), `audiopack.js` (`voicedPerSecond`) | automatic when the packer measured it | none |
| **Terms by position** in the student's files | `audioterms.js` (`positionalTerms`), `audio.js` | `localStorage "clinix:audio:terms" = "pos"` · eval `--terms pos` | none |
| `english: "suspect"`: the independent second hearing only for a piece with ≥ 2 signs of a doubtful hearing | `audio.js` (`looksSuspect`, `lateSecond`) | eval `--english suspect` | ≤ 1 per doubtful piece |
| `checks.sparse`: pieces with far fewer words than their speech seconds suggest (a hint, never an edit) | `audiosuspect.js`, `audio.js` | always on (reporting only) | none |
| Measures: `deletionRate`, `scriptViolation`, `loneArticles` | `scripts/lib/asr-metrics.mjs` | — | — |
| Eval flags `--prompt`, `--check` (and `check` in the result row) | `scripts/asr-eval.mjs`, `scripts/lib/asr-providers.mjs` | — | — |

## What is still NOT done, and why
* **Nothing here has met a real recording, a real device or the real API.** In particular: the streaming path is tested with a fake encoder and a synthetic WAV (order of events, identical cuts, fall-backs), not with WebCodecs on a phone; the check's questions are tested with a simulated model.
* Streaming: the pause threshold of a streamed cut is the one of the audio heard so far, so a streamed cut may differ by a pause from the one the normal path would pick (both are valid). A piece checked while packing is still going is located by text position (the speech-time map exists only after packing).
* The first hearing of a streamed run starts before the packer has measured the whole file: the progress bar is padded to an estimate of the number of pieces (from the file size) and is shown only when packing is over.
* **Not implemented on purpose:** uncertainty markers (`⟨?⟩`) and `<en>` tags (the marker/tag would travel through spelling, GER and stitching before the check sees it, and nobody knows yet whether Flash-Lite writes them reliably: A/B the PROMPT with `--prompt` first, then build the plumbing if it complies); omission recovery (asking a model to write down what it thinks is missing is exactly where text is invented: the plan keeps it off); a second SAMPLE of suspect pieces beyond `english: "suspect"` (that mode is its implementation, using the independent hearing that already exists).
* The 151-pair list was written from general medical knowledge and has not been reviewed by a clinician.
* The human reference (3 lectures × 3–5 minutes) is still missing: without it every switch above stays OFF.
