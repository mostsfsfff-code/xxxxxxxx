# v5.01 · English written in Arabic letters

Measured on the report and transcript of one real run, and on the 4 lecture fixtures. NOT measured on new audio (no key here).

1. `audioself.js`: the lecture is its own dictionary. Local, after all requests, over the whole text. Off: `clinix:audio:self = "0"`.
2. Second hearing: always for a piece with < 2 % Latin words, never for one with ≥ 10 %. In the reported run: 4 requests before (pieces 2,3,5,7) and 4 after (2,5,6,7). This is not a guarantee for other lectures (ceiling unchanged: 1 per piece).
3. `audioresolve.js`: when the model's word number misses, the same-length phrase within ±4 words is tried, sound ≥ 0.8, unique only. Report counter: `relocated`. That miscounting is a cause of the `sounds-different` rejections is a HYPOTHESIS.

Same models, same thinking level. Open: a term never written in English anywhere; duplicated English + Arabic echo of a sentence; model output script varies between requests (0 %–31 % Latin in one run).

Acceptance: 3 lectures, human reference for 3–5 minutes each, `npm run asr:eval`; compare English recall, wrong substitutions, seconds, request count.

## v5.02
`docs.js`: a short note travels with every audio/video transcript into the requests that read it (explanation, summary, chat, exam): write the intended English for phonetic Arabic spellings; do not guess. No extra request, same models; a few more input tokens per request. The effect on real output is NOT measured.

## v5.03
The v5.02 note now goes with the ANALYSIS of transcribed audio only (not chat, exam or video captions), is shorter and asks for no extra output. Effect on accuracy and time NOT measured.

## v5.04
The analysis note now covers video transcripts too (every item with `audio: true`).

## v5.05
Audio/video analysis note: four rules for misheard names, complete definitions, lecturer vs own examples, official wording. No extra request; a few more tokens. NOT measured on the real model.

## v5.06
No health-quality advisory on lessons; a reference list card needs two of its items or two title words in the material; audio note rule 4 is now a scientific check (direction, term translation, generalisation, clinical action). Rule effect NOT measured on the real model.

## v5.07
The existing proofreader request (all lesson sources) now also checks the science and writes a visible note beside the wrong line; no new request, same 4.5 s cap, more tokens. One short study rule replaces audio-note rule 4. NOT measured on the real model.
Coverage limits: proofreader skipped when off, busy, small key under pressure or over 4.5 s; first ~13,500 characters only.
Release gate: run lectures from several subjects with planted errors; count caught / missed / false notes and timeouts.

## v5.08
`lecturegaps.js`: for transcribed lectures, sentences naming two or more English terms absent from the sheet are quoted under it (local, no request). Reference list card: needs two items, or subject and property in one sentence (the v5.06 rule still let «liver» + «anatomical» through). NOT seen on a real run.

## v5.09
Invented analogies removed: the study prompts no longer ask for them (lessons and questions) and the analogy box is not shown. Comparisons the lecturer said stay part of the source. A model can still write one against the instruction inside a sentence. Memory aids are unchanged.

## v5.10
Memory tips removed (prompt line and box). The omission section now lists only missing numbers. «differs from your source (number)»: any sentence saying the same thing with the number counts. Scientific check and study rule also look for a % or sum that contradicts its own numbers. The last one is an instruction, NOT measured.

## v5.11
Editor shows whether the second reader (spelling + science) ran on a lesson, and how many notes it left. It is also asked about imprecise definitions and wrongly written English. Instruction-level, NOT measured on the real model.

## v5.12
The second reader (same request, same 4.5 s cap) now receives the lecture transcript (first 24,000 characters) and reports sheet lines that contradict or misstate it. Cost: input tokens only, up to ~8k per proof chunk, up to 3 chunks. NOT measured on the real model; if the 4.5 s cap is hit more often the editor shows the proof as incomplete.

## v5.13
`medknowledge.js`: router to RxNorm / OpenFDA / MedlinePlus / Europe PMC / Wikipedia (no keys, 2 s, parallel, cached). In lesson modes the extracts are fetched while the sheet is written and handed to the second reader as a sanity check (never written into the sheet). `numberguard.js`: a number with no origin in the lecture (or derivable from it) is flagged. NOT done: free-question / topic-without-source RAG, ClinicalTrials, a separate alert box, brand-name to generic mapping. Real endpoints (CORS) NOT verified from here.

## v5.14
Free questions (chat) and requests with no lecture: official extracts are fetched first (up to 2 s, whatever has arrived is used) and the answer is asked to rest on them and name the source. Drug brand → generic-in-parentheses rule goes as a small side note (all analysis modes and chat), because the study prompts are at their token ceiling. Lecture mode: generics found in the sheet are looked up before the second reader (up to 1.5 s, only when there are any). Entities need Latin letters: an Arabic-only drug name is not looked up. Real endpoints (CORS) still NOT verified from here.

## v5.15
1) MedlinePlus: no custom header (the Api-User-Agent header forced a CORS preflight it does not answer); after one network error it is skipped for the session. 2) A generic name in parentheses goes to RxNorm/OpenFDA FIRST (Concor (bisoprolol) → bisoprolol). 3) A line under the answer names the databases that really answered (chat: separate field under the message; lessons and one-call answers: last line). The chat reference fetch moved after the saved-answer check (a saved answer makes no network request). Whether wsearch.nlm.nih.gov allows a header-less browser request is NOT verified from here.

## v5.16
Root cause of «no source answered»: the drug path was a CHAIN (RxNorm, then the label) and a result was handed over only when ALL sources of a term had finished, so cold connections missed the 2 s deadline (reproduced by test). Now: every source in parallel, each result handed over the moment it arrives, RxNorm only confirms; preconnect to the 5 hosts; the lookup starts while the student types (results cached, failures forgotten after 60 s); OpenFDA also by brand_name; at most 3 terms; generic words (dosage, indications...) are not looked up; the sources line now says WHY each source gave nothing (timeout / blocked / HTTP n). NOT verified against the live endpoints from here.
