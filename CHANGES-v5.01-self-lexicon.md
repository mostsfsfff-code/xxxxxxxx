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
